'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { openSearchTab } from '@/features/hotel-search/utils/open-search-tab';
import { useSiteMessages } from '@/providers/use-site-messages';

import styles from './site-chrome.module.css';
import { SiteLogo } from './site-logo';

export function SiteFooter({
  privacyUrl,
  termsUrl,
  newsletterUrl,
}: { privacyUrl?: string; termsUrl?: string; newsletterUrl?: string } = {}) {
  const { locale, dir, messages } = useSiteMessages();
  const hotelTab = /^\/hotels\/[^/]+\/?$/.test(usePathname());
  if (hotelTab)
    return (
      <footer className={styles.hotelFooter} lang="en">
        <div className={styles.hotelFooterLinks}>
          <nav aria-label="Travel information">
            <Link href="/help">FAQs &amp; travel information</Link>
            <Link href="/bookings" prefetch={false}>
              Manage my booking
            </Link>
            <Link href="/account" prefetch={false}>
              My account
            </Link>
            <Link href="/favorites" prefetch={false}>
              Saved hotels
            </Link>
          </nav>
          <nav aria-label="Explore holidays">
            <Link href="/holidays">Flights + Hotel</Link>
            <Link href="/hotels">Hotels</Link>
            <Link href="/flights">Flights</Link>
            <Link href="/destinations">Destinations</Link>
          </nav>
          <nav aria-label="About this stay">
            <a href="#rooms">Rooms and board basis</a>
            <a href="#hotel-description">Hotel details</a>
            <a href="#hotel-reviews">Guest reviews</a>
            <a href="#hotel-map">Map and address</a>
          </nav>
          <nav aria-label="Best Holidays">
            <Link href="/">Best Holidays</Link>
            <Link href="/holiday-types">Holiday types</Link>
            {termsUrl && <a href={termsUrl}>Booking terms</a>}
            {privacyUrl && <a href={privacyUrl}>Privacy policy</a>}
            {newsletterUrl && <a href={newsletterUrl}>Travel emails</a>}
            <a href="/destination-photo-credits.html">Photo credits</a>
          </nav>
        </div>
      </footer>
    );
  return (
    <footer className={styles.footer} lang={locale} dir={dir}>
      <div className={styles.footerInner}>
        <div className={styles.footerBrandColumn}>
          <Link href="/" className={styles.brand} aria-label={messages.header.home}>
            <SiteLogo />
          </Link>
          <p>{messages.footer.introduction}</p>
        </div>
        <nav className={styles.footerLinkColumn} aria-label={messages.footer.exploreLabel}>
          <h2>{messages.footer.escape}</h2>
          <Link href="/flights" lang="en">
            Search flights
          </Link>
          <Link href="/hotels">{messages.footer.searchHotels}</Link>
          <Link href="/#flights-and-hotels" lang="en" onClick={openSearchTab}>
            Flights + hotel
          </Link>
          <Link href="/destinations">{messages.header.exploreDestinations}</Link>
          <Link href="/holiday-types" lang="en">
            Holiday types
          </Link>
          <Link href="/#holiday-inspiration">{messages.header.holidayInspiration}</Link>
          <Link href="/#saved-destinations">{messages.header.savedInspiration}</Link>
          {newsletterUrl && (
            <a href={newsletterUrl} lang="en">
              Sign up for travel emails
            </a>
          )}
          {process.env.NODE_ENV !== 'production' && (
            <Link href="/preview/hotels" lang="en">
              Hotel booking demo
            </Link>
          )}
        </nav>
        <nav className={styles.footerLinkColumn} aria-label={messages.footer.tripLabel}>
          <h2>{messages.footer.trip}</h2>
          <Link href="/holidays?planner=1" lang="en">
            Plan a two-city trip
          </Link>
          <Link href="/bookings">{messages.footer.manageBooking}</Link>
          <Link href="/account">{messages.footer.account}</Link>
          <Link href="/help">{messages.header.help}</Link>
          <Link href="/favorites" lang="en">
            Saved hotels
          </Link>
        </nav>
      </div>
      <div className={styles.footerBottom}>
        <a href="/destination-photo-credits.html" lang="en">
          Destination photo credits
        </a>
        {privacyUrl && (
          <a href={privacyUrl} lang="en">
            Privacy policy
          </a>
        )}
        {termsUrl && (
          <a href={termsUrl} lang="en">
            Booking terms
          </a>
        )}
        <span lang="en" dir="ltr">
          © {new Date().getFullYear()} Best Holidays
        </span>
      </div>
    </footer>
  );
}
