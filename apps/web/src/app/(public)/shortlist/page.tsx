import { notFound } from 'next/navigation';

import { shoppingPreview } from '@/config/env';
import { SessionShortlist } from '@/features/account/components/session-shortlist';

export default function ShortlistPage() {
  if (!shoppingPreview) notFound();
  return <SessionShortlist />;
}
