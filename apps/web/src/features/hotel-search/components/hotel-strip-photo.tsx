'use client';

import { CameraOff } from 'lucide-react';
import type { ReactNode } from 'react';

import { useHotelPhotos } from '../queries/use-hotel-photos';
import { HotelImage } from './hotel-image';
import styles from './hotel-strip.module.css';

export function HotelStripPhoto({
  id,
  supplied,
  children,
}: {
  id: string;
  supplied: string[];
  children?: ReactNode;
}) {
  const { container, images, reject, loaded } = useHotelPhotos(id, supplied, true);
  const image = images[0];
  return (
    <div ref={container} className={styles.photo}>
      {image ? (
        <HotelImage
          src={image}
          alt=""
          fill
          sizes="(max-width: 640px) 76vw, 320px"
          onError={() => reject(image)}
          onLoad={() => loaded(image)}
        />
      ) : (
        <CameraOff aria-label="No photo available" />
      )}
      {children}
    </div>
  );
}
