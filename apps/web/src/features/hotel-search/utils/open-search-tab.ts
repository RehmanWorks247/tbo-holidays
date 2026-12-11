import type { MouseEvent } from 'react';

/** Allow product links to activate a search that is already on the current page. */
export function openSearchTab(event: MouseEvent<HTMLAnchorElement>) {
  if (event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const id = event.currentTarget.hash.slice(1);
  if (id !== 'flights-and-hotels' && id !== 'hotels-only') return;
  const tab = document.getElementById(id);
  if (!tab) return;
  event.preventDefault();
  tab.click();
  tab.focus({ preventScroll: true });
  tab.scrollIntoView({ block: 'nearest' });
}
