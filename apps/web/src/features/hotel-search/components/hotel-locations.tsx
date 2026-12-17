'use client';

import styles from './hotel-shopping.module.css';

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
