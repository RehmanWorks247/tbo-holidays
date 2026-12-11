import type { useSignIn, useSignUp } from '@clerk/nextjs';

import { authenticationUrl, safeReturnUrl } from './auth-redirect';

const signupFields = ['first_name', 'last_name', 'username', 'password', 'email_address'] as const;
type SignUpAttempt = ReturnType<typeof useSignUp>['signUp'];
type SignUpState = Pick<SignUpAttempt, 'id' | 'status' | 'missingFields' | 'unverifiedFields'> & {
  verifications: { emailAddress: { strategy: string | null } };
};
type SignInState = Pick<ReturnType<typeof useSignIn>['signIn'], 'status'> & {
  firstFactorVerification: { strategy: string | null };
};
export type AuthStep =
  | 'email'
  | 'code'
  | 'send-code'
  | 'password'
  | 'details'
  | 'mfa'
  | 'reset-code'
  | 'new-password'
  | 'finish'
  | 'unavailable';

export function signUpStep(attempt: SignUpState): AuthStep {
  if (!attempt.id || attempt.status === 'abandoned') return 'email';
  if (attempt.status === 'complete') return 'finish';
  if (attempt.missingFields.some((field) => !signupFields.some((supported) => supported === field)))
    return 'unavailable';
  if (attempt.missingFields.length) return 'details';
  if (attempt.unverifiedFields.includes('email_address')) {
    return attempt.verifications.emailAddress.strategy === 'email_code' ? 'code' : 'send-code';
  }
  return 'unavailable';
}

type Registration = SignUpState &
  Pick<SignUpAttempt, 'create' | 'update' | 'password' | 'finalize'> & {
    verifications: Pick<SignUpAttempt['verifications'], 'sendEmailCode' | 'verifyEmailCode'>;
  };

/** Apply only the current registration step, then send a code or activate a completed attempt. */
export async function submitRegistration(signUp: Registration, data: FormData, returnUrl: string) {
  const field = (name: string) => String(data.get(name) ?? '');
  const step = signUpStep(signUp);
  if (step === 'email') {
    await requireAuthSuccess(signUp.create({ emailAddress: field('email').trim() }));
  } else if (step === 'details') {
    const values = {
      ...(data.has('first_name') && { firstName: field('first_name').trim() }),
      ...(data.has('last_name') && { lastName: field('last_name').trim() }),
      ...(data.has('username') && { username: field('username').trim() }),
      ...(data.has('email_address') && { emailAddress: field('email_address').trim() }),
    };
    if (Object.keys(values).length) await requireAuthSuccess(signUp.update(values));
    if (data.has('password'))
      await requireAuthSuccess(signUp.password({ password: field('password') }));
  } else if (step === 'code') {
    await requireAuthSuccess(signUp.verifications.verifyEmailCode({ code: field('code').trim() }));
  }
  if (signUpStep(signUp) === 'send-code') {
    await requireAuthSuccess(signUp.verifications.sendEmailCode());
    return { sentCode: true };
  }
  if (signUp.status === 'complete')
    await requireAuthSuccess(signUp.finalize({ navigate: finishAuth(returnUrl) }));
  return { sentCode: false };
}

export function signInStep(attempt: SignInState): AuthStep {
  switch (attempt.status) {
    case 'complete':
      return 'finish';
    case 'needs_client_trust':
    case 'needs_second_factor':
      return 'mfa';
    case 'needs_new_password':
      return 'new-password';
    case 'needs_protect_check':
      return 'unavailable';
    case 'needs_first_factor':
      if (attempt.firstFactorVerification.strategy === 'reset_password_email_code')
        return 'reset-code';
      if (attempt.firstFactorVerification.strategy === 'password') return 'password';
      return attempt.firstFactorVerification.strategy === 'email_code' ? 'code' : 'email';
    default:
      return 'email';
  }
}

type PasswordRecovery = Pick<
  ReturnType<typeof useSignIn>['signIn'],
  'status' | 'resetPasswordEmailCode' | 'finalize'
>;
type RecoveryAction =
  | { request: 'send' }
  | { request: 'verify'; code: string }
  | { request: 'change'; password: string };

export async function recoverPassword(
  attempt: PasswordRecovery,
  action: RecoveryAction,
  returnUrl: string,
) {
  const recovery = attempt.resetPasswordEmailCode;
  switch (action.request) {
    case 'send':
      await requireAuthSuccess(recovery.sendCode());
      return;
    case 'verify':
      await requireAuthSuccess(recovery.verifyCode({ code: action.code }));
      return;
    case 'change':
      await requireAuthSuccess(
        recovery.submitPassword({ password: action.password, signOutOfOtherSessions: true }),
      );
      if (attempt.status === 'complete') {
        await requireAuthSuccess(attempt.finalize({ navigate: finishAuth(returnUrl) }));
      }
  }
}

export function finishAuth(returnUrl: string) {
  const safe = safeReturnUrl(returnUrl);
  return ({
    session,
    decorateUrl,
  }: {
    session: { currentTask?: unknown };
    decorateUrl: (url: string) => string;
  }) => {
    const destination = session.currentTask ? authenticationUrl('sign-in', safe) : safe;
    // The SDK decorates this trusted destination for cross-browser session activation.
    window.location.replace(decorateUrl(destination));
  };
}

export function authErrorMessage(error: unknown): string {
  // SDK errors can include identifiers, provider diagnostics or request details.
  // Only public messages mapped from stable error codes reach this page.
  let code: unknown;
  if (error && typeof error === 'object') {
    if ('errors' in error && Array.isArray(error.errors)) code = error.errors[0]?.code;
    if (!code && 'code' in error) code = error.code;
  }
  switch (code) {
    case 'form_code_incorrect':
    case 'verification_failed':
      return 'That code did not match. Check it and try again.';
    case 'verification_expired':
    case 'form_code_expired':
      return 'That code has expired. Request a new one.';
    case 'too_many_requests':
    case 'too_many_attempts':
    case 'verification_attempts_exceeded':
      return 'Too many attempts. Please wait before trying again.';
    case 'form_password_incorrect':
    case 'form_password_or_identifier_incorrect':
      return 'Check your email address and password, then try again.';
    case 'form_identifier_not_found':
    case 'form_identifier_exists':
      return 'Check your email address, or switch between signing in and creating an account.';
    case 'form_password_pwned':
    case 'form_password_not_strong_enough':
    case 'form_password_validation_failed':
    case 'form_password_length_too_short':
      return 'Choose a longer, unique password and try again.';
    case 'captcha_invalid':
    case 'captcha_unavailable':
      return 'Verification could not finish. Please reload the page and try again.';
    default:
      return 'We couldn’t complete that request. Please try again.';
  }
}

export async function requireAuthSuccess(result: Promise<{ error: unknown }>) {
  const { error } = await result;
  if (error) throw error;
}
