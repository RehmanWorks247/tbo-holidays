import type { MetadataRoute } from 'next';

import { absoluteSiteUrl } from '@/services/api/hotels.server';

export default function robots(): MetadataRoute.Robots {
  if (process.env.VERCEL_ENV === 'preview') return { rules: { userAgent: '*', disallow: '/' } };
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: [
        '/account',
        '/favorites',
        '/flights/review',
        '/holidays/review',
        '/bookings',
        '/booking/',
        '/checkout',
        '/admin',
        '/preview/',
        '/sign-in',
        '/sign-up',
      ],
    },
    sitemap: absoluteSiteUrl('/sitemap.xml'),
  };
}
