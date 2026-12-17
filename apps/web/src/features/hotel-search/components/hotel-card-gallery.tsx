'use client';

import { Building2, ChevronLeft, ChevronRight, Images } from 'lucide-react';
import Link from 'next/link';
import { type KeyboardEvent, type PointerEvent, useRef, useState } from 'react';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';

import styles from './hotel-card-gallery.module.css';
import { HotelImage } from './hotel-image';

type Gallery = {
  images: string[];
  loading?: boolean;
  loaded: (url: string) => void;
  reject: (url: string) => void;
  loadAll?: () => void;
  loadingMore?: boolean;
};

export function HotelCardGallery({
  name,
  href,
  gallery,
  sample,
  priority,
}: {
  name: string;
  href: string;
  gallery: Gallery;
  sample: boolean;
  priority: boolean;
}) {
  const { images, loading, loaded, reject, loadAll, loadingMore } = gallery;
  const [position, select] = useState(0);
  const index = position < images.length ? position : 0;
  const active = images[index];
  const cover = useRef<HTMLAnchorElement>(null);
  const start = useRef<{ id: number; x: number; y: number } | null>(null);
  const swiped = useRef(false);
  // Large properties can have hundreds of photos. Keep only the nearby thumbnails mounted.
  const first = Math.max(0, Math.min(index - 2, images.length - 5));

  function step(direction: number) {
    if (images.length > 1) select((index + direction + images.length) % images.length);
  }
  function keyboard(event: KeyboardEvent) {
    if (event.ctrlKey || event.altKey || event.metaKey || images.length < 2) return;
    switch (event.key) {
      case 'ArrowLeft':
        step(-1);
        break;
      case 'ArrowRight':
        step(1);
        break;
      case 'Home':
        select(0);
        break;
      case 'End':
        select(images.length - 1);
        break;
      default:
        return;
    }
    event.preventDefault();
  }
  const swipe = {
    onPointerDown(event: PointerEvent) {
      swiped.current = false;
      start.current =
        event.isPrimary && event.pointerType === 'touch'
          ? { id: event.pointerId, x: event.clientX, y: event.clientY }
          : null;
    },
    onPointerCancel() {
      start.current = null;
    },
    onPointerUp(event: PointerEvent) {
      const origin = start.current;
      start.current = null;
      if (!origin || origin.id !== event.pointerId) return;
      const distance = event.clientX - origin.x;
      if (Math.abs(distance) < 40 || Math.abs(distance) < Math.abs(event.clientY - origin.y))
        return;
      swiped.current = true;
      step(distance < 0 ? 1 : -1);
    },
  };

  function image(expanded: boolean) {
    if (!active) {
      return loading ? (
        <span className="block h-full animate-pulse bg-muted" aria-label="Loading hotel photos" />
      ) : (
        <span className={styles.unavailable} role="status">
          <Building2 size={40} aria-hidden="true" />
          Photo unavailable
        </span>
      );
    }
    return (
      <HotelImage
        src={active}
        alt={sample ? `Illustrative photo ${index + 1} of ${name}` : `${name} · photo ${index + 1}`}
        fill
        sizes={
          expanded
            ? '(max-width: 1050px) 100vw, 1024px'
            : '(max-width: 640px) 100vw, (max-width: 1000px) 42vw, 400px'
        }
        className={expanded ? styles.expanded : styles.cover}
        priority={!expanded && priority && index === 0}
        unoptimized={!active.startsWith('/')}
        onLoad={() => loaded(active)}
        onError={() => reject(active)}
      />
    );
  }

  const arrows = images.length > 1 && (
    <>
      <button
        type="button"
        className={`${styles.arrow} ${styles.previous}`}
        onClick={() => step(-1)}
        aria-label={`Previous photo of ${name}`}
      >
        <ChevronLeft size={22} aria-hidden="true" />
      </button>
      <button
        type="button"
        className={`${styles.arrow} ${styles.next}`}
        onClick={() => step(1)}
        aria-label={`Next photo of ${name}`}
      >
        <ChevronRight size={22} aria-hidden="true" />
      </button>
    </>
  );

  return (
    <>
      <Link
        ref={cover}
        prefetch={false}
        href={href}
        className={styles.link}
        aria-label={`View ${name}`}
        {...swipe}
        onClick={(event) => {
          if (event.detail && swiped.current) event.preventDefault();
        }}
      >
        {image(false)}
      </Link>
      {arrows}
      <Dialog
        onOpenChange={(open) => {
          if (open) loadAll?.();
        }}
      >
        {active && (
          <div className={styles.caption} lang="en">
            <DialogTrigger className={styles.trigger} aria-label={`See all photos of ${name}`}>
              <Images size={16} aria-hidden="true" /> See all photos
            </DialogTrigger>
            <span className={styles.count} aria-live="polite" aria-atomic="true" dir="ltr">
              {index + 1} / {images.length}
            </span>
          </div>
        )}
        <DialogContent
          lang="en"
          className="w-[calc(100%-1rem)] max-w-5xl p-0"
          closeLabel="Close photo gallery"
          onKeyDown={keyboard}
          onCloseAutoFocus={(event) => {
            if (!active) {
              event.preventDefault();
              cover.current?.focus();
            }
          }}
        >
          <div className={styles.header}>
            <DialogTitle dir="auto" className="break-words">
              {name}
            </DialogTitle>
            <DialogDescription aria-live="polite" aria-atomic="true">
              {sample ? 'Illustrative hotel photos' : 'Hotel photos'}
              {active && ` · ${index + 1} of ${images.length}`}
              {loadingMore && ' · Loading more photos…'}
            </DialogDescription>
          </div>
          <div className={styles.stage}>
            <div className={styles.viewer} {...swipe}>
              {image(true)}
            </div>
            {arrows}
          </div>
          {images.length > 1 && (
            <div className={styles.thumbnails} role="group" aria-label="Choose a photo" dir="ltr">
              {images.slice(first, first + 5).map((url, i) => (
                <button
                  type="button"
                  key={url}
                  aria-label={`Show photo ${first + i + 1}`}
                  aria-pressed={index === first + i}
                  onClick={() => select(first + i)}
                >
                  <HotelImage
                    src={url}
                    unoptimized={!url.startsWith('/')}
                    alt=""
                    fill
                    sizes="84px"
                    className={styles.cover}
                    onError={(event) => {
                      event.currentTarget.hidden = true;
                    }}
                  />
                  <span>{first + i + 1}</span>
                </button>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
