'use client';

import { usePathname, useSearchParams } from 'next/navigation';

import { safeReturnUrl } from './auth-redirect';

export function useAuthReturnUrl() {
  const pathname = usePathname();
  const query = useSearchParams().toString();
  return safeReturnUrl(`${pathname}${query ? `?${query}` : ''}`);
}
