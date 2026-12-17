'use client';

import {
  ArrowRight,
  BedDouble,
  BookOpen,
  Building2,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Compass,
  Heart,
  Landmark,
  MapPin,
  Palmtree,
  Sun,
} from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useRef, useState } from 'react';

import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { savedHotelsPath, shoppingPreview } from '@/config/env';
import { useHolidayInspiration } from '@/features/hotel-search/components/holiday-inspiration-provider';
import { HotelPicks } from '@/features/hotel-search/components/hotel-picks';
import { RecentHotels } from '@/features/hotel-search/components/recent-hotels';
import { TravelSearch } from '@/features/hotel-search/components/travel-search';
import {
  type Destination,
  destinations,
  englishGuides,
} from '@/features/hotel-search/data/home-destinations';
import { useSitePreferences } from '@/providers/site-preferences-provider';
import { usePageMessages } from '@/providers/use-page-messages';

import styles from './holiday-home.module.css';

type Category = 'all' | Destination['category'];
const categories: { id: Category; icon: typeof Compass }[] = [
  { id: 'all', icon: Compass },
  { id: 'beach', icon: Palmtree },
  { id: 'city', icon: Building2 },
  { id: 'faraway', icon: Sun },
  { id: 'umrah', icon: Landmark },
];

export function HolidayHome() {
  const {
    messages: { home: copy },
    locale,
    dir,
    t,
  } = usePageMessages();
  const [category, setCategory] = useState<Category>('all');
  const { currency } = useSitePreferences();
  const places = { ...copy.places, ...englishGuides };
  const { savedIds, toggleSaved, storageError } = useHolidayInspiration();
  const [selected, setSelected] = useState<Destination | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [savedOpen, setSavedOpen] = useState(false);
  const lastTrigger = useRef<HTMLButtonElement | null>(null);
  const filtered = destinations.filter((item) => category === 'all' || item.category === category);
  const gallery = useRef<HTMLDivElement>(null);
  const saved = destinations.filter((item) => savedIds.includes(item.id));
  const selectedCopy = selected ? places[selected.id] : null;

  function scrollGallery(direction: 1 | -1) {
    const row = gallery.current;
    if (!row) return;
    const offset = direction * (dir === 'rtl' ? -1 : 1);
    const end = row.scrollWidth - row.clientWidth;
    const position = Math.abs(row.scrollLeft);
    if (direction > 0 && position >= end - 1) row.scrollTo({ left: 0 });
    else if (direction < 0 && position < 1) row.scrollTo({ left: -offset * end });
    else row.scrollBy({ left: offset * row.clientWidth });
  }

  function explore(destination: Destination, trigger: HTMLButtonElement) {
    lastTrigger.current = trigger;
    setSelected(destination);
  }
  return (
    <div className={styles.home} data-home lang={locale} dir={dir}>
      <section id="hotel-search" className={styles.searchBand} aria-label="Find a holiday or hotel">
        <div className={styles.tripLinks}>
          <Link href={shoppingPreview ? savedHotelsPath : '/bookings'} prefetch={false}>
            {shoppingPreview ? 'Saved hotels' : copy.help.myBookings}
          </Link>
          <a href="#travel-help">{copy.help.title}</a>
        </div>
        <TravelSearch initialProduct="flights-and-hotels" inspirationLabel={copy.search.inspire} />
      </section>

      <section className={styles.hero} aria-labelledby="home-heading">
        <div className={styles.heroPhoto}>
          <Image
            src="/images/holiday-bay.webp"
            alt=""
            fill
            sizes="(max-width: 1152px) 1152px, 100vw"
            preload
          />
        </div>
        <div className={styles.heroInner}>
          <div className={styles.heroCopy}>
            <h1 id="home-heading">
              {copy.hero.title.split('\n').map((line) => (
                <span key={line}>{line} </span>
              ))}
            </h1>
            <p>{copy.hero.description}</p>
            <Link className={styles.heroAction} href="/holidays">
              {copy.hero.action}
            </Link>
          </div>
          <div className={styles.collections}>
            <Link href="/holiday-types/beach-stays">
              <span>{copy.inspiration.beachAction}</span>
              <Palmtree aria-hidden="true" />
            </Link>
            <Link href="/holiday-types/city-breaks">
              <span>{copy.inspiration.cityAction}</span>
              <Building2 aria-hidden="true" />
            </Link>
          </div>
        </div>
      </section>

      <section id="holiday-inspiration" className={styles.exploreSection}>
        <div id="destinations" />
        <div className={styles.sectionHeading}>
          <h2>{copy.destinations.title}</h2>
          <div
            className={styles.filterTabs}
            role="group"
            aria-label={copy.destinations.categoriesLabel}
          >
            {categories.map(({ id, icon: Icon }) => (
              <button
                key={id}
                aria-pressed={category === id}
                className={category === id ? styles.selectedFilter : undefined}
                onClick={() => {
                  setCategory(id);
                  setShowAll(false);
                }}
              >
                <Icon size={16} aria-hidden="true" />
                {id === 'umrah' ? 'Umrah' : copy.categories[id]}
              </button>
            ))}
          </div>

          {category === 'all' && !showAll && (
            <div className={styles.galleryControls} lang="en">
              <button aria-label="Previous destinations" onClick={() => scrollGallery(-1)}>
                <ChevronLeft aria-hidden="true" />
              </button>
              <button aria-label="Next destinations" onClick={() => scrollGallery(1)}>
                <ChevronRight aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
        <div
          ref={gallery}
          key={category}
          className={styles.destinationGrid}
          data-scroll={category === 'all' && !showAll}
        >
          {filtered.map((destination) => (
            <article
              key={destination.id}
              className={styles.destinationCard}
              lang={destination.id in englishGuides ? 'en' : undefined}
            >
              <button
                className={styles.imageButton}
                onClick={(event) => explore(destination, event.currentTarget)}
                aria-label={t(copy.destinations.explore, { name: places[destination.id].name })}
              >
                <Image
                  src={`/images/${destination.image}`}
                  alt={places[destination.id].imageAlt}
                  fill
                  sizes="(max-width: 900px) 50vw, 360px"
                />
                <span className={styles.destinationDetails}>
                  <span className={styles.destinationCountry}>
                    <MapPin size={14} aria-hidden="true" />
                    {places[destination.id].country}
                  </span>
                  <strong>{places[destination.id].name}</strong>
                </span>
              </button>
              <button
                className={`${styles.saveButton} ${savedIds.includes(destination.id) ? styles.isSaved : ''}`}
                onClick={() => toggleSaved(destination.id)}
                aria-pressed={savedIds.includes(destination.id)}
                aria-label={t(
                  savedIds.includes(destination.id)
                    ? copy.destinations.unsave
                    : copy.destinations.save,
                  { name: places[destination.id].name },
                )}
              >
                <Heart
                  size={20}
                  aria-hidden="true"
                  fill={savedIds.includes(destination.id) ? 'currentColor' : 'none'}
                />
              </button>
            </article>
          ))}
        </div>
        <div className={styles.galleryLinks}>
          {category === 'all' ? (
            <button
              aria-expanded={showAll}
              className={styles.seeMore}
              onClick={() => setShowAll((value) => !value)}
            >
              {showAll ? copy.destinations.showFewer : copy.destinations.showMore}
              <ChevronDown
                className={showAll ? styles.rotated : undefined}
                size={18}
                aria-hidden="true"
              />
            </button>
          ) : null}
          <Link href="/destinations" className={styles.directoryLink} lang="en">
            View all destinations <ArrowRight size={17} aria-hidden="true" />
          </Link>
          <a
            href="#saved-destinations"
            className={styles.savedLink}
            onClick={() => setSavedOpen(true)}
          >
            <Heart size={17} aria-hidden="true" />
            <span>
              {saved.length
                ? t(copy.destinations.savedLinkCount, { count: saved.length })
                : copy.destinations.savedLink}
            </span>
          </a>
        </div>
      </section>

      <HotelPicks />
      <RecentHotels />
      <section id="saved-destinations" className={styles.savedSection}>
        <button
          className={styles.savedHeading}
          aria-expanded={savedOpen}
          aria-controls="saved-inspiration-content"
          onClick={() => setSavedOpen((open) => !open)}
        >
          <span>
            <Heart size={20} aria-hidden="true" />
            <strong>{copy.saved.title}</strong>
            <span className={styles.savedCount}>
              {t(copy.saved.count, { count: saved.length })}
            </span>
          </span>
          <ChevronDown
            size={20}
            className={savedOpen ? styles.rotated : undefined}
            aria-hidden="true"
          />
        </button>
        {storageError && (
          <p className={styles.savedEmpty} role="status" lang="en">
            Your browser could not {storageError === 'read' ? 'restore' : 'save'} the destination
            list. You can still keep places on this page.
          </p>
        )}
        <div id="saved-inspiration-content" hidden={!savedOpen}>
          {saved.length ? (
            <div className={styles.savedGrid}>
              {saved.map((destination) => (
                <div className={styles.savedItem} key={destination.id}>
                  <button onClick={(event) => explore(destination, event.currentTarget)}>
                    <Image src={`/images/${destination.image}`} alt="" width={70} height={56} />
                    <span>
                      {places[destination.id].name}
                      <small>{places[destination.id].country}</small>
                    </span>
                  </button>
                  <button
                    onClick={() => toggleSaved(destination.id)}
                    aria-label={t(copy.saved.remove, { name: places[destination.id].name })}
                  >
                    <Heart size={18} fill="currentColor" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className={styles.savedEmpty}>{copy.saved.empty}</p>
          )}
        </div>
        <span className="sr-only" role="status">
          {t(copy.saved.announcement, { count: saved.length })}
        </span>
      </section>

      <section id="travel-help" className={styles.helpSection}>
        <div>
          <h2>{copy.help.title}</h2>
          <p>{copy.help.description}</p>
          <Link href="/help" lang="en">
            <BookOpen size={17} aria-hidden="true" /> More travel help
          </Link>
        </div>
        <div className={styles.faqList}>
          <details>
            <summary>
              {copy.help.searchQuestion}
              <ChevronDown size={18} aria-hidden="true" />
            </summary>
            <p>{copy.help.searchAnswer}</p>
          </details>
          <details>
            <summary>
              {copy.help.priceQuestion}
              <ChevronDown size={18} aria-hidden="true" />
            </summary>
            <p>{copy.help.priceAnswer}</p>
          </details>
          <details>
            <summary>
              {copy.help.roomsQuestion}
              <ChevronDown size={18} aria-hidden="true" />
            </summary>
            <p>{copy.help.roomsAnswer}</p>
          </details>
          <details>
            <summary>
              {copy.help.bookingQuestion}
              <ChevronDown size={18} aria-hidden="true" />
            </summary>
            <p>
              {shoppingPreview ? (
                'This preview lets you search and save stays. Booking and payments are disabled.'
              ) : (
                <>
                  {copy.help.bookingAnswer} <a href="/bookings">{copy.help.myBookings}</a>
                </>
              )}
            </p>
          </details>
        </div>
      </section>

      <Dialog
        open={Boolean(selected)}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
      >
        <DialogContent
          className={styles.destinationDialog}
          lang={locale}
          dir={dir}
          closeLabel={copy.dialog.close}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            lastTrigger.current?.focus({ preventScroll: true });
          }}
        >
          {selected && selectedCopy ? (
            <>
              <div className={styles.dialogImage}>
                <Image
                  src={`/images/${selected.image}`}
                  alt={selectedCopy.imageAlt}
                  fill
                  sizes="(max-width: 640px) 100vw, 600px"
                />
              </div>
              <div className={styles.dialogContent}>
                <p className={styles.eyebrow}>{selectedCopy.country}</p>
                <DialogTitle className={styles.dialogTitle}>
                  {t(copy.dialog.title, { name: selectedCopy.name })}
                </DialogTitle>
                <DialogDescription
                  className={styles.dialogDescription}
                  lang={selected.id in englishGuides ? 'en' : undefined}
                >
                  {selectedCopy.description}
                </DialogDescription>
                <ul className={styles.highlights}>
                  {(['highlightOne', 'highlightTwo', 'highlightThree'] as const).map((key) => (
                    <li key={key}>
                      <Check size={16} aria-hidden="true" />
                      {selectedCopy[key]}
                    </li>
                  ))}
                </ul>
                <Link
                  href={
                    selected.search
                      ? `/hotels?${new URLSearchParams({ destination: selected.search, currency })}`
                      : '/destinations'
                  }
                  className={styles.primaryLink}
                  onClick={() => {
                    setSelected(null);
                  }}
                >
                  <BedDouble size={18} aria-hidden="true" />
                  {copy.dialog.action}
                </Link>
                <p className={styles.dialogNote}>{copy.dialog.note}</p>
              </div>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
