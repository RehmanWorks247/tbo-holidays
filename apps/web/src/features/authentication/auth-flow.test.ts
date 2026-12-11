import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  authErrorMessage,
  finishAuth,
  recoverPassword,
  requireAuthSuccess,
  signInStep,
  signUpStep,
  submitRegistration,
} from './auth-flow';

describe('custom account challenges', () => {
  const registration = {
    id: 'attempt',
    status: 'missing_requirements' as const,
    missingFields: [],
    unverifiedFields: [],
    verifications: { emailAddress: { strategy: null } },
  };

  it('collects configured registration fields before sending an email code and resumes an issued code on reload', () => {
    expect(
      signUpStep({
        ...registration,
        missingFields: ['password'],
        unverifiedFields: ['email_address'],
      }),
    ).toBe('details');
    expect(signUpStep({ ...registration, unverifiedFields: ['email_address'] })).toBe('send-code');
    expect(
      signUpStep({
        ...registration,
        unverifiedFields: ['email_address'],
        verifications: { emailAddress: { strategy: 'email_code' } },
      }),
    ).toBe('code');
    expect(signUpStep({ ...registration, status: 'complete' })).toBe('finish');
    expect(signUpStep({ ...registration, status: 'abandoned' })).toBe('email');
  });

  it('preserves verification requirements outside the configured customer flow', () => {
    expect(signUpStep({ ...registration, missingFields: ['legal_accepted'] })).toBe('unavailable');
    expect(signUpStep({ ...registration, unverifiedFields: ['phone_number'] })).toBe('unavailable');
  });

  it.each([
    ['needs_identifier', 'email'],
    ['needs_first_factor', 'code'],
    ['needs_second_factor', 'mfa'],
    ['needs_client_trust', 'mfa'],
    ['needs_new_password', 'new-password'],
    ['needs_protect_check', 'unavailable'],
    ['complete', 'finish'],
  ] as const)('selects the proper screen for %s', (status, step) => {
    expect(signInStep({ status, firstFactorVerification: { strategy: 'email_code' } })).toBe(step);
  });

  it('maps provider and network failures to public feedback without returning diagnostics', async () => {
    const error = {
      errors: [{ code: 'form_code_incorrect', longMessage: 'sensitive diagnostic' }],
    };
    await expect(requireAuthSuccess(Promise.resolve({ error }))).rejects.toBe(error);
    expect(authErrorMessage(error)).toContain('code did not match');
    expect(authErrorMessage({ code: 'rate_limit', message: 'sensitive diagnostic' })).not.toContain(
      'sensitive',
    );
    await expect(requireAuthSuccess(Promise.resolve({ error: null }))).resolves.toBeUndefined();
  });

  afterEach(() => vi.unstubAllGlobals());
  it('activates sessions at the sanitized destination and keeps pending sessions in account verification', () => {
    const replace = vi.fn();
    vi.stubGlobal('window', { location: { replace } });
    const decorateUrl = (url: string) => url;
    finishAuth('/favorites?save=123')({ session: {}, decorateUrl });
    expect(replace).toHaveBeenLastCalledWith('/favorites?save=123');
    finishAuth('https://elsewhere.example')({ session: {}, decorateUrl });
    expect(replace).toHaveBeenLastCalledWith('/account');
    finishAuth('/bookings')({ session: { currentTask: { key: 'reset-password' } }, decorateUrl });
    expect(replace).toHaveBeenLastCalledWith('/sign-in?redirect_url=%2Fbookings');
  });
});

describe('registration form submission', () => {
  type Attempt = Parameters<typeof submitRegistration>[0];
  function fixture() {
    const attempt: Attempt = {
      id: undefined,
      status: 'missing_requirements',
      missingFields: [],
      unverifiedFields: [],
      create: vi.fn(async () => {
        Object.assign(attempt, {
          id: 'test-attempt',
          missingFields: ['password'],
          unverifiedFields: ['email_address'],
        });
        return { error: null };
      }),
      update: vi.fn(async () => ({ error: null })),
      password: vi.fn(async () => {
        attempt.missingFields.length = 0;
        return { error: null };
      }),
      verifications: {
        emailAddress: { strategy: null },
        sendEmailCode: vi.fn(async () => {
          attempt.verifications.emailAddress.strategy = 'email_code';
          return { error: null };
        }),
        verifyEmailCode: vi.fn(async () => {
          Object.assign(attempt, { status: 'complete', unverifiedFields: [] });
          return { error: null };
        }),
      },
      finalize: vi.fn(async () => ({ error: null })),
    };
    return attempt;
  }
  const data = (name: string, value: string) => {
    const form = new FormData();
    form.set(name, value);
    return form;
  };
  it('calls create, password, email delivery, verification and finalize in the customer flow', async () => {
    const attempt = fixture();
    await submitRegistration(attempt, data('email', ' traveler@example.test '), '/favorites');
    expect(attempt.create).toHaveBeenCalledWith({ emailAddress: 'traveler@example.test' });
    expect(attempt.verifications.sendEmailCode).not.toHaveBeenCalled();
    await expect(
      submitRegistration(attempt, data('password', 'synthetic input'), '/favorites'),
    ).resolves.toEqual({ sentCode: true });
    expect(attempt.password).toHaveBeenCalledWith({ password: 'synthetic input' });
    expect(attempt.verifications.sendEmailCode).toHaveBeenCalledOnce();
    expect(attempt.finalize).not.toHaveBeenCalled();
    await submitRegistration(attempt, data('code', '123456'), '/favorites');
    expect(attempt.verifications.verifyEmailCode).toHaveBeenCalledWith({ code: '123456' });
    expect(attempt.finalize).toHaveBeenCalledOnce();
  });

  it('stops at a rejected credential or verification without activating the session', async () => {
    const attempt = fixture();
    await submitRegistration(attempt, data('email', 'customer@example.test'), '/bookings');
    vi.mocked(attempt.password).mockRejectedValueOnce(new Error('rejected'));
    await expect(
      submitRegistration(attempt, data('password', 'test'), '/bookings'),
    ).rejects.toThrow('rejected');
    expect(attempt.verifications.sendEmailCode).not.toHaveBeenCalled();
    await submitRegistration(attempt, data('password', 'next test'), '/bookings');
    vi.mocked(attempt.verifications.verifyEmailCode).mockRejectedValueOnce(new Error('wrong code'));
    await expect(submitRegistration(attempt, data('code', '000000'), '/bookings')).rejects.toThrow(
      'wrong code',
    );
    expect(attempt.finalize).not.toHaveBeenCalled();
  });
});

describe('self-service password recovery', () => {
  type Attempt = Parameters<typeof recoverPassword>[0];
  const next = '/bookings';
  function createRecovery(afterReset: 'complete' | 'needs_second_factor' = 'complete') {
    const attempt: Attempt = {
      status: 'needs_first_factor',
      resetPasswordEmailCode: {
        sendCode: vi.fn(async () => ({ error: null })),
        verifyCode: vi.fn(async () => {
          Object.assign(attempt, { status: 'needs_new_password' });
          return { error: null };
        }),
        submitPassword: vi.fn(async () => {
          Object.assign(attempt, { status: afterReset });
          return { error: null };
        }),
      },
      finalize: vi.fn(async () => ({ error: null })),
    };
    return attempt;
  }
  it('requests and verifies the dedicated recovery code, then activates the completed session', async () => {
    const attempt = createRecovery();
    await recoverPassword(attempt, { request: 'send' }, next);
    expect(attempt.resetPasswordEmailCode.sendCode).toHaveBeenCalledOnce();
    await recoverPassword(attempt, { request: 'verify', code: '123456' }, next);
    expect(attempt.resetPasswordEmailCode.verifyCode).toHaveBeenCalledWith({ code: '123456' });
    expect(attempt.finalize).not.toHaveBeenCalled();
    await recoverPassword(attempt, { request: 'change', password: 'synthetic input' }, next);
    expect(attempt.resetPasswordEmailCode.submitPassword).toHaveBeenCalledWith({
      password: 'synthetic input',
      signOutOfOtherSessions: true,
    });
    expect(attempt.finalize).toHaveBeenCalledWith({ navigate: expect.any(Function) });
  });
  it('continues through MFA when the provider still requires it after a password change', async () => {
    const attempt = createRecovery('needs_second_factor');
    await recoverPassword(attempt, { request: 'change', password: 'synthetic input' }, next);
    expect(
      signInStep({
        status: attempt.status,
        firstFactorVerification: { strategy: 'reset_password_email_code' },
      }),
    ).toBe('mfa');
    expect(attempt.finalize).not.toHaveBeenCalled();
  });
  it('rejects a failed delivery, wrong code or denied password without activating a session', async () => {
    const attempt = createRecovery();
    const rejected = new Error('failed verification');
    vi.mocked(attempt.resetPasswordEmailCode.sendCode).mockRejectedValueOnce(rejected);
    await expect(recoverPassword(attempt, { request: 'send' }, next)).rejects.toBe(rejected);
    vi.mocked(attempt.resetPasswordEmailCode.verifyCode).mockRejectedValueOnce(rejected);
    await expect(
      recoverPassword(attempt, { request: 'verify', code: '000000' }, next),
    ).rejects.toBe(rejected);
    expect(attempt.resetPasswordEmailCode.submitPassword).not.toHaveBeenCalled();
    vi.mocked(attempt.resetPasswordEmailCode.submitPassword).mockRejectedValueOnce(rejected);
    await expect(
      recoverPassword(attempt, { request: 'change', password: 'short' }, next),
    ).rejects.toBe(rejected);
    expect(attempt.finalize).not.toHaveBeenCalled();
  });
});
