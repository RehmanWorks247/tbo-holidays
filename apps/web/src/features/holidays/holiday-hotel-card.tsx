'use client';

import type { Hotel } from '@hotel/contracts';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Heart,
  Hotel as HotelIcon,
  Images,
  Info,
  MapPin,
  MessageSquareText,
  Share2,
  Star,
} from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';

import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { HotelImage } from '@/features/hotel-search/components/hotel-image';
import { HotelLocationMap } from '@/features/hotel-search/components/hotel-locations';
import { usePhotoFallback } from '@/features/hotel-search/queries/use-hotel-photos';
import { useSavedHotels } from '@/features/hotel-search/queries/use-saved-hotels';

import styles from './holiday-hotel-card.module.css';

const panels = {
  details: 'Description',
  reviews: 'Reviews',
  map: 'Map',
  gallery: 'Photos',
} as const;
type Panel = keyof typeof panels;

export function HolidayHotelCard({
  hotel,
  locale = 'en-GB',
  children,
  inlineInformation = false,
}: {
  hotel: Hotel;
  locale?: string;
  children?: ReactNode;
  inlineInformation?: boolean;
}) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const [index, setPhotoIndex] = useState(0);
  const returnFocus = useRef<HTMLButtonElement>(null);
  const favorites = useSavedHotels();
  const saved = favorites.ids.includes(hotel.id);
  const [sharedUrl, setSharedUrl] = useState<string>();
  const [copied, setCopied] = useState(false);
  const mock = hotel.source === 'mock';
  const country =
    hotel.countryCode && /^[A-Z]{2}$/.test(hotel.countryCode)
      ? new Intl.DisplayNames([locale], { type: 'region' }).of(hotel.countryCode)
      : hotel.countryCode;
  const area = [...new Set([hotel.neighbourhood, hotel.city, country].filter(Boolean))].join(', ');
  const hasCoordinates = hotel.latitude !== undefined && hotel.longitude !== undefined;
  const hasLocation = Boolean(hasCoordinates || hotel.address || area);
  const addressSearch = new URLSearchParams({
    query: [hotel.address, area].filter(Boolean).join(', '),
  });
  const { usable, loaded, reject } = usePhotoFallback();
  const photos = usable(hotel.images);
  const photoIndex = index < photos.length ? index : 0;
  const selectedPhoto = photos[photoIndex];
  const score =
    hotel.reviewScore === undefined
      ? undefined
      : hotel.reviewScore.toLocaleString(locale, {
          minimumFractionDigits: 1,
          maximumFractionDigits: 1,
        });
  const reviewCount =
    hotel.reviewCount === undefined
      ? undefined
      : `${hotel.reviewCount.toLocaleString(locale)} ${mock ? 'sample ' : ''}${hotel.reviewCount === 1 ? 'review' : 'reviews'}`;
  function openPanel(next: Panel, button: HTMLButtonElement) {
    returnFocus.current = button;

    setPanel(next);
  }
  async function share() {
    const shareUrl = new URL(window.location.href);
    shareUrl.searchParams.delete('nationality');
    shareUrl.searchParams.delete('dealNationality');
    const url = shareUrl.href;
    try {
      await navigator.clipboard.writeText(url);
      setSharedUrl(undefined);
      setCopied(true);
    } catch {
      setSharedUrl(url);
      setCopied(false);
    }
  }
  function changePhoto(step: number) {
    setPhotoIndex((photoIndex + step + photos.length) % photos.length);
  }
  function informationLink(
    target: 'details' | 'reviews' | 'map',
    label: ReactNode,
    className?: string,
  ) {
    if (inlineInformation)
      return (
        <a href={'#hotel-' + (target === 'details' ? 'description' : target)} className={className}>
          {label}
        </a>
      );
    return (
      <button
        type="button"
        className={className}
        onClick={(event) => openPanel(target, event.currentTarget)}
      >
        {label}
      </button>
    );
  }
  return (
    <aside
      className={styles.card}
      data-inline-information={inlineInformation || undefined}
      aria-label="Your chosen hotel"
    >
      <div className={styles.media}>
        {selectedPhoto ? (
          <>
            <button
              type="button"
              className={styles.cover}
              onClick={(event) => openPanel('gallery', event.currentTarget)}
              aria-label={`View photos of ${hotel.name}`}
            >
              <HotelImage
                src={selectedPhoto}
                onLoad={() => loaded(selectedPhoto)}
                onError={() => reject(selectedPhoto)}
                alt={mock ? 'Illustrative hotel setting' : hotel.name}
                fill
                priority={photoIndex === 0}
                sizes="(max-width: 700px) 100vw, 330px"
                unoptimized={!selectedPhoto.startsWith('/images/')}
              />
              <span className={styles.photoCount}>
                <Images size={15} aria-hidden="true" />
                {photoIndex + 1} / {photos.length}
              </span>
            </button>
            {photos.length > 1 && (
              <>
                <button
                  type="button"
                  className={styles.previous}
                  aria-label={`Previous photo of ${hotel.name}`}
                  onClick={() => changePhoto(-1)}
                >
                  <ChevronLeft size={19} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className={styles.next}
                  aria-label={`Next photo of ${hotel.name}`}
                  onClick={() => changePhoto(1)}
                >
                  <ChevronRight size={19} aria-hidden="true" />
                </button>
              </>
            )}
          </>
        ) : (
          <div className={styles.emptyCover}>
            <HotelIcon size={36} aria-hidden="true" />
            <span>Hotel photos unavailable</span>
          </div>
        )}
        {!mock && (
          <button
            type="button"
            className={styles.save}
            aria-pressed={saved}
            aria-label={`${saved ? 'Unsave' : 'Save'} ${hotel.name}`}
            disabled={favorites.pending}
            onClick={() => favorites.toggle(hotel.id)}
          >
            <Heart size={19} fill={saved ? 'currentColor' : 'none'} aria-hidden="true" />
          </button>
        )}
      </div>
      <div className={styles.info}>
        {favorites.error && !mock && (
          <p role="alert" className={styles.note}>
            {favorites.error}
          </p>
        )}
        <div className={styles.classification}>
          {!!hotel.starRating && (
            <span role="img" className={styles.stars} aria-label={`${hotel.starRating}-star hotel`}>
              {Array.from({ length: Math.floor(hotel.starRating) }, (_, i) => (
                <Star key={i} size={14} fill="currentColor" aria-hidden="true" />
              ))}
            </span>
          )}
          <button
            type="button"
            className={styles.share}
            aria-label="Share this holiday"
            onClick={share}
          >
            <Share2 size={18} aria-hidden="true" />
          </button>
        </div>
        {copied && (
          <p role="status" className={styles.note}>
            Holiday link copied.
          </p>
        )}
        {sharedUrl && (
          <label className={styles.manualLink}>
            Copy your holiday link
            <input readOnly value={sharedUrl} onFocus={(event) => event.target.select()} />
          </label>
        )}
        <h1 lang="und" dir="auto" translate="no">
          {informationLink('details', hotel.name)}
        </h1>
        {area && (
          <p className={styles.area} lang="und" dir="auto">
            {area}
          </p>
        )}
        {hotel.address && !inlineInformation && (
          <p className={styles.address}>
            <MapPin size={15} aria-hidden="true" />
            <span lang="und" dir="auto">
              {hotel.address}
            </span>
          </p>
        )}
        {informationLink(
          'reviews',
          <>
            {score !== undefined ? (
              <span className={styles.score}>
                {score}
                <small>/10</small>
              </span>
            ) : (
              <MessageSquareText size={16} aria-hidden="true" />
            )}
            <span>{reviewCount ?? (mock ? 'Sample guest reviews' : 'Guest reviews')}</span>
          </>,
          styles.reviewLink,
        )}
        <div className={styles.actions}>
          {informationLink(
            'details',
            <>
              <Info size={17} aria-hidden="true" />
              Hotel details
            </>,
          )}
          {hasLocation &&
            informationLink(
              'map',
              <>
                <MapPin size={17} aria-hidden="true" />
                {inlineInformation ? 'Map' : 'View map'}
              </>,
            )}
        </div>
        {children}
      </div>
      <Dialog
        open={panel !== null}
        onOpenChange={(open) => {
          if (!open) setPanel(null);
        }}
      >
        <DialogContent
          lang="en"
          className={styles.dialog}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            returnFocus.current?.focus();
          }}
        >
          <DialogTitle className={styles.dialogTitle} lang="und" dir="auto">
            {hotel.name}
          </DialogTitle>
          <DialogDescription>{area || hotel.address || 'Hotel information'}</DialogDescription>
          <div role="group" aria-label="Hotel information" className={styles.panels}>
            {(Object.keys(panels) as Panel[])
              .filter(
                (item) =>
                  (item !== 'gallery' || photos.length > 0) && (item !== 'map' || hasLocation),
              )
              .map((item) => (
                <button
                  key={item}
                  type="button"
                  aria-pressed={panel === item}
                  onClick={() => setPanel(item)}
                >
                  {panels[item]}
                </button>
              ))}
          </div>
          {panel === 'details' && (
            <section className={styles.details}>
              <h3>About the hotel</h3>
              <p lang={hotel.description ? 'und' : 'en'} dir="auto">
                {hotel.description || 'A description is currently unavailable for this property.'}
              </p>
              {hotel.facilities.length > 0 && (
                <>
                  <h3>Facilities</h3>
                  <ul>
                    {[...new Set(hotel.facilities)].map((facility) => (
                      <li key={facility}>
                        <Check size={17} aria-hidden="true" />
                        <span lang="und" dir="auto">
                          {facility}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {hotel.address && (
                <>
                  <h3>Address</h3>
                  <address lang="und" dir="auto">
                    {hotel.address}
                  </address>
                </>
              )}
            </section>
          )}
          {panel === 'gallery' && selectedPhoto && (
            <section className={styles.gallery} aria-label="Hotel photo gallery">
              <div className={styles.galleryImage}>
                <HotelImage
                  src={selectedPhoto}
                  onLoad={() => loaded(selectedPhoto)}
                  onError={() => reject(selectedPhoto)}
                  alt={`${mock ? 'Illustrative hotel photo' : hotel.name} ${photoIndex + 1}`}
                  fill
                  sizes="(max-width: 800px) 95vw, 760px"
                  unoptimized={!selectedPhoto.startsWith('/images/')}
                />
              </div>
              <div className={styles.controls}>
                <button
                  type="button"
                  disabled={photos.length < 2}
                  aria-label="Previous hotel photo"
                  onClick={() => changePhoto(-1)}
                >
                  <ChevronLeft size={19} />
                </button>
                <span aria-live="polite">
                  {photoIndex + 1} / {photos.length}
                </span>
                <button
                  type="button"
                  disabled={photos.length < 2}
                  aria-label="Next hotel photo"
                  onClick={() => changePhoto(1)}
                >
                  <ChevronRight size={19} />
                </button>
              </div>
              {mock && <p className={styles.note}>Illustrative photos of this sample hotel.</p>}
            </section>
          )}
          {panel === 'map' && (
            <section className={styles.details}>
              <h3>Hotel location</h3>
              {hotel.address && (
                <address lang="und" dir="auto">
                  {hotel.address}
                </address>
              )}
              {hotel.latitude !== undefined && hotel.longitude !== undefined ? (
                <>
                  {mock && (
                    <p className={styles.note}>This marker shows an approximate sample location.</p>
                  )}
                  <HotelLocationMap
                    name={hotel.name}
                    latitude={hotel.latitude}
                    longitude={hotel.longitude}
                  />
                </>
              ) : (
                <>
                  <p>The exact hotel position is unavailable.</p>
                  <a
                    className={styles.mapLink}
                    href={'https://www.openstreetmap.org/search?' + addressSearch}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Find {hotel.address ? 'the address' : 'the area'} on OpenStreetMap{' '}
                    <ExternalLink size={15} aria-hidden="true" />
                  </a>
                </>
              )}
            </section>
          )}
          {panel === 'reviews' && (
            <section className={styles.details}>
              <h3>Guest reviews</h3>
              {score !== undefined || reviewCount ? (
                <>
                  <div className={styles.ratingSummary}>
                    {score !== undefined && (
                      <span className={styles.score}>
                        {score}
                        <small>/10</small>
                      </span>
                    )}
                    <strong>
                      {reviewCount ?? (mock ? 'Sample guest rating' : 'Guest rating')}
                    </strong>
                  </div>
                  <p className={styles.note}>
                    Individual guest reviews are unavailable for this hotel.
                  </p>
                </>
              ) : (
                <p>Guest ratings and reviews are currently unavailable for this hotel.</p>
              )}
            </section>
          )}
        </DialogContent>
      </Dialog>
    </aside>
  );
}
