'use client';

import { Building2, Globe2, MapPin, Search, Sun } from 'lucide-react';
import { useState } from 'react';

import { destinationPresentation } from '@/features/hotel-search/data/destination-presentation';
import type { DestinationVisual } from '@/features/hotel-search/utils/destination-options';

import styles from './destination-option.module.css';
import { HotelImage } from './hotel-image';

export function DestinationOption({
  option,
  id,
  active,
  departureDate,
  onActive,
  onSelect,
}: {
  option: DestinationVisual;
  id: string;
  active: boolean;
  departureDate?: string;
  onActive: () => void;
  onSelect: () => void;
}) {
  const [failedImage, setFailedImage] = useState('');
  const { image: placeImage, climate } = option.location
    ? destinationPresentation({
        name: option.location,
        countryCode: option.countryCode,
        departureDate,
        region: option.region,
        geonameId: option.geonameId,
        monthlyHighC: option.monthlyHighC,
      })
    : {};
  const image = option.image || (option.kind === 'hotel' ? undefined : placeImage);
  const showImage = !!image && failedImage !== image;
  const satellite = !showImage && option.kind === 'destination' ? option.satellite : undefined;
  const Icon =
    option.kind === 'hotel'
      ? Building2
      : option.kind === 'country'
        ? Globe2
        : option.kind === 'custom'
          ? Search
          : MapPin;
  const detailId = id + '-climate';
  const detail =
    climate &&
    `${climate.month} typical daytime high in ${climate.location}, ${climate.celsius} degrees Celsius`;
  return (
    <button
      id={id}
      type="button"
      role="option"
      aria-selected={active}
      aria-label={[option.name, option.hint, option.badge, satellite && 'Satellite view']
        .filter(Boolean)
        .join(' ')}
      aria-describedby={climate ? detailId : undefined}
      tabIndex={-1}
      className={styles.option}
      onPointerDown={(event) => event.preventDefault()}
      onPointerMove={onActive}
      onClick={onSelect}
    >
      <span className={styles.photo} aria-hidden="true">
        {showImage ? (
          <HotelImage
            src={image}
            width={52}
            height={48}
            sizes="52px"
            alt=""
            unoptimized={!image.startsWith('/')}
            onError={() => setFailedImage(image)}
          />
        ) : satellite ? (
          <span
            className={styles.satellite}
            title={'Satellite view around ' + option.name}
            style={{
              backgroundImage: 'url(/images/destinations/satellite/' + satellite.sheet + '.webp)',
              backgroundPosition: `${((satellite.cell % 16) * 100) / 15}% ${(Math.floor(satellite.cell / 16) * 100) / 15}%`,
            }}
          />
        ) : (
          <Icon size={19} />
        )}
      </span>
      <span className={styles.description}>
        <strong>{option.name}</strong>
        <small>
          {option.hint}
          {satellite && <span className={styles.badge}> · Satellite view</span>}
          {option.badge && <span className={styles.badge}> · {option.badge}</span>}
        </small>
      </span>
      {climate && (
        <>
          <span className={styles.climate} aria-hidden="true" title={detail}>
            <span>
              <Sun size={14} /> {climate.celsius}°C
            </span>
            <small>{climate.month.slice(0, 3)} high</small>
          </span>
          <span className="sr-only" id={detailId}>
            {detail}
          </span>
        </>
      )}
    </button>
  );
}
