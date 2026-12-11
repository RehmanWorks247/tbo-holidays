import { holidayTypes } from '@/features/holidays/holiday-types';
import { absoluteSiteUrl, readSeoIndex, xmlEscape } from '@/services/api/hotels.server';

export async function GET(_request: Request, { params }: { params: Promise<{ page: string }> }) {
  const { page } = await params;
  const match = /^(\d+)\.xml$/.exec(page);
  if (!match || Number(match[1]) < 1 || Number(match[1]) > 100000)
    return new Response('Not found', { status: 404 });
  try {
    const index = Number(match[1]);
    const catalog = await readSeoIndex(index);
    if (!catalog) return new Response('Sitemap temporarily unavailable', { status: 503 });
    if (index > Math.max(1, Math.ceil(catalog.total / 5000)))
      return new Response('Not found', { status: 404 });
    const home =
      index === 1
        ? [
            '/',
            '/hotels',
            '/holidays',
            '/destinations',
            '/help',
            '/holiday-types',
            ...holidayTypes.map(({ slug }) => '/holiday-types/' + slug),
          ]
            .map((path) => `<url><loc>${xmlEscape(absoluteSiteUrl(path))}</loc></url>`)
            .join('')
        : '';
    return new Response(
      `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${home}${catalog.items.map((hotel) => `<url><loc>${xmlEscape(absoluteSiteUrl(`/hotels/${encodeURIComponent(hotel.id)}`))}</loc><lastmod>${xmlEscape(hotel.updatedAt)}</lastmod></url>`).join('')}</urlset>`,
      { headers: { 'Content-Type': 'application/xml', 'Cache-Control': 'public, max-age=3600' } },
    );
  } catch {
    return new Response('Sitemap temporarily unavailable', {
      status: 503,
      headers: { 'Retry-After': '3600' },
    });
  }
}
