import type { Metadata } from 'next';
import { Suspense } from 'react';

import { Skeleton } from '@/components/ui/skeleton';
import { SavedHotels } from '@/features/account/components/saved-hotels';

export const metadata: Metadata = {
  title: 'Saved hotels',
  description: 'Your favourite hotels, ready for your next trip.',
};

export default function FavoritesPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <SavedHotels />
    </Suspense>
  );
}
