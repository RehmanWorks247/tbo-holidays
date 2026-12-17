'use client';

import {
  BedDouble,
  CalendarDays,
  ChevronDown,
  Compass,
  Globe2,
  Heart,
  HelpCircle,
  Luggage,
  Menu,
  Plane,
  PlaneTakeoff,
  UserRound,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import { savedHotelsPath, shoppingPreview } from '@/config/env';
import { SessionNavigation } from '@/features/authentication/components/session-navigation';
import { openSearchTab } from '@/features/hotel-search/utils/open-search-tab';
import { useSiteMessages } from '@/providers/use-site-messages';

import { RegionalSelectors } from './regional-selectors';
import styles from './site-chrome.module.css';
import { SiteLogo } from './site-logo';
import { ThemeToggle } from './theme-toggle';
import { TravelNavigationPanel, type TravelPanel } from './travel-navigation';

export function SiteHeader() {
  const pathname = usePathname();
  // Changing pages, including browser Back, closes the previous page's menu.
  return <HeaderNavigation key={pathname} pathname={pathname} />;
}

function HeaderNavigation({ pathname }: { pathname: string }) {
  const {
    locale,
    dir,
    messages: { header: copy },
  } = useSiteMessages();
  const [open, setOpen] = useState(false);
  const [panel, setPanel] = useState<TravelPanel>();
  const navigation = useRef<HTMLElement>(null);
  const activeGroup = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const hoverTimer = useRef<number | undefined>(undefined);

  function close() {
    window.clearTimeout(hoverTimer.current);
    setPanel(undefined);
    setOpen(false);
  }

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 1281px)');
    desktop.addEventListener('change', close);
    return () => {
      window.clearTimeout(hoverTimer.current);
      desktop.removeEventListener('change', close);
    };
  }, []);
  useEffect(() => {
    if (!open && !panel) return;
    function dismiss(event: Event) {
      const target = event.target;
      if (!(target instanceof Element) || target.closest('[role="dialog"], [role="menu"]')) return;
      if (toggle.current?.contains(target)) return;
      if (!navigation.current?.contains(target)) close();
      // An inline panel must stay in place until a tap on the next row finishes.
      else if (!open && !activeGroup.current?.contains(target)) setPanel(undefined);
    }
    function escape(event: KeyboardEvent) {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        document.querySelector('[role="dialog"], [role="menu"]')
      )
        return;
      window.clearTimeout(hoverTimer.current);
      if (panel) {
        activeGroup.current?.querySelector('button')?.focus();
        setPanel(undefined);
      } else {
        close();
        toggle.current?.focus();
      }
    }
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, [open, panel]);
  const links = [
    {
      href: ['/', '/hotels', '/holidays'].includes(pathname)
        ? pathname + '#flights-and-hotels'
        : '/holidays',
      label: 'Flights + Hotel',
      Icon: Plane,
      lang: 'en',
    },
    {
      href:
        pathname === '/' || pathname === '/hotels' || pathname === '/holidays'
          ? pathname + '#hotels-only'
          : '/hotels',
      label: copy.hotels,
      Icon: BedDouble,
    },
    { href: '/flights', label: 'Flights', Icon: Plane, lang: 'en' },
    { href: '/destinations', label: copy.destinations, Icon: Compass, panel: 'destinations' },
    {
      href: '/holiday-types',
      label: 'Holiday types',
      Icon: Luggage,
      lang: 'en',
      panel: 'holiday-types',
    },
    { href: '/help', label: copy.help, Icon: HelpCircle },
  ] as const;
  return (
    <header className={styles.header} lang={locale} dir={dir}>
      <div className={styles.topbarInner}>
        <Link href="/" aria-label={copy.home} className={styles.brand}>
          <SiteLogo preload />
        </Link>
        <nav className={styles.travelShortcuts} aria-label="Travel shortcuts" lang="en">
          <Link href="/destinations" lang={locale}>
            <Globe2 size={24} strokeWidth={1.5} aria-hidden="true" />
            {copy.exploreDestinations}
          </Link>
          <Link href="/hotels">
            <BedDouble size={24} strokeWidth={1.5} aria-hidden="true" />
            Compare hotels
          </Link>
          <Link href="/flights">
            <PlaneTakeoff size={24} strokeWidth={1.5} aria-hidden="true" />
            Find flights
          </Link>
        </nav>
        <nav
          id="site-navigation"
          ref={navigation}
          aria-label={copy.mainNavigation}
          className={`${styles.navigation} ${open ? styles.navigationOpen : ''}`}
        >
          <div className={styles.navLinks}>
            {links.map((item) => {
              const { href, label, Icon } = item;
              const group = 'panel' in item ? item.panel : undefined;
              const expanded = group === panel;
              const link = (
                <Link
                  key={href}
                  href={href}
                  lang={'lang' in item ? item.lang : undefined}
                  className={styles.navLink}
                  aria-current={
                    pathname === href ||
                    pathname.startsWith(href + '/') ||
                    (pathname === '/hotels' && href.endsWith('#hotels-only')) ||
                    (pathname === '/holidays' && href.endsWith('#flights-and-hotels'))
                      ? 'page'
                      : undefined
                  }
                  onPointerEnter={(event) => {
                    if (!group || open || event.pointerType !== 'mouse' || expanded) return;
                    window.clearTimeout(hoverTimer.current);
                    hoverTimer.current = window.setTimeout(() => setPanel(group), 180);
                  }}
                  onClick={(event) => {
                    openSearchTab(event);
                    close();
                  }}
                >
                  <Icon size={17} aria-hidden="true" />
                  {label}
                </Link>
              );
              if (!group) return link;
              return (
                <div
                  key={href}
                  ref={expanded ? activeGroup : undefined}
                  className={styles.navGroup}
                  onPointerEnter={() => {
                    if (expanded) window.clearTimeout(hoverTimer.current);
                  }}
                  onPointerLeave={(event) => {
                    window.clearTimeout(hoverTimer.current);
                    if (
                      open ||
                      event.pointerType !== 'mouse' ||
                      event.currentTarget.querySelector(':focus-visible')
                    )
                      return;
                    // Allow a diagonal pointer path across the header into a wide panel.
                    hoverTimer.current = window.setTimeout(() => setPanel(undefined), 180);
                  }}
                >
                  {link}
                  <button
                    type="button"
                    className={styles.disclosure}
                    aria-expanded={expanded}
                    aria-label={label + ' menu'}
                    aria-controls={expanded ? 'navigation-' + group : undefined}
                    onKeyDown={(event) => {
                      if (event.key !== 'ArrowDown') return;
                      event.preventDefault();
                      window.clearTimeout(hoverTimer.current);
                      setPanel(group);
                      requestAnimationFrame(() =>
                        activeGroup.current?.querySelector<HTMLAnchorElement>('li a')?.focus(),
                      );
                    }}
                    onClick={() => {
                      window.clearTimeout(hoverTimer.current);
                      setPanel(expanded ? undefined : group);
                    }}
                  >
                    <ChevronDown size={16} aria-hidden="true" />
                  </button>
                  {expanded && <TravelNavigationPanel panel={group} close={close} />}
                </div>
              );
            })}
            <Link
              className={`${styles.navLink} ${styles.mobileLink}`}
              href={savedHotelsPath}
              lang="en"
              onClick={close}
            >
              <Heart size={17} aria-hidden="true" />
              Saved hotels
            </Link>
            {!shoppingPreview && (
              <>
                {' '}
                <Link
                  className={`${styles.navLink} ${styles.mobileLink}`}
                  href="/bookings"
                  onClick={close}
                >
                  <CalendarDays size={17} aria-hidden="true" />
                  {copy.manageBooking}
                </Link>
                <Link
                  className={`${styles.navLink} ${styles.mobileLink}`}
                  href="/account"
                  onClick={close}
                >
                  <UserRound size={17} aria-hidden="true" />
                  {copy.account}
                </Link>
              </>
            )}{' '}
          </div>
          <div className={styles.mobilePreferences}>
            <RegionalSelectors />
          </div>
        </nav>
        <div className={styles.accountActions}>
          <Link
            className={styles.utility}
            href={savedHotelsPath}
            lang="en"
            aria-label="Saved hotels"
            title="Saved hotels"
            aria-current={pathname === savedHotelsPath ? 'page' : undefined}
          >
            <Heart size={19} aria-hidden="true" />
          </Link>
          {!shoppingPreview && (
            <Link
              className={styles.utility}
              href="/bookings"
              title={copy.manageBooking}
              aria-label={copy.manageBooking}
              aria-current={pathname === '/bookings' ? 'page' : undefined}
            >
              <CalendarDays size={19} aria-hidden="true" />
            </Link>
          )}{' '}
          <div className={styles.desktopPreferences}>
            <RegionalSelectors />
          </div>
          <ThemeToggle className={styles.appearance} />
          {shoppingPreview ? (
            <Link href="/help" lang="en" className="rounded-lg py-2 text-sm">
              Preview
            </Link>
          ) : (
            <SessionNavigation />
          )}
          <button
            className={styles.mobileToggle}
            ref={toggle}
            type="button"
            aria-label={open ? copy.closeNavigation : copy.openNavigation}
            aria-expanded={open}
            aria-controls="site-navigation"
            onClick={(event) => {
              if (open) close();
              else {
                setOpen(true);
                if (event.detail === 0)
                  requestAnimationFrame(() => navigation.current?.querySelector('a')?.focus());
              }
            }}
          >
            {open ? <X size={22} /> : <Menu size={22} />}
          </button>
        </div>
      </div>
    </header>
  );
}
