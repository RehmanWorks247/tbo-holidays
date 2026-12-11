'use client';

import {
  BedDouble,
  CalendarDays,
  Compass,
  Headphones,
  Heart,
  HelpCircle,
  Luggage,
  Menu,
  Plane,
  UserRound,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import { SessionNavigation } from '@/features/authentication/components/session-navigation';
import { openSearchTab } from '@/features/hotel-search/utils/open-search-tab';
import { useSiteMessages } from '@/providers/use-site-messages';

import { RegionalSelectors } from './regional-selectors';
import styles from './site-chrome.module.css';
import { SiteLogo } from './site-logo';
import { ThemeToggle } from './theme-toggle';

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
  const hotelTab = /^\/hotels\/[^/]+\/?$/.test(pathname);
  const header = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) {
      if (
        event.target instanceof Element &&
        !header.current?.contains(event.target) &&
        !event.target.closest('[role="dialog"], [role="menu"]')
      )
        setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !document.querySelector('[role="dialog"], [role="menu"]')
      ) {
        setOpen(false);
        toggle.current?.focus();
      }
    }
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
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
    { href: '/destinations', label: copy.destinations, Icon: Compass },
    { href: '/holiday-types', label: 'Holiday types', Icon: Luggage, lang: 'en' },
    { href: '/help', label: copy.help, Icon: HelpCircle },
  ];
  return (
    <header
      ref={header}
      className={styles.header}
      data-holiday-deal={/^\/(?:holidays\/(?:\d+|l)|hotels\/[^/]+)\/?$/.test(pathname) || undefined}
      data-hotel-tab={hotelTab || undefined}
      lang={locale}
      dir={dir}
    >
      <div className={styles.topbarInner}>
        <Link href="/" aria-label={copy.home} className={styles.brand}>
          <SiteLogo preload />
        </Link>
        <nav
          id="site-navigation"
          aria-label={copy.mainNavigation}
          className={`${styles.navigation} ${open ? styles.navigationOpen : ''}`}
        >
          <div className={styles.navLinks}>
            {links.map(({ href, label, Icon, lang }) => (
              <Link
                key={href}
                href={href}
                lang={lang}
                className={styles.navLink}
                aria-current={
                  pathname === href || pathname.startsWith(href + '/') ? 'page' : undefined
                }
                onClick={(event) => {
                  openSearchTab(event);
                  setOpen(false);
                }}
              >
                <Icon size={17} aria-hidden="true" />
                {label}
              </Link>
            ))}
            <Link
              className={`${styles.navLink} ${styles.mobileLink}`}
              href="/favorites"
              lang="en"
              onClick={() => setOpen(false)}
            >
              <Heart size={17} aria-hidden="true" />
              Saved hotels
            </Link>
            <Link
              className={`${styles.navLink} ${styles.mobileLink}`}
              href="/bookings"
              onClick={() => setOpen(false)}
            >
              <CalendarDays size={17} aria-hidden="true" />
              {copy.manageBooking}
            </Link>
            <Link
              className={`${styles.navLink} ${styles.mobileLink}`}
              href="/account"
              onClick={() => setOpen(false)}
            >
              <UserRound size={17} aria-hidden="true" />
              {copy.account}
            </Link>
          </div>
          <div className={styles.mobilePreferences}>
            <RegionalSelectors />
            {hotelTab && <ThemeToggle />}
          </div>
        </nav>
        {hotelTab && (
          <div className={styles.hotelTools} lang="en">
            <a href="#rooms">
              <BedDouble aria-hidden="true" /> Room and board
            </a>
            <Link href="/bookings" prefetch={false}>
              <CalendarDays aria-hidden="true" /> Your bookings
            </Link>
            <Link href="/help">
              <Headphones aria-hidden="true" /> Travel support
            </Link>
          </div>
        )}
        <div className={styles.accountActions}>
          <Link
            className={styles.utility}
            href="/favorites"
            lang="en"
            aria-label="Saved hotels"
            title="Saved hotels"
            aria-current={pathname === '/favorites' ? 'page' : undefined}
          >
            <Heart size={19} aria-hidden="true" />
          </Link>
          <Link
            className={styles.utility}
            href="/bookings"
            title={copy.manageBooking}
            aria-label={copy.manageBooking}
            aria-current={pathname === '/bookings' ? 'page' : undefined}
          >
            <CalendarDays size={19} aria-hidden="true" />
          </Link>
          <div className={styles.desktopPreferences}>
            <RegionalSelectors />
          </div>
          {hotelTab ? (
            <Link
              href="/account"
              prefetch={false}
              className={styles.hotelAccount}
              aria-label={copy.account}
            >
              <UserRound aria-hidden="true" />
            </Link>
          ) : (
            <>
              <ThemeToggle />
              <SessionNavigation />
            </>
          )}
          <button
            className={styles.mobileToggle}
            ref={toggle}
            type="button"
            aria-label={open ? copy.closeNavigation : copy.openNavigation}
            aria-expanded={open}
            aria-controls="site-navigation"
            onClick={() => setOpen(!open)}
          >
            {open ? <X size={22} /> : <Menu size={22} />}
          </button>
        </div>
      </div>
    </header>
  );
}
