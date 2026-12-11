// The production app never imports this official Clerk development test flow.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

const loopback = new Set(['localhost', '127.0.0.1', '[::1]']);

export function localOrigin(value) {
  const url = new URL(value);
  assert(
    ['http:', 'https:'].includes(url.protocol) &&
      loopback.has(url.hostname) &&
      !url.username &&
      !url.password &&
      url.pathname === '/' &&
      !url.search &&
      !url.hash,
    'The acceptance web and API origins must be local HTTP(S) origins.',
  );
  return url.origin;
}

export async function createDevelopmentIdentity(context) {
  const key = process.env.CLERK_SECRET_KEY;
  const publicKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
  assert(
    key?.startsWith('sk_test_') && publicKey?.startsWith('pk_test_'),
    'A matched pair of Clerk development credentials is required.',
  );
  const frontend = Buffer.from(publicKey.slice('pk_test_'.length), 'base64')
    .toString('utf8')
    .replace(/\$$/, '');
  assert(
    /^[a-z0-9-]+\.clerk\.accounts\.dev$/.test(frontend),
    'A Clerk development frontend is required.',
  );
  const email = `umrah-e2e-${randomBytes(16).toString('hex')}+clerk_test@example.com`;
  const password = randomBytes(22).toString('base64url') + 'Q7!';

  async function backend(path, method = 'GET') {
    const response = await fetch(new URL('/v1/' + path, 'https://api.clerk.com'), {
      method,
      headers: { Authorization: 'Bearer ' + key },
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    });
    assert(response.ok, `Development identity service returned HTTP ${response.status}.`);
    return response.status === 204 ? undefined : response.json();
  }

  async function findClerkId() {
    const users = await backend('users?email_address=' + encodeURIComponent(email));
    assert(Array.isArray(users), 'Expected the development user list.');
    const matches = users.filter((user) =>
      user.email_addresses?.some((address) => address.email_address === email),
    );
    assert(matches.length <= 1, 'Multiple matches for a unique test identity.');
    return matches[0]?.id ?? null;
  }
  assert.equal(await findClerkId(), null, 'The synthetic email must be new.');

  const testingToken = await backend('testing_tokens', 'POST');
  assert(
    typeof testingToken.token === 'string' && testingToken.token,
    'Clerk testing token unavailable.',
  );
  if (testingToken.frontend_api_url) {
    assert.equal(
      new URL(testingToken.frontend_api_url).hostname,
      frontend,
      'Clerk development key pair mismatch.',
    );
  }
  await context.route('https://' + frontend + '/v1/**', async (route) => {
    const url = new URL(route.request().url());
    url.searchParams.set('__clerk_testing_token', testingToken.token);
    await route.continue({ url: url.href });
  });

  return {
    email,
    findClerkId,
    async registerFromSignIn(page, expectedPath) {
      const start = new URL(page.url());
      const origin = localOrigin(start.origin);
      assert.equal(
        start.pathname,
        '/sign-in',
        'Begin at the signed-out return from a protected page.',
      );
      const target = new URL(start.searchParams.get('redirect_url') ?? '', origin);
      assert.equal(target.origin, origin);
      assert.equal(target.pathname, expectedPath, 'Sign-in must preserve the requested page.');
      const signUp = page.locator('a[href^="/sign-up"]');
      await signUp.click();
      await page.waitForURL((url) => url.origin === origin && url.pathname === '/sign-up', {
        waitUntil: 'commit',
      });
      await page.getByRole('textbox', { name: /email/i }).fill(email);
      const submit = page.locator('main form button[type=submit]');
      await submit.click();

      // The development instance can require profile fields and a password before the email OTP.
      await page
        .locator(
          'input[name="code"], input[name="password"], input[name="first_name"], input[name="last_name"], input[name="username"]',
        )
        .first()
        .waitFor();
      if (!(await page.locator('input[name="code"]').isVisible())) {
        for (const [name, value] of Object.entries({
          first_name: 'Example',
          last_name: 'Traveller',
          username: 'traveller' + randomBytes(6).toString('hex'),
          password,
        })) {
          const field = page.locator(`input[name="${name}"]`);
          if (await field.isVisible()) await field.fill(value);
        }
        await submit.click();
      }
      await page.locator('input[name="code"]').fill('424242');
      await submit.click();
      await page.waitForURL((url) => url.origin === origin && url.pathname === expectedPath, {
        waitUntil: 'commit',
      });
      // Clerk can briefly decorate the URL during session activation.
      const returned = new URL(page.url());
      for (const [name, value] of target.searchParams)
        assert.equal(
          returned.searchParams.get(name),
          value,
          'Registration must preserve the protected journey.',
        );
    },
    async remove() {
      const id = await findClerkId();
      if (id) await backend('users/' + encodeURIComponent(id), 'DELETE');
    },
  };
}
