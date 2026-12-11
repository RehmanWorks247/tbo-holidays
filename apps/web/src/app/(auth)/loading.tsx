import { AuthShell } from '@/features/authentication/components/auth-shell';
import { AuthenticationLoading } from '@/features/authentication/components/authentication-form';

export default function AuthLoadingPage() {
  return (
    <AuthShell>
      <AuthenticationLoading />
    </AuthShell>
  );
}
