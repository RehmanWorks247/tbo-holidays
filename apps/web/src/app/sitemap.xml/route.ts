import { absoluteSiteUrl, readSeoIndex, xmlEscape } from '@/services/api/hotels.server';

// The runtime API address can differ from the public address supplied at image build time.
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const catalog = await readSeoIndex();
    if (!catalog) return new Response('Sitemap temporarily unavailable', { status: 503 });
    const pages = Math.max(1, Math.ceil(catalog.total / 5000));
    const entries = Array.from(
      { length: pages },
      (_, i) =>
        `<sitemap><loc>${xmlEscape(absoluteSiteUrl(`/hotel-sitemaps/${i + 1}.xml`))}</loc></sitemap>`,
    ).join('');
    return new Response(
      `<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries}</sitemapindex>`,
      { headers: { 'Content-Type': 'application/xml', 'Cache-Control': 'public, max-age=3600' } },
    );
  } catch {
    return new Response('Sitemap temporarily unavailable', {
      status: 503,
      headers: { 'Retry-After': '3600' },
    });
  }
}
