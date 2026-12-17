import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const subjects = {
  'payment-receipt': 'Your hotel payment receipt',
  confirmation: 'Your hotel booking is confirmed',
  cancellation: 'Your hotel booking is cancelled',
  refund: 'Your hotel refund has completed',
  'flight-receipt': 'Your flight payment receipt',
  'flight-ticket': 'Your flight is ticketed',
  'package-offer': 'Your package quote is ready',
  'package-request': 'We received your package booking request',
  'package-outcome': 'Your package booking is confirmed',
  'package-document': 'Your package travel document is ready',
  'package-payment': 'Your package holiday payment receipt',
  'package-refund': 'Your package holiday refund has completed',
};
const escape = (value) =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const curlPart = (body, type) =>
  '="' +
  body.replaceAll('\\', '\\\\').replaceAll('"', '\\"') +
  '";type=' +
  type +
  ';charset=utf-8;encoder=base64';

export function checkoutInbox({ smtp, http, directory }) {
  assert.match(smtp, /^127\.0\.0\.1:\d+$/);
  assert.match(http, /^http:\/\/127\.0\.0\.1:\d+$/);
  const sent = new Map();

  async function mailpit(path) {
    const response = await fetch(http + '/api/v1/' + path, { signal: AbortSignal.timeout(5000) });
    assert.ok(response.ok, 'Mailpit inbox read failed');
    return response;
  }
  async function messages() {
    return (await (await mailpit('messages?limit=100')).json()).messages;
  }

  return {
    // Model the simulated provider handing its accepted message to the recipient's SMTP server.
    async relay(id, { from, to, subject, text, html }) {
      assert.match(id, /^[a-f\d-]{36}$/);
      assert.equal(from, 'travel@example.test');
      assert.equal(to.length, 1);
      assert.match(to[0], /^[a-z\d+._-]+@example\.(test|com)$/i);
      assert.ok(!/[\r\n]/.test(subject));
      if (!sent.has(id)) {
        sent.set(
          id,
          run('curl', [
            '--disable',
            '--silent',
            '--show-error',
            '--noproxy',
            '*',
            '--max-time',
            '8',
            '--url',
            'smtp://' + smtp,
            '--mail-from',
            from,
            '--mail-rcpt',
            to[0],
            '--header',
            'From: ' + from,
            '--header',
            'To: ' + to[0],
            '--header',
            'Subject: ' + subject,
            '--header',
            'Message-ID: <' + id + '@example.test>',
            '--form',
            '=(;type=multipart/alternative',
            '--form',
            curlPart(text, 'text/plain'),
            '--form',
            curlPart(html, 'text/html'),
            '--form',
            '=)',
          ]),
        );
      }
      await sent.get(id);
    },

    async read({ providerId, kind, recipient, url, contains, excludes }) {
      const summaries = (await messages()).filter(
        (message) => message.MessageID === providerId + '@example.test',
      );
      assert.equal(summaries.length, 1, 'Expected one SMTP delivery for the accepted message');
      const message = await (await mailpit('message/' + summaries[0].ID)).json();
      assert.equal(message.Subject, 'Staging · ' + subjects[kind]);
      assert.equal(message.From.Address, 'travel@example.test');
      assert.deepEqual(
        message.To.map((address) => address.Address),
        [recipient],
      );
      assert.equal(message.Cc?.length ?? 0, 0);
      assert.equal(message.Bcc?.length ?? 0, 0);
      const links = [...message.HTML.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
      assert.deepEqual(links, [url]);
      for (const phrase of [url, ...contains]) assert.ok(message.Text.includes(phrase));
      for (const phrase of excludes)
        assert.ok(
          ![message.Subject, message.Text, message.HTML].some((part) => part.includes(phrase)),
        );
      return { url: links[0], preview: http + '/view/' + message.ID + '.html' };
    },

    async archive() {
      const received = await messages();
      if (!received.length) return;
      const items = [];
      for (const summary of received.reverse()) {
        const path = 'message/' + summary.ID;
        const mail = await (await mailpit(path)).json();
        const file = String(items.length + 1).padStart(2, '0') + '.eml';
        await writeFile(
          join(directory, file),
          Buffer.from(await (await mailpit(path + '/raw')).arrayBuffer()),
        );
        items.push(
          '<details><summary>' +
            escape(mail.Subject) +
            '</summary><p>To ' +
            escape(mail.To.map((to) => to.Address).join(', ')) +
            '</p><pre>' +
            escape(mail.Text) +
            '</pre><p><a href="' +
            file +
            '">Open original email</a></p></details>',
        );
      }
      const index =
        '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
        '<title>Test booking inbox</title><style>body{max-width:52rem;margin:3rem auto;padding:0 1rem;font:1rem/1.6 system-ui}summary{cursor:pointer;font-weight:600}details{padding:1rem 0;border-top:1px solid #ccc}pre{font:inherit;white-space:pre-wrap;overflow-wrap:anywhere}</style>' +
        '<h1>Test booking inbox</h1><p>' +
        received.length +
        ' messages received by local SMTP during this checkout run.</p>' +
        items.join('') +
        '</html>';
      await writeFile(join(directory, 'index.html'), index);
      console.log('Local booking inbox: ' + join(directory, 'index.html'));
    },
  };
}
