// Expose only PayPal's callback to a Cloudflare Quick Tunnel for local development.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';

const path = '/api/v1/payments/webhooks/paypal';
const testPort = process.env.CHECKOUT_TUNNEL_TEST_PORT;
const proof = process.env.CHECKOUT_TUNNEL_TEST_PROOF;
if (testPort && (!/^\d{1,5}$/.test(testPort) || !proof || proof.length < 32))
  throw new Error('Isolated acceptance forwarding requires a port and per-run proof.');
const originApi = 'http://127.0.0.1:' + (testPort || '4000');
const headersToForward = [
  'content-type',
  'paypal-auth-algo',
  'paypal-cert-url',
  'paypal-transmission-id',
  'paypal-transmission-sig',
  'paypal-transmission-time',
];
const server = createServer({ requestTimeout: 20000 }, async (req, res) => {
  const end = (status) => res.writeHead(status).end();
  if (req.url !== path) return end(404);
  if (testPort && req.headers['x-checkout-test-proof'] !== proof) return end(404);
  if (req.method !== 'POST') return end(405);
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') return end(415);
  try {
    const chunks = [];
    let bytes = 0;
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > 100 * 1024) return end(413);
      chunks.push(chunk);
    }
    const headers = {};
    for (const name of headersToForward) {
      const value = req.headers[name];
      if (typeof value === 'string') headers[name] = value;
    }
    const upstream = await fetch(originApi + path, {
      method: 'POST',
      headers,
      body: Buffer.concat(chunks),
      redirect: 'error',
      signal: AbortSignal.timeout(40000),
    });
    await upstream.body?.cancel();
    // PayPal only needs the HTTP status. Keep internal response details local.
    return end(upstream.status);
  } catch {
    return end(502);
  }
});
server.listen(0, '127.0.0.1', () => {
  const origin = 'http://127.0.0.1:' + server.address().port;
  const tunnel = spawn(
    'cloudflared',
    ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', origin],
    {
      stdio: 'inherit',
    },
  );
  const stop = () => tunnel.kill('SIGTERM');
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  tunnel.once('error', () => {
    console.error('Unable to launch cloudflared. Install it and run the command again.');
    process.exitCode = 1;
  });
  tunnel.once('close', (code) => {
    process.exitCode = code ?? 1;
    server.close();
  });
});
