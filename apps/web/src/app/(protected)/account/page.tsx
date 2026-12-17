import { LocalizedPageHeading as PageHeading } from '@/components/shared/page-heading';
import { AccountNavigation } from '@/features/account/components/account-navigation';
import { AccountProfile } from '@/features/account/components/account-profile';
import { EmailPreferencesCard } from '@/features/account/components/email-preferences';
import { pageMessages } from '@/lib/page-messages';
import { getRequestLocale } from '@/lib/request-locale';

export async function generateMetadata(): Promise<Metadata> {
  const { app } = pageMessages[await getRequestLocale()];
  return { title: app.accountTitle, description: app.accountDescription };
}

export default function AccountPage() {
  return (
    <>
      <AccountNavigation />
      <PageHeading title="accountTitle" description="accountDescription" />
      <AccountProfile />
      <EmailPreferencesCard />
    </>
  );
}
import type { Metadata } from 'next';
