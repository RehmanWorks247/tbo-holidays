import { LocalizedPageHeading as PageHeading } from '@/components/shared/page-heading';
import { AdminOperations } from '@/features/account/components/admin-operations';

export default function AdminBookingsPage() {
  return (
    <>
      <PageHeading title="operationsTitle" />
      <AdminOperations />
    </>
  );
}
