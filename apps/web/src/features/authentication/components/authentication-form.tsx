'use client';

import {
  ClerkDegraded,
  ClerkFailed,
  ClerkLoaded,
  ClerkLoading,
  useAuth,
  useClerk,
  useSignIn,
  useSignUp,
} from '@clerk/nextjs';
import { AlertCircle, ArrowRight, LoaderCircle, Mail } from 'lucide-react';
import Link from 'next/link';
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import type { AuthCopy } from '../auth-copy';
import {
  authErrorMessage,
  type AuthStep,
  finishAuth,
  recoverPassword,
  requireAuthSuccess,
  signInStep,
  signUpStep,
  submitRegistration,
} from '../auth-flow';
import { authenticationUrl } from '../auth-redirect';
import styles from './auth-shell.module.css';

type FormProps = { signUp?: boolean; returnUrl: string; copy: AuthCopy };
type SecondFactor = 'totp' | 'backup_code' | 'email_code' | 'phone_code';
const isSecondFactor = (strategy: string): strategy is SecondFactor =>
  ['totp', 'backup_code', 'email_code', 'phone_code'].includes(strategy);

export function AuthenticationLoading() {
  return (
    <p className={styles.status} role="status">
      <LoaderCircle className={styles.loadingIcon} size={20} aria-hidden="true" /> Loading secure
      sign-in…
    </p>
  );
}

export function AuthenticationBoundary({
  children,
  returnUrl,
  registering = false,
}: {
  children: ReactNode;
  returnUrl: string;
  registering?: boolean;
}) {
  return (
    <>
      <ClerkLoading>
        <AuthenticationLoading />
      </ClerkLoading>
      <ClerkFailed>
        <div className={styles.status} role="alert">
          <AlertCircle size={22} aria-hidden="true" />
          <p>We couldn’t connect to secure sign-in.</p>
          <a href={authenticationUrl(registering ? 'sign-up' : 'sign-in', returnUrl)}>Try again</a>
        </div>
      </ClerkFailed>
      <ClerkDegraded>
        <p className={styles.status} role="status">
          Account services are taking longer than usual.
        </p>
      </ClerkDegraded>
      <ClerkLoaded>{children}</ClerkLoaded>
    </>
  );
}

function GoogleMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 48 48" width="20" height="20">
      <path
        fill="#4285F4"
        d="M43.61 24.46c0-1.36-.12-2.66-.35-3.92H24v7.42h11.01c-.47 2.53-1.9 4.68-4.04 6.12v5.08h6.54c3.82-3.52 6.1-8.7 6.1-14.7Z"
      />
      <path
        fill="#34A853"
        d="M24 44.4c5.45 0 10.03-1.8 13.38-4.89l-6.54-5.08c-1.81 1.21-4.12 1.94-6.84 1.94-5.29 0-9.78-3.57-11.39-8.38H5.86v5.24A20.21 20.21 0 0 0 24 44.4Z"
      />
      <path
        fill="#FBBC05"
        d="M12.61 27.99a12.2 12.2 0 0 1 0-7.78v-5.24H5.86a20.18 20.18 0 0 0 0 18.26l6.75-5.24Z"
      />
      <path
        fill="#EA4335"
        d="M24 11.83c2.97 0 5.62 1.02 7.71 3.03l5.78-5.78A19.4 19.4 0 0 0 24 3.8 20.21 20.21 0 0 0 5.86 14.97l6.75 5.24c1.61-4.81 6.1-8.38 11.39-8.38Z"
      />
    </svg>
  );
}

export function AuthenticationForm(props: FormProps) {
  return (
    <AuthenticationBoundary returnUrl={props.returnUrl} registering={props.signUp}>
      <CustomerForm {...props} />
    </AuthenticationBoundary>
  );
}

function CustomerForm({ signUp: registering = false, returnUrl, copy }: FormProps) {
  const { signIn, errors: signInErrors } = useSignIn();
  const { signUp, errors: signUpErrors } = useSignUp();
  const clerk = useClerk();
  const { isSignedIn } = useAuth();
  const previousErrors = registering ? signUpErrors : signInErrors;
  const [error, setError] = useState(() =>
    previousErrors?.global?.[0] ? authErrorMessage(previousErrors.global[0]) : '',
  );
  const [pending, setPending] = useState(false);
  const inflight = useRef(false);
  const [method, setMethod] = useState<'password' | SecondFactor | null>(null);
  const [cooldown, setCooldown] = useState(false);
  const resendTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [sent, setSent] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const attempt = registering ? signUp : signIn;
  const email = registering ? signUp.emailAddress : signIn.identifier;
  const pendingTask = clerk.session?.currentTask?.key;
  let step: AuthStep = registering ? signUpStep(signUp) : signInStep(signIn);
  if (method === 'password' && step !== 'mfa' && signIn.status === 'needs_first_factor')
    step = 'password';
  if (pendingTask) step = pendingTask === 'reset-password' ? 'new-password' : 'unavailable';
  const previousStep = useRef(step);

  useEffect(() => {
    if (isSignedIn && !pendingTask) window.location.replace(returnUrl);
  }, [isSignedIn, pendingTask, returnUrl]);
  useEffect(() => {
    if (previousStep.current !== step) input.current?.focus();
    previousStep.current = step;
  }, [step]);
  useEffect(() => () => clearTimeout(resendTimer.current), []);

  function markSent() {
    setSent(true);
    setCooldown(true);
    clearTimeout(resendTimer.current);
    resendTimer.current = setTimeout(() => setCooldown(false), 30_000);
  }

  async function run(action: () => Promise<void>) {
    if (inflight.current) return;
    inflight.current = true;
    setPending(true);
    setError('');
    try {
      await action();
    } catch (failure) {
      setError(authErrorMessage(failure));
    } finally {
      inflight.current = false;
      setPending(false);
    }
  }

  async function finalize() {
    await requireAuthSuccess(attempt.finalize({ navigate: finishAuth(returnUrl) }));
  }

  async function sendCode() {
    if (step === 'mfa' && method === 'phone_code')
      await requireAuthSuccess(signIn.mfa.sendPhoneCode());
    else if (step === 'mfa' && method === 'email_code')
      await requireAuthSuccess(signIn.mfa.sendEmailCode());
    else if (step === 'reset-code') await recoverPassword(signIn, { request: 'send' }, returnUrl);
    else if (registering) await requireAuthSuccess(signUp.verifications.sendEmailCode());
    else await requireAuthSuccess(signIn.emailCode.sendCode());
    markSent();
  }

  async function submit(data: FormData) {
    const field = (name: string) => String(data.get(name) ?? '');
    const code = field('code').trim();
    if (pendingTask === 'reset-password') {
      const session = clerk.session;
      if (!session?.user) throw new Error('Session required');
      await session.user.updatePassword({
        newPassword: field('password'),
        signOutOfOtherSessions: true,
      });
      await session.reload();
      await clerk.setActive({ session: session.id, navigate: finishAuth(returnUrl) });
      return;
    }
    if (registering) {
      const { sentCode } = await submitRegistration(signUp, data, returnUrl);
      if (sentCode) markSent();
      return;
    }
    switch (step) {
      case 'email': {
        await requireAuthSuccess(signIn.create({ identifier: field('email').trim() }));
        if (signIn.supportedFirstFactors.some((factor) => factor.strategy === 'email_code')) {
          await sendCode();
        } else if (signIn.supportedFirstFactors.some((factor) => factor.strategy === 'password')) {
          setMethod('password');
        } else if (signIn.status === 'needs_first_factor') {
          setError('Please use Google or another sign-in method for this account.');
        }
        break;
      }
      case 'code':
        await requireAuthSuccess(signIn.emailCode.verifyCode({ code }));
        break;
      case 'password':
        await requireAuthSuccess(signIn.password({ password: field('password') }));
        break;
      case 'reset-code':
        await recoverPassword(signIn, { request: 'verify', code }, returnUrl);
        return;
      case 'new-password':
        await recoverPassword(
          signIn,
          { request: 'change', password: field('password') },
          returnUrl,
        );
        return;
      case 'mfa':
        switch (method) {
          case 'totp':
            await requireAuthSuccess(signIn.mfa.verifyTOTP({ code }));
            break;
          case 'backup_code':
            await requireAuthSuccess(signIn.mfa.verifyBackupCode({ code }));
            break;
          case 'email_code':
            await requireAuthSuccess(signIn.mfa.verifyEmailCode({ code }));
            break;
          case 'phone_code':
            await requireAuthSuccess(signIn.mfa.verifyPhoneCode({ code }));
            break;
          default:
            return;
        }
        break;
      case 'unavailable':
        return;
    }
    if (attempt.status === 'complete') await finalize();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void run(() => submit(data));
  }

  async function chooseFactor(factor: SecondFactor) {
    if (factor === 'email_code') await requireAuthSuccess(signIn.mfa.sendEmailCode());
    if (factor === 'phone_code') await requireAuthSuccess(signIn.mfa.sendPhoneCode());
    setMethod(factor);
    if (factor === 'email_code' || factor === 'phone_code') markSent();
  }
  const factors = signIn.supportedSecondFactors.filter((factor) => isSecondFactor(factor.strategy));
  const detailNames = {
    first_name: copy.firstName,
    last_name: copy.lastName,
    username: copy.username,
    password: copy.newPassword,
    email_address: copy.email,
  };
  const detailInputs = {
    first_name: 'given-name',
    last_name: 'family-name',
    username: 'username',
    password: 'new-password',
    email_address: 'email',
  };
  const mfaLabels = {
    totp: copy.totpOption,
    backup_code: copy.backupOption,
    email_code: copy.emailOption,
    phone_code: copy.phoneOption,
  };
  const mfaSelection = step === 'mfa' && (!method || method === 'password');
  const codeInput = step === 'code' || step === 'reset-code' || (step === 'mfa' && !mfaSelection);
  const passwordInput = step === 'password' || step === 'new-password';
  const interrupted = step === 'unavailable' || (mfaSelection && !factors.length);
  const title = interrupted
    ? 'Account verification required'
    : {
        email: copy.title,
        details: copy.detailsTitle,
        password: copy.passwordTitle,
        'reset-code': copy.resetCodeTitle,
        'new-password': copy.resetTitle,
        code: copy.emailCodeTitle,
        'send-code': copy.emailCodeTitle,
        mfa: copy.mfaTitle,
        finish: copy.continue,
        unavailable: '',
      }[step];
  if (isSignedIn && !pendingTask) return <AuthenticationLoading />;
  return (
    <div className={styles.content}>
      <h1 className={styles.title}>{title}</h1>
      {step === 'email' && (
        <>
          <Button
            variant="outline"
            className={styles.social}
            disabled={pending}
            onClick={() =>
              void run(async () => {
                await requireAuthSuccess(
                  attempt.sso({
                    strategy: 'oauth_google',
                    redirectUrl: returnUrl,
                    redirectCallbackUrl:
                      '/sign-in/sso-callback?returnTo=' + encodeURIComponent(returnUrl),
                  }),
                );
              })
            }
          >
            <GoogleMark />
            {copy.google}
          </Button>
          <p className={styles.divider}>
            <span>{copy.divider}</span>
          </p>
        </>
      )}
      {(step === 'code' || step === 'reset-code' || step === 'send-code' || step === 'password') &&
        email && (
          <p className={styles.identifier}>
            <Mail aria-hidden="true" size={18} />
            {email}
          </p>
        )}
      <form onSubmit={handleSubmit} method="post" className={styles.fields} aria-busy={pending}>
        {step === 'email' && (
          <label>
            {copy.email}
            <Input
              ref={input}
              name="email"
              type="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              defaultValue={email ?? ''}
              placeholder={copy.emailPlaceholder}
              required
            />
          </label>
        )}
        {step === 'details' &&
          signUp.missingFields.map((field, index) => {
            if (!(field in detailNames)) return null;
            const key = field as keyof typeof detailNames;
            return (
              <label key={key}>
                {detailNames[key]}
                <Input
                  name={key}
                  ref={index === 0 ? input : undefined}
                  type={
                    key === 'password' ? 'password' : key === 'email_address' ? 'email' : 'text'
                  }
                  autoComplete={detailInputs[key]}
                  required
                />
              </label>
            );
          })}
        {passwordInput && (
          <label>
            {step === 'new-password' ? copy.newPassword : copy.password}
            <Input
              ref={input}
              key={step}
              name="password"
              type="password"
              autoComplete={step === 'new-password' ? 'new-password' : 'current-password'}
              required
            />
          </label>
        )}
        {codeInput && (
          <label>
            {step === 'reset-code'
              ? copy.resetCode
              : method === 'backup_code'
                ? copy.backupCode
                : copy.code}
            <Input
              ref={input}
              key={step + '-' + (method ?? '')}
              name="code"
              type="text"
              autoComplete="one-time-code"
              inputMode={method === 'backup_code' ? 'text' : 'numeric'}
              pattern={method === 'backup_code' ? undefined : '[0-9]{6}'}
              maxLength={method === 'backup_code' ? 40 : 6}
              className={styles.code}
              required
            />
          </label>
        )}
        {mfaSelection &&
          factors.map((factor) => {
            const key = factor.strategy;
            if (!isSecondFactor(key)) return null;
            return (
              <Button
                key={key}
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => void run(() => chooseFactor(key))}
              >
                {mfaLabels[key].replace(
                  '{{identifier}}',
                  'safeIdentifier' in factor ? factor.safeIdentifier : '',
                )}
              </Button>
            );
          })}
        {interrupted && (
          <p role="alert" lang="en">
            This account requires an additional verification step.{' '}
            <Link href="/help">Get help with your account</Link>.
          </p>
        )}
        {error && (
          <p role="alert" className={styles.error} lang="en">
            {error}
          </p>
        )}
        {!mfaSelection && !interrupted && (
          <Button type="submit" disabled={pending} className={styles.primary}>
            {codeInput ? copy.verify : copy.continue}
            {pending ? (
              <LoaderCircle className={styles.loadingIcon} size={17} aria-hidden="true" />
            ) : (
              <ArrowRight size={17} aria-hidden="true" />
            )}
          </Button>
        )}
      </form>
      <div id="clerk-captcha" />
      {(step === 'code' ||
        step === 'reset-code' ||
        (step === 'mfa' && (method === 'phone_code' || method === 'email_code'))) && (
        <button
          type="button"
          className={styles.action}
          disabled={pending || cooldown}
          onClick={() => void run(sendCode)}
        >
          {copy.resend}
        </button>
      )}
      {sent && cooldown && (codeInput || step === 'send-code') && (
        <p className={styles.notice} role="status" lang="en">
          A new code is on its way. You can request another in 30 seconds.
        </p>
      )}
      {step === 'code' &&
        !registering &&
        signIn.supportedFirstFactors.some((f) => f.strategy === 'password') && (
          <button
            className={styles.action}
            disabled={pending}
            onClick={() => {
              setMethod('password');
              setError('');
            }}
          >
            {copy.passwordOption}
          </button>
        )}
      {step === 'password' &&
        signIn.supportedFirstFactors.some(
          (factor) => factor.strategy === 'reset_password_email_code',
        ) && (
          <button
            type="button"
            className={styles.action}
            disabled={pending}
            onClick={() =>
              void run(async () => {
                await recoverPassword(signIn, { request: 'send' }, returnUrl);
                setMethod(null);
                markSent();
              })
            }
          >
            {copy.forgotPassword}
          </button>
        )}
      {(step === 'password' || step === 'reset-code') &&
        signIn.supportedFirstFactors.some((factor) => factor.strategy === 'email_code') && (
          <button
            type="button"
            className={styles.action}
            disabled={pending}
            onClick={() =>
              void run(async () => {
                if (signIn.firstFactorVerification.strategy !== 'email_code') {
                  await requireAuthSuccess(signIn.emailCode.sendCode());
                  markSent();
                }
                setMethod(null);
              })
            }
          >
            {copy.emailOption.replace('{{identifier}}', email || copy.email)}
          </button>
        )}
      {!pendingTask && step !== 'email' && (
        <button
          className={styles.action}
          disabled={pending}
          onClick={() =>
            void run(async () => {
              if (step === 'reset-code') {
                setMethod('password');
              } else {
                if (!(step === 'mfa' && method && method !== 'password')) {
                  await requireAuthSuccess(attempt.reset());
                }
                setMethod(null);
              }
              setSent(false);
              setCooldown(false);
            })
          }
        >
          {copy.back}
        </button>
      )}
      {pendingTask && interrupted && (
        <button
          className={styles.action}
          disabled={pending}
          onClick={() =>
            void run(() => clerk.signOut({ redirectUrl: authenticationUrl('sign-in', returnUrl) }))
          }
        >
          Sign out
        </button>
      )}
      {!pendingTask && (
        <p className={styles.switch}>
          {copy.accountPrompt}{' '}
          <Link href={authenticationUrl(registering ? 'sign-in' : 'sign-up', returnUrl)}>
            {copy.accountLink}
          </Link>
        </p>
      )}
    </div>
  );
}
