'use client';

import { usePageMessages } from '@/providers/use-page-messages';

export function PageLanguage() {
  const {
    messages: { app },
  } = usePageMessages();
  return (
    <a
      href="#main-content"
      className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-card focus:p-3 focus:text-foreground"
    >
      {app.skipContent}
    </a>
  );
}
