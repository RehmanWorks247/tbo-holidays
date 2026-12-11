import type { ReactNode } from 'react';

import { SiteShell } from '@/components/shared/site-shell';

export default function PublicLayout({ children }: { children: ReactNode }) {
  return <SiteShell>{children}</SiteShell>;
}
