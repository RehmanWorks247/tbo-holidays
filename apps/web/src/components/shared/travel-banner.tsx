import Image from 'next/image';

import styles from './travel-banner.module.css';

export function TravelBanner({
  title,
  description,
  photo,
  alt = '',
}: {
  title: string;
  description: string;
  photo?: string;
  alt?: string;
}) {
  return (
    <header className={styles.banner} dir="ltr" lang="en">
      {photo && (
        <Image
          src={`/images/${photo}`}
          alt={alt}
          fill
          sizes="(max-width: 1440px) 100vw, 1440px"
          preload
        />
      )}
      <h1>{title}</h1>
      <p>{description}</p>
    </header>
  );
}
