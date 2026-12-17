import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { SitePreferencesProvider } from '@/providers/site-preferences-provider';

import { HolidayPlanner } from './holiday-planner';
import { initialPlan } from './itinerary';

const mode = vi.hoisted(() => ({ preview: false }));
vi.mock('next/navigation', () => ({ useRouter: () => ({}) }));
vi.mock('@/config/env', async (original) => ({
  ...(await original<typeof import('@/config/env')>()),
  get shoppingPreview() {
    return mode.preview;
  },
  get savedHotelsPath() {
    return mode.preview ? '/shortlist' : '/favorites';
  },
}));

function renderPlanner(preview: boolean) {
  mode.preview = preview;
  const today = '2030-01-01';
  return renderToStaticMarkup(
    <SitePreferencesProvider initialLocale="en-GB">
      <QueryClientProvider client={new QueryClient()}>
        <HolidayPlanner today={today} saved={initialPlan(today)} invalid={false} />
      </QueryClientProvider>
    </SitePreferencesProvider>,
  );
}

describe('holiday planner review', () => {
  it('offers a shareable itinerary and tab shortlist without unavailable account actions in the shopping preview', () => {
    const html = renderPlanner(true);
    expect(html).toContain('Copy itinerary link');
    expect(html).toContain('Edit itinerary');
    expect(html).toContain('Browse hotels in Madinah');
    expect(html).toContain('href="/shortlist"');
    expect(html).not.toContain('/account/');
    expect(html).not.toContain('Request a package');
    expect(html).not.toContain('Sign in to save');
  });

  it('keeps account enquiries and sign-in links in the regular storefront', () => {
    const html = renderPlanner(false);
    expect(html).toContain('Request a package');
    expect(html).toContain('href="/account/enquiries?plan=');
    expect(html).toContain('href="/account/saved-holidays?plan=');
    expect(html).toContain('My package enquiries');
    expect(html).toContain('Copy link');
    expect(html).not.toContain('href="/shortlist"');
  });
});
