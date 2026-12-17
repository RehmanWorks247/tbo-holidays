'use client';

import { ImageOff } from 'lucide-react';
import type { ImageProps } from 'next/image';
import { useState } from 'react';

import { HotelImage } from '@/features/hotel-search/components/hotel-image';

export function HotelPhoto(props: Omit<ImageProps, 'src'> & { src: string }) {
  const [failed, setFailed] = useState<string>();
  if (failed === props.src) {
    return (
      <span
        className={
          'flex min-h-24 h-full w-full flex-col items-center justify-center gap-2 bg-muted text-sm text-muted-foreground ' +
          (props.className ?? '')
        }
      >
        <ImageOff size={24} aria-hidden="true" />
        Photo unavailable
      </span>
    );
  }
  return <HotelImage {...props} alt={props.alt} onError={() => setFailed(props.src)} />;
}
