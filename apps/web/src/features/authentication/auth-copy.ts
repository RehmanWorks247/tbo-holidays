import type { ClerkLocalization } from './clerk-locales';

function label(value: unknown, fallback: string) {
  return typeof value === 'string' && value ? value : fallback;
}

export function authCopy(resource: ClerkLocalization, registering: boolean) {
  const start = registering ? resource.signUp?.start : resource.signIn?.start;
  const alternative = resource.signIn?.alternativeMethods;
  return {
    title: (
      start?.title || (registering ? 'Create your account' : 'Sign in to {{applicationName}}')
    ).replace('{{applicationName}}', 'Best Holidays'),
    google: label(resource.socialButtonsBlockButton, 'Continue with {{provider|titleize}}').replace(
      /{{provider(?:\|titleize)?}}/g,
      'Google',
    ),
    divider: resource.dividerText || 'or',
    email: resource.formFieldLabel__emailAddress || 'Email address',
    emailPlaceholder:
      resource.formFieldInputPlaceholder__emailAddress || 'Enter your email address',
    password: resource.formFieldLabel__password || 'Password',
    passwordTitle: resource.signIn?.password?.title || 'Enter your password',
    newPassword: resource.formFieldLabel__newPassword || 'New password',
    firstName: resource.formFieldLabel__firstName || 'First name',
    lastName: resource.formFieldLabel__lastName || 'Last name',
    username: resource.formFieldLabel__username || 'Username',
    continue: resource.formButtonPrimary || 'Continue',
    verify: resource.formButtonPrimary__verify || 'Verify',
    code: resource.signIn?.emailCode?.formTitle || 'Verification code',
    emailCodeTitle: resource.signIn?.emailCode?.title || 'Check your email',
    phoneCodeTitle: resource.signIn?.phoneCode?.title || 'Check your phone',
    resend: resource.signIn?.emailCode?.resendButton || 'Resend code',
    back: resource.backButton || 'Back',
    accountPrompt: start?.actionText || (registering ? 'Already have an account?' : 'New here?'),
    accountLink: start?.actionLink || (registering ? 'Sign in' : 'Create an account'),
    detailsTitle: resource.signUp?.continue?.title || 'Complete your account',
    alternative: alternative?.title || 'Use another method',
    passwordOption: alternative?.blockButton__password || 'Use your password',
    emailOption: label(alternative?.blockButton__emailCode, 'Email a code to {{identifier}}'),
    phoneOption: label(alternative?.blockButton__phoneCode, 'Text a code to {{identifier}}'),
    totpOption: label(alternative?.blockButton__totp, 'Use your authenticator app'),
    backupOption: label(alternative?.blockButton__backupCode, 'Use a backup code'),
    backupCode: resource.formFieldLabel__backupCode || 'Backup code',
    mfaTitle: resource.signIn?.totpMfa?.title || 'Two-step verification',
    forgotPassword: resource.formFieldAction__forgotPassword || 'Forgot password?',
    resetCodeTitle: resource.signIn?.forgotPassword?.title || 'Reset password',
    resetCode: resource.signIn?.forgotPassword?.formTitle || 'Reset password code',
    resetTitle: resource.signIn?.resetPassword?.title || 'Set a new password',
    help: alternative?.actionLink || 'Get help',
  };
}

export type AuthCopy = ReturnType<typeof authCopy>;
