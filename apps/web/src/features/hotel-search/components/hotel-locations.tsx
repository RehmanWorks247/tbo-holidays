'use client';

import type { Hotel } from '@hotel/contracts';
import { MapPin } from 'lucide-react';
import { useState } from 'react';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';

import styles from './hotel-shopping.module.css';

export function HotelLocations({ hotels }: { hotels: Hotel[] }) {
  const [selectedId, setSelectedId] = useState('');
  const places = hotels.filter(
    (hotel): hotel is Hotel & { latitude: number; longitude: number } =>
      hotel.latitude !== undefined && hotel.longitude !== undefined,
  );
  const place = places.find((hotel) => hotel.id === selectedId) ?? places[0];
  if (!place) return null;
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button type="button" className={styles.tool} lang="en">
          <MapPin size={17} aria-hidden="true" /> View map
        </button>
      </DialogTrigger>
      <DialogContent className={styles.dialog} lang="en">
        <DialogTitle>Hotel location</DialogTitle>
        <DialogDescription>
          {place.source === 'mock'
            ? 'Sample locations are approximate and illustrate the hotel preview.'
            : 'Explore the area around your hotel.'}
        </DialogDescription>
        {places.length > 1 ? (
          <label className={styles.mapSelect}>
            Choose a hotel on this page
            <select value={place.id} onChange={(event) => setSelectedId(event.target.value)}>
              {places.map((hotel) => (
                <option key={hotel.id} value={hotel.id}>
                  {hotel.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <h3 className={styles.placeName}>{place.name}</h3>
        )}
        <HotelLocationMap name={place.name} latitude={place.latitude} longitude={place.longitude} />
      </DialogContent>
    </Dialog>
  );
}

export function HotelLocationMap({
  name,
  latitude: lat,
  longitude: lon,
}: {
  name: string;
  latitude: number;
  longitude: number;
}) {
  const bbox = [
    Math.max(-180, lon - 0.013),
    Math.max(-90, lat - 0.007),
    Math.min(180, lon + 0.013),
    Math.min(90, lat + 0.007),
  ].join(',');
  const mapQuery = new URLSearchParams({ bbox, layer: 'mapnik', marker: [lat, lon].join(',') });
  const marker = new URLSearchParams({ mlat: String(lat), mlon: String(lon) });
  return (
    <>
      <iframe
        className={styles.map}
        title={`Map showing ${name}`}
        src={`https://www.openstreetmap.org/export/embed.html?${mapQuery}`}
        referrerPolicy="strict-origin-when-cross-origin"
        loading="lazy"
      />
      <a
        className={styles.link}
        href={`https://www.openstreetmap.org/?${marker}#map=16/${lat}/${lon}`}
        target="_blank"
        rel="noreferrer"
      >
        Open in OpenStreetMap
      </a>
    </>
  );
}
