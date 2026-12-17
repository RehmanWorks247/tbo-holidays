'use client';

import type { Hotel } from '@hotel/contracts';
import {
  BadgeCheck,
  CalendarCheck,
  ChevronLeft,
  ChevronRight,
  Headphones,
  Heart,
  Images,
  MapPin,
  Utensils,
  Waves,
  Wifi,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { HotelImage } from '@/features/hotel-search/components/hotel-image';
import { HotelLocationMap } from '@/features/hotel-search/components/hotel-locations';
import { useSavedHotels } from '@/features/hotel-search/queries/use-saved-hotels';
import type { SiteLocale } from '@/lib/site-preferences';

import styles from './hotel-tab-information.module.css';

const tabs = [
  { id: 'hotel-description', label: 'Description' },
  { id: 'hotel-reviews', label: 'Reviews' },
  { id: 'hotel-map', label: 'Map' },
] as const;

function watchHash(notify: () => void) {
  window.addEventListener('hashchange', notify);
  window.addEventListener('popstate', notify);
  return () => {
    window.removeEventListener('hashchange', notify);
    window.removeEventListener('popstate', notify);
  };
}

function HotelDescription({ description }: { description: string | undefined }) {
  const text = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [canExpand, setCanExpand] = useState(false);
  useEffect(() => {
    const element = text.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      const lineHeight = parseFloat(getComputedStyle(element).lineHeight);
      setCanExpand(element.scrollHeight > lineHeight * 3 + 1);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [description]);
  return (
    <div className={styles.about}>
      <h3>About this hotel</h3>
      <div
        className={styles.copy}
        data-expanded={expanded}
        data-overflows={canExpand}
        id="hotel-description-copy"
      >
        <p ref={text} lang={description ? 'und' : 'en'} dir="auto">
          {description || 'A description is currently unavailable for this hotel.'}
        </p>
      </div>
      {canExpand && (
        <button
          type="button"
          className={styles.more}
          aria-controls="hotel-description-copy"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          Read {expanded ? 'less' : 'more'}
        </button>
      )}
    </div>
  );
}

function HotelFacilities({ hotel, locale }: { hotel: Hotel; locale: SiteLocale }) {
  const unique = [...new Set(hotel.facilities.map((name) => name.trim()).filter(Boolean))];
  const amenities: string[] = [],
    wellness: string[] = [],
    food: string[] = [];
  for (const facility of unique) {
    if (
      /\b(bars?|restaurants?|café|cafes?|dining|drinks?|breakfast|meals?|buffets?|coffee|tea|culinary)\b/i.test(
        facility,
      )
    )
      food.push(facility);
    else if (
      /\b(pools?|swimming|spas?|fitness|gyms?|wellness|saunas?|terraces?|massage|steam room|sun loungers?|water park)\b/i.test(
        facility,
      )
    )
      wellness.push(facility);
    else amenities.push(facility);
  }
  const highlights = [
    ...(hotel.beachDistanceMeters !== undefined
      ? [`Beach · ${hotel.beachDistanceMeters.toLocaleString(locale)} m`]
      : []),
    ...amenities.slice(0, 4),
    ...wellness.slice(0, 3),
    ...food.slice(0, 2),
    ...unique,
  ];
  const top = [...new Set(highlights)].slice(0, 9);
  const categories = [
    { label: 'Amenities', items: amenities, Icon: Wifi },
    { label: 'Pool and wellness', items: wellness, Icon: Waves },
    { label: 'Food and drink', items: food, Icon: Utensils },
  ];
  return (
    <>
      {top.length > 0 && (
        <section className={styles.glance}>
          <h3>At a glance</h3>
          <ul>
            {top.map((item) => (
              <li key={item} lang="und" dir="auto">
                {item}
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className={styles.categories}>
        {categories
          .filter(({ items }) => items.length)
          .map(({ label, items, Icon }) => (
            <section key={label}>
              <h3>
                <Icon size={19} aria-hidden="true" />
                {label}
              </h3>
              <ul>
                {items.slice(0, 8).map((item) => (
                  <li key={item} lang="und" dir="auto">
                    {item}
                  </li>
                ))}
              </ul>
              {items.length > 8 && (
                <details>
                  <summary>More {label.toLowerCase()}</summary>
                  <ul>
                    {items.slice(8).map((item) => (
                      <li key={item} lang="und" dir="auto">
                        {item}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>
          ))}
      </div>
    </>
  );
}

function HotelGallery({
  hotel,
  score,
  reviewCount,
}: {
  hotel: Hotel;
  score?: string;
  reviewCount?: string;
}) {
  const favorites = useSavedHotels();
  const saved = favorites.ids.includes(hotel.id);
  const mock = hotel.source === 'mock';
  const [failed, setFailed] = useState<string[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const photos = [...new Set(hotel.images)].filter((url) => !failed.includes(url));
  const active = Math.max(0, photos.indexOf(selected ?? ''));
  const current = photos[active];
  const visible = photos.slice(0, 5);
  const more = photos.length - visible.length;
  const change = (step: number) =>
    setSelected(photos[(active + step + photos.length) % photos.length] ?? null);
  function removePhoto(url: string) {
    setFailed((previous) => (previous.includes(url) ? previous : [...previous, url]));
  }
  if (!current) return null;
  return (
    <>
      <div
        className={styles.mosaic}
        data-count={visible.length}
        aria-label={`Photos of ${hotel.name}`}
      >
        {visible.map((photo, index) => (
          <button
            className={styles.tile}
            type="button"
            key={photo}
            onClick={(event) => {
              trigger.current = event.currentTarget;
              setSelected(photo);
            }}
            aria-label={`View photo ${index + 1} of ${hotel.name}`}
          >
            <HotelImage
              src={photo}
              fill
              alt={`${mock ? 'Sample hotel photo' : hotel.name} ${index + 1}`}
              sizes={
                index === 0 ? '(max-width: 700px) 55vw, 420px' : '(max-width: 700px) 25vw, 210px'
              }
              unoptimized={!photo.startsWith('/images/')}
              onError={() => removePhoto(photo)}
            />
            {index === visible.length - 1 && (
              <span className={styles.count}>
                {more > 0 ? (
                  `+ ${more} photos`
                ) : (
                  <>
                    <Images size={15} aria-hidden="true" /> {photos.length}{' '}
                    {photos.length === 1 ? 'photo' : 'photos'}
                  </>
                )}
              </span>
            )}
          </button>
        ))}
        {!mock && (
          <button
            type="button"
            className={styles.favorite}
            aria-label={`${saved ? 'Unsave' : 'Save'} ${hotel.name}`}
            aria-pressed={saved}
            disabled={favorites.pending}
            onClick={() => favorites.toggle(hotel.id)}
          >
            <Heart size={18} aria-hidden="true" fill={saved ? 'currentColor' : 'none'} />
          </button>
        )}
        {(score || reviewCount) && (
          <a href="#hotel-reviews" className={styles.reviewBadge}>
            {score && <strong>{score}</strong>}
            <span>
              {score && <b>{mock ? 'Sample rating' : 'Guest rating'} /10</b>}
              {reviewCount}
            </span>
          </a>
        )}
      </div>
      {favorites.error && !mock && <p role="alert">{favorites.error}</p>}
      <Dialog
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
      >
        <DialogContent
          className={styles.lightbox}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            trigger.current?.focus();
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
              event.preventDefault();
              change(event.key === 'ArrowRight' ? 1 : -1);
            }
          }}
        >
          <DialogTitle lang="und" dir="auto">
            {hotel.name}
          </DialogTitle>
          <DialogDescription>
            {mock ? 'Illustrative photos of this sample hotel.' : 'Hotel photo gallery'}
          </DialogDescription>
          <div className={styles.fullPhoto}>
            <HotelImage
              src={current}
              alt={`${mock ? 'Sample hotel photo' : hotel.name} ${active + 1}`}
              fill
              sizes="90vw"
              unoptimized={!current.startsWith('/images/')}
              onError={() => removePhoto(current)}
            />
          </div>
          <div className={styles.controls}>
            <button
              type="button"
              aria-label="Previous hotel photo"
              onClick={() => change(-1)}
              disabled={photos.length < 2}
            >
              <ChevronLeft aria-hidden="true" size={20} />
            </button>
            <span aria-live="polite">
              {active + 1} / {photos.length}
            </span>
            <button
              type="button"
              aria-label="Next hotel photo"
              onClick={() => change(1)}
              disabled={photos.length < 2}
            >
              <ChevronRight aria-hidden="true" size={20} />
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function HotelTabInformation({
  hotel,
  locale = 'en-GB',
}: {
  hotel: Hotel;
  locale?: SiteLocale;
}) {
  const hash = useSyncExternalStore(
    watchHash,
    () => window.location.hash,
    () => '',
  );
  const active = tabs.find(({ id }) => '#' + id === hash)?.id ?? 'hotel-description';
  const tablist = useRef<HTMLElement>(null);
  useEffect(() => {
    const initial = tabs.find(({ id }) => '#' + id === window.location.hash);
    if (initial) document.getElementById(initial.id)?.scrollIntoView({ block: 'start' });
  }, []);
  const mock = hotel.source === 'mock';
  const score = hotel.reviewScore?.toLocaleString(locale, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  const reviewCount =
    hotel.reviewCount === undefined
      ? undefined
      : `${hotel.reviewCount.toLocaleString(locale)} ${mock ? 'sample ' : ''}${hotel.reviewCount === 1 ? 'review' : 'reviews'}`;
  const country =
    hotel.countryCode && /^[A-Z]{2}$/.test(hotel.countryCode)
      ? new Intl.DisplayNames([locale], { type: 'region' }).of(hotel.countryCode)
      : hotel.countryCode;
  const address = [
    ...new Set(
      [hotel.address, hotel.neighbourhood, hotel.city, country]
        .map((part) =>
          part
            ?.trim()
            .replace(/[,،]+$/, '')
            .trimEnd(),
        )
        .filter(Boolean),
    ),
  ].join(', ');
  const benefits = [
    { Icon: BadgeCheck, label: 'Review prices before booking', href: '/help' },
    { Icon: CalendarCheck, label: 'Manage your trips online', href: '/bookings' },
    { Icon: Headphones, label: 'Plan with our travel team', href: '/holidays?planner=1' },
  ];
  return (
    <section className={styles.band} aria-label="Hotel information" lang="en">
      <div className={styles.layout}>
        <div className={styles.content}>
          <nav
            ref={tablist}
            className={styles.tabs}
            role="tablist"
            aria-label="Property information"
          >
            {tabs.map(({ id, label }, i) => (
              <a
                id={id}
                key={id}
                href={'#' + id}
                role="tab"
                aria-selected={active === id}
                aria-controls={id + '-panel'}
                tabIndex={active === id ? 0 : -1}
                onKeyDown={(event) => {
                  const indices: Record<string, number> = {
                    ArrowLeft: (i + tabs.length - 1) % tabs.length,
                    ArrowRight: (i + 1) % tabs.length,
                    Home: 0,
                    End: tabs.length - 1,
                  };
                  const next = indices[event.key];
                  if (next === undefined) return;
                  event.preventDefault();
                  const target =
                    tablist.current?.querySelectorAll<HTMLAnchorElement>('[role="tab"]')[next];
                  target?.focus();
                  target?.click();
                }}
              >
                {label}
              </a>
            ))}
          </nav>
          <div
            id="hotel-description-panel"
            role="tabpanel"
            aria-labelledby="hotel-description"
            hidden={active !== 'hotel-description'}
          >
            <HotelGallery key={hotel.id} hotel={hotel} score={score} reviewCount={reviewCount} />
            <HotelDescription key={hotel.description} description={hotel.description} />
            <HotelFacilities hotel={hotel} locale={locale} />
          </div>
          <div
            id="hotel-reviews-panel"
            role="tabpanel"
            aria-labelledby="hotel-reviews"
            hidden={active !== 'hotel-reviews'}
            className={styles.detailPanel}
          >
            <h3>Guest reviews</h3>
            {score || reviewCount ? (
              <>
                <div className={styles.rating}>
                  {score && (
                    <strong>
                      {score}
                      <small>/10</small>
                    </strong>
                  )}
                  <b>{reviewCount ?? (mock ? 'Sample rating' : 'Guest rating')}</b>
                </div>
                <p>Individual guest reviews are unavailable for this hotel.</p>
              </>
            ) : (
              <p>Guest ratings and reviews are currently unavailable for this hotel.</p>
            )}
          </div>
          <div
            id="hotel-map-panel"
            role="tabpanel"
            aria-labelledby="hotel-map"
            hidden={active !== 'hotel-map'}
            className={styles.detailPanel}
          >
            <h3>Hotel location</h3>
            {address && (
              <address>
                <MapPin size={18} aria-hidden="true" />
                <span lang="und" dir="auto">
                  {address}
                </span>
              </address>
            )}
            {active === 'hotel-map' &&
              (hotel.latitude !== undefined && hotel.longitude !== undefined ? (
                <>
                  {mock && <p>This marker shows an approximate sample location.</p>}
                  <HotelLocationMap
                    name={hotel.name}
                    latitude={hotel.latitude}
                    longitude={hotel.longitude}
                  />
                </>
              ) : (
                <>
                  <p>The exact hotel position is unavailable.</p>
                  {address && (
                    <a
                      className={styles.more}
                      href={
                        'https://www.openstreetmap.org/search?' +
                        new URLSearchParams({ query: address })
                      }
                      rel="noreferrer"
                      target="_blank"
                    >
                      Find {hotel.address ? 'the address' : 'the area'} on OpenStreetMap
                    </a>
                  )}
                </>
              ))}
          </div>
        </div>
        <aside className={styles.benefits} aria-label="Why book with us">
          <h2>Why book with us</h2>
          {benefits.map(({ Icon, label, href }) => (
            <Link key={href} href={href}>
              <Icon size={26} aria-hidden="true" />
              {label}
            </Link>
          ))}
        </aside>
      </div>
    </section>
  );
}
