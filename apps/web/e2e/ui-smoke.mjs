import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// HTTP-only acceptance: no browser, account, supplier inventory, or mutation requests.
// Hydration, keyboard/pointer interactions and visual themes require browser acceptance.
const repository = fileURLToPath(new URL('../../../', import.meta.url));
const output = resolve(
  repository,
  process.env.E2E_OUTPUT_DIR ?? `test-results/ui-http-smoke-${Date.now()}`,
);
const web = new URL(process.env.E2E_WEB_URL ?? 'http://localhost:3000');
const authMode = process.env.E2E_AUTH_MODE ?? 'configured';
const timeout = Number(process.env.E2E_TIMEOUT_MS ?? 30_000);
const report = {
  version: 1,
  mode: 'http-only-ui-smoke',
  startedAt: new Date().toISOString(),
  webOrigin: web.origin,
  authMode,
  checks: [],
  success: false,
};
const pages = new Map();
const privatePaths = [
  '/account',
  '/account/flights',
  '/flights/review?offerId=11111111-1111-4111-8111-111111111111',
  '/holidays/review',
  '/account/enquiries?plan=sample',
  '/account/packages',
  '/account/packages/11111111-1111-4111-8111-111111111111',
  '/account/saved-holidays',
  '/account/saved-holidays/11111111-1111-4111-8111-111111111111',
  '/favorites',
  '/bookings',
  '/booking/11111111-1111-4111-8111-111111111111',
  '/checkout?rateId=11111111-1111-4111-8111-111111111111',
  '/checkout?bookingId=11111111-1111-4111-8111-111111111111',
  '/admin',
  '/admin/bookings',
  '/admin/packages',
];

function decode(value) {
  return value.replace(/&(?:amp|quot|apos|lt|gt|#\d+|#x[\da-f]+);/gi, (entity) => {
    const named = { '&amp;': '&', '&quot;': '"', '&apos;': "'", '&lt;': '<', '&gt;': '>' };
    if (entity in named) return named[entity];
    const code = entity.startsWith('&#x')
      ? Number.parseInt(entity.slice(3, -1), 16)
      : Number.parseInt(entity.slice(2, -1), 10);
    return code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd';
  });
}

function attributes(source) {
  const result = {};
  for (const match of source.matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g))
    result[match[1].toLowerCase()] = decode(match[2] ?? match[3] ?? match[4] ?? '');
  return result;
}

function tags(html, name) {
  return [...html.matchAll(new RegExp(`<${name}\\b([^>]*)>`, 'gi'))].map((match) =>
    attributes(match[1]),
  );
}

async function get(path) {
  const url = new URL(path, web);
  assert.equal(url.origin, web.origin, 'Smoke requests must stay on the configured web origin.');
  url.hash = '';
  if (pages.has(url.href)) return pages.get(url.href);
  const response = await fetch(url, {
    redirect: 'manual',
    headers: { 'Accept-Language': 'en-GB,en;q=0.9' },
    signal: AbortSignal.timeout(timeout),
  });
  // Bound reads so an unexpected response cannot exhaust the smoke runner.
  let size = 0;
  const chunks = [];
  const reader = response.body?.getReader();
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 5_000_000) {
        await reader.cancel();
        throw new Error('HTTP response exceeded the smoke runner limit.');
      }
      chunks.push(value);
    }
  }
  const html = Buffer.concat(chunks).toString('utf8');
  const markup = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
  const page = { url, status: response.status, headers: response.headers, html, markup };
  pages.set(url.href, page);
  return page;
}

async function check(name, run) {
  const start = Date.now();
  try {
    const metrics = await run();
    report.checks.push({ name, status: 'passed', durationMs: Date.now() - start, metrics });
    console.log(`PASS ${name}`);
  } catch (error) {
    // Never save response bodies, cookies, headers, tokens or stack traces.
    const message =
      error instanceof assert.AssertionError && typeof error.message === 'string'
        ? error.message.split('\n')[0]
        : 'HTTP request or response processing failed; check that the configured web server is running.';
    report.checks.push({ name, status: 'failed', durationMs: Date.now() - start, message });
    console.error(`FAIL ${name}: ${message}`);
  }
}

function hasNoindex(page) {
  return tags(page.markup, 'meta').some(
    (meta) => meta.name === 'robots' && /\bnoindex\b/.test(meta.content),
  );
}

function noEmbeddedAuth(page) {
  assert.ok(
    !tags(page.markup, 'div').some((element) => element.id === 'clerk-captcha'),
    'The customer authentication flow belongs on its dedicated routes.',
  );
  assert.ok(
    !tags(page.markup, 'input').some(
      (input) => input.type === 'password' || /^(?:current|new)-password$/.test(input.autocomplete),
    ),
    'A public content page must not embed an authentication form.',
  );
  assert.ok(
    !tags(page.markup, '[a-z][a-z0-9-]*').some((tag) =>
      /\bcl-sign(?:In|Up)-root\b/.test(tag.class ?? ''),
    ),
    'A public content page must not mount a Clerk authentication widget.',
  );
}

function documentChecks(page) {
  assert.equal(page.status, 200, 'A public page must return HTTP 200.');
  assert.ok(page.headers.get('content-type')?.includes('text/html'), 'Expected HTML content.');
  assert.match(page.markup, /<title>[^<]+<\/title>/, 'Page metadata must include a title.');
  assert.ok(
    tags(page.markup, 'main').some((main) => main.id === 'main-content'),
    'Page must expose its main-content landmark.',
  );
  assert.ok(
    tags(page.markup, 'html').some((html) => html.lang && ['ltr', 'rtl'].includes(html.dir)),
    'Page must declare its language and text direction.',
  );
}

function securityChecks(page) {
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff', 'Missing nosniff header.');
  assert.equal(page.headers.get('x-frame-options'), 'DENY', 'Missing frame protection.');
  const csp = page.headers.get('content-security-policy') ?? '';
  const nonce = csp.match(/'nonce-([^']+)'/)?.[1];
  assert.ok(nonce && csp.includes("'strict-dynamic'"), 'Expected a nonce-based script CSP.');
  const executableScripts = tags(page.html, 'script').filter(
    (script) => !script.type || /^(?:module|(?:text|application)\/javascript)$/.test(script.type),
  );
  assert.ok(executableScripts.length > 0, 'Expected the application hydration scripts.');
  assert.ok(
    executableScripts.every((script) => script.nonce === nonce),
    'Every initial executable script, including theme and Clerk scripts, must carry the CSP nonce.',
  );
}

function privateRedirect(page) {
  assert.ok(
    [302, 303, 307, 308].includes(page.status),
    'Private route must redirect before rendering.',
  );
  const destination = new URL(page.headers.get('location') ?? '', page.url);
  assert.equal(destination.origin, web.origin, 'Sign-in redirect must stay on this site.');
  assert.equal(destination.pathname, '/sign-in', 'Private route must redirect to sign-in.');
  const returnUrl = new URL(destination.searchParams.get('redirect_url') ?? '', web);
  assert.equal(
    returnUrl.href,
    page.url.href,
    'Sign-in must preserve the entire requested private URL.',
  );
  assert.ok(
    !/<(?:form|main)\b/i.test(page.markup),
    'Redirect must not render private page content.',
  );
}

function notFoundChecks(page) {
  // Next can stream its shell before notFound(); that response stays 200 but must
  // contain the explicit 404 boundary and noindex, never a blank successful page.
  assert.ok(
    page.status === 404 ||
      (page.status === 200 &&
        hasNoindex(page) &&
        page.html.includes('NEXT_HTTP_ERROR_FALLBACK;404')),
    'Unknown content must return 404 or an explicit streamed, non-indexable 404 boundary.',
  );
  assert.ok(hasNoindex(page), 'Unknown content must not be indexable.');
  assert.ok(
    !page.html.includes('CatalogUnavailableError'),
    'Invalid routes must not throw a catalogue exception.',
  );
}

try {
  assert.ok(
    ['http:', 'https:'].includes(web.protocol) &&
      !web.username &&
      !web.password &&
      web.pathname === '/',
    'E2E_WEB_URL must be an HTTP(S) origin without credentials or a path.',
  );
  assert.ok(
    ['configured', 'disabled'].includes(authMode),
    'E2E_AUTH_MODE must be configured or disabled.',
  );
  assert.ok(
    Number.isInteger(timeout) && timeout >= 1000 && timeout <= 120_000,
    'Invalid E2E_TIMEOUT_MS.',
  );
  await mkdir(output, { recursive: true });

  for (const path of ['/', '/hotels', '/preview/hotels']) {
    await check(`public ${path}`, async () => {
      const page = await get(path);
      documentChecks(page);
      noEmbeddedAuth(page);
      assert.ok(
        tags(page.markup, 'nav').some((nav) => nav.id === 'site-navigation'),
        'Public route must include the shared navigation.',
      );
      assert.equal(
        tags(page.markup, 'footer').length,
        1,
        'Public route must include one shared footer.',
      );
      assert.ok(
        tags(page.markup, 'form').some((form) => form['aria-label']),
        'Search form must have an accessible name.',
      );
      if (path.startsWith('/preview/')) {
        assert.ok(hasNoindex(page), 'Preview routes must be non-indexable.');
        assert.match(
          page.markup,
          /No bookings or\s*(?:<[^>]*>\s*)*payments\./,
          'Preview must disclose that it cannot book or take payments.',
        );
      }
      return { status: page.status, forms: tags(page.markup, 'form').length };
    });
    await check(`CSP and headers ${path}`, async () => securityChecks(await get(path)));
  }

  for (const path of [
    '/holidays',
    '/help',
    '/destinations',
    '/holiday-types',
    '/holiday-types/five-star-hotels',
  ]) {
    await check(`public travel content ${path}`, async () => {
      const page = await get(path);
      documentChecks(page);
      noEmbeddedAuth(page);
      securityChecks(page);
      const canonical = tags(page.markup, 'link').find((item) => item.rel === 'canonical');
      assert.ok(canonical?.href, 'Public travel content must have a canonical URL.');
      assert.equal(new URL(canonical.href).pathname, path, 'Incorrect public travel canonical.');
      assert.equal(hasNoindex(page), false, 'Public travel content should be indexable.');
      return { status: page.status };
    });
  }
  await check('sharing and invalid itinerary metadata', async () => {
    const page = await get('/holidays?plan=incomplete');
    documentChecks(page);
    assert.ok(hasNoindex(page), 'Personal itinerary URLs should stay out of search indexes.');
    assert.match(
      page.markup,
      /This itinerary link is incomplete/,
      'The planner must recover from an invalid shared itinerary.',
    );
    return { status: page.status };
  });

  for (const path of ['/sign-in', '/sign-up', '/sign-in/sso-callback']) {
    await check(`dedicated authentication ${path}`, async () => {
      const page = await get(path);
      documentChecks(page);
      const visibleText = page.markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
      assert.doesNotMatch(
        visibleText,
        /(?:powered|secured) by\s+Clerk|Clerk logo|Development mode/i,
        'Customer authentication should use the app-owned interface.',
      );
      assert.ok(
        !tags(page.markup, 'a').some((link) =>
          /^https:\/\/(?:go\.)?clerk\.com\/components\b/i.test(link.href ?? ''),
        ),
        'Provider widget attribution cannot be part of the customer layout.',
      );
      assert.ok(hasNoindex(page), 'Authentication pages must be non-indexable.');
      assert.ok(
        !tags(page.markup, 'nav').some((nav) => nav.id === 'site-navigation'),
        'Authentication must have its own layout without the general navigation.',
      );
      assert.ok(
        [...page.markup.matchAll(/<footer\b[^>]*>([\s\S]*?)<\/footer>/gi)].every(
          (footer) => tags(footer[1], 'nav').length === 0,
        ),
        'Authentication must not embed the general footer navigation.',
      );
      assert.ok(
        tags(page.markup, 'a').some((link) => link.href === '/'),
        'Authentication must offer a link back to the public site.',
      );
      return { status: page.status };
    });
    await check(`CSP and headers ${path}`, async () => securityChecks(await get(path)));
  }

  await check('catalogue canonical and filter metadata', async () => {
    for (const [path, canonical, noindex] of [
      ['/hotels', '/hotels', false],
      ['/hotels?page=2', '/hotels?page=2', false],
      ['/hotels?destination=Smoke%20unknown%20destination', '/hotels', true],
    ]) {
      const page = await get(path);
      documentChecks(page);
      const link = tags(page.markup, 'link').find((item) => item.rel === 'canonical');
      assert.ok(link?.href, 'Catalogue must declare a canonical URL.');
      const target = new URL(link.href);
      assert.equal(
        target.pathname + target.search,
        canonical,
        'Catalogue canonical URL is incorrect.',
      );
      assert.equal(hasNoindex(page), noindex, 'Filtered catalogue indexing metadata is incorrect.');
    }
    return { variants: 3 };
  });

  for (const path of privatePaths) {
    await check(`anonymous boundary ${path}`, async () => {
      const page = await get(path);
      if (authMode === 'configured') privateRedirect(page);
      else {
        documentChecks(page);
        assert.ok(hasNoindex(page), 'Unconfigured private pages must remain non-indexable.');
        assert.equal(
          tags(page.markup, 'form').length,
          0,
          'Unconfigured auth must not render private forms.',
        );
        assert.match(
          page.markup,
          /Sign-in is not available yet|Sign in is unavailable|Sign-in unavailable|Account access is unavailable/i,
          'Expected the explicit authentication setup state.',
        );
      }
      return { status: page.status };
    });
  }

  await check('labelled preview hotel-to-checkout links', async () => {
    const results = await get('/preview/hotels');
    const detailLink = tags(results.markup, 'a').find((link) =>
      link.href?.startsWith('/preview/hotels/'),
    );
    assert.ok(detailLink, 'Preview results must link to a sample hotel.');
    const details = await get(detailLink.href);
    documentChecks(details);
    noEmbeddedAuth(details);
    assert.ok(hasNoindex(details), 'Preview details must be non-indexable.');
    const checkoutLink = tags(details.markup, 'a').find((link) =>
      link.href?.startsWith('/preview/checkout?'),
    );
    assert.ok(checkoutLink, 'Preview room must link to its sample checkout.');
    const checkout = await get(checkoutLink.href);
    documentChecks(checkout);
    noEmbeddedAuth(checkout);
    assert.ok(hasNoindex(checkout), 'Preview checkout must be non-indexable.');
    assert.match(
      checkout.markup,
      /No bookings or\s*(?:<[^>]*>\s*)*payments\./,
      'Sample checkout must disclose that it cannot take payments.',
    );
    assert.ok(
      !tags(checkout.markup, 'input').some((input) => /^cc-/.test(input.autocomplete ?? '')),
      'Preview must not collect card details.',
    );
    return { pages: 2, paymentRequests: 0 };
  });

  await check('rendered local links and fragment targets', async () => {
    const sources = [...pages.values()].filter((page) => page.status === 200);
    const links = new Map();
    const targets = new Set();
    for (const page of sources) {
      const catalogueLinks = new Map();
      for (const link of tags(page.markup, 'a')) {
        assert.ok(
          link.href && link.href !== '#',
          'Rendered anchors must have a usable destination.',
        );
        const url = new URL(link.href, page.url);
        assert.ok(
          ['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol),
          'Rendered link uses an unsafe protocol.',
        );
        if (url.origin !== web.origin) continue;
        links.set(url.href, url);
        const catalogueType = url.hash
          ? null
          : /^\/hotels\/\d+$/.test(url.pathname)
            ? 'property'
            : url.pathname === '/hotels' && url.searchParams.has('destination')
              ? 'destination'
              : null;
        if (catalogueType) {
          // A worldwide directory can render hundreds of destinations. Exercise both ends
          // of each page's listings without requesting supplier detail for every property.
          if (!catalogueLinks.has(catalogueType)) targets.add(url.href);
          catalogueLinks.set(catalogueType, url.href);
        } else {
          targets.add(url.href);
        }
      }
      for (const href of catalogueLinks.values()) targets.add(href);
    }
    assert.ok(links.size > 0, 'Expected local links on the rendered pages.');
    let anchors = 0;
    for (const href of targets) {
      const url = links.get(href);
      const page = await get(url);
      if (
        /^\/(?:account|favorites|bookings|booking|checkout|admin|flights\/review|holidays\/review)(?:\/|$)/.test(
          url.pathname,
        ) &&
        authMode === 'configured'
      )
        privateRedirect(page);
      else assert.equal(page.status, 200, 'A rendered local link must reach an existing page.');
      if (url.hash) {
        const target = decodeURIComponent(url.hash.slice(1));
        assert.ok(
          tags(page.markup, '[a-z][a-z0-9-]*').some(
            (tag) => tag.id === target || tag.name === target,
          ),
          'A rendered fragment link must point to an existing target.',
        );
        anchors += 1;
      }
    }
    return {
      sourcePages: sources.length,
      localLinks: links.size,
      checkedTargets: targets.size,
      fragmentTargets: anchors,
    };
  });

  for (const path of [
    '/smoke-route-does-not-exist',
    '/holiday-types/unknown-smoke-category',
    '/hotels/not-a-hotel-id',
    '/preview/hotels/unknown-smoke-hotel',
    '/preview/checkout?hotel=unknown&room=unknown',
  ]) {
    await check(`safe missing content ${path}`, async () => {
      const page = await get(path);
      notFoundChecks(page);
      return { status: page.status, noindex: true };
    });
  }

  await check('robots and sitemap availability', async () => {
    const robots = await get('/robots.txt');
    assert.equal(robots.status, 200, 'Robots must be available.');
    for (const path of [
      '/account',
      '/favorites',
      '/bookings',
      '/booking/',
      '/checkout',
      '/admin',
      '/preview/',
      '/sign-in',
      '/sign-up',
    ])
      assert.ok(
        robots.html.includes(`Disallow: ${path}`),
        'Robots must exclude private, demo, and authentication paths.',
      );
    const sitemap = await get('/sitemap.xml');
    assert.ok(
      [200, 503].includes(sitemap.status),
      'Sitemap must return XML or an explicit temporary-unavailability status.',
    );
    if (sitemap.status === 200) {
      assert.ok(
        sitemap.headers.get('content-type')?.includes('xml'),
        'Successful sitemap must be XML.',
      );
      assert.match(sitemap.html, /<sitemapindex\b/, 'Expected a sitemap index.');
    } else
      assert.match(
        sitemap.html,
        /^Sitemap temporarily unavailable$/,
        'Unavailable sitemap must return a safe message.',
      );
    return { robotsStatus: robots.status, sitemapStatus: sitemap.status };
  });
  report.success = report.checks.every((item) => item.status === 'passed');
} catch {
  report.checks.push({
    name: 'runner configuration',
    status: 'failed',
    message: 'Check E2E_WEB_URL, E2E_AUTH_MODE, timeout and output-directory configuration.',
  });
} finally {
  report.finishedAt = new Date().toISOString();
  report.requests = pages.size;
  report.summary = {
    passed: report.checks.filter((item) => item.status === 'passed').length,
    failed: report.checks.filter((item) => item.status === 'failed').length,
  };
  await mkdir(output, { recursive: true });
  await writeFile(resolve(output, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(`HTTP-only smoke: ${report.summary.passed} passed, ${report.summary.failed} failed.`);
  console.log(`Report: ${resolve(output, 'report.json')}`);
  if (!report.success) process.exitCode = 1;
}
