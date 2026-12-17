'use client';

import Image, { type ImageProps } from 'next/image';
import { useState } from 'react';

type Props = Omit<ImageProps, 'src'> & { src: string };

// Only the image endpoint allowlisted in next.config can use the shared
// optimiser. Some browsers receive HTML from the CDN on direct image loads.
export function HotelImage({ src, alt, unoptimized, onError, ...props }: Props) {
  const [direct, setDirect] = useState<string>();
  const optimise = /^https:\/\/www\.tboholidays\.com\/{1,2}imageresource\.aspx\?img=/.test(src);
  const fallback = direct === src;
  return (
    <Image
      {...props}
      alt={alt}
      src={src}
      unoptimized={optimise ? fallback : unoptimized}
      onError={(event) => {
        if (optimise && !fallback) setDirect(src);
        else onError?.(event);
      }}
    />
  );
}
