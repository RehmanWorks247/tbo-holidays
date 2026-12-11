// Synthetic subset of https://resend.com/docs/api-reference/emails/send-email.
// No real messages are delivered. Idempotency models the documented 24h behavior.
const http = require('node:http');
const { randomUUID } = require('node:crypto');
http
  .createServer(async (req, res) => {
    const reply = (status, value) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(value));
    };
    if (req.method !== 'POST' || req.url !== '/emails')
      return reply(501, { name: 'not_implemented' });
    const key = req.headers['idempotency-key'];
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    if (!key || !body?.from || !body?.to?.length || !body?.html || !body?.subject)
      return reply(422, { name: 'validation_error' });
    const entries = (await pm.state.get('resend.messages')) || {};
    if (entries[key] && entries[key].payload !== JSON.stringify(body))
      return reply(409, { name: 'invalid_idempotent_request' });
    entries[key] ||= { id: randomUUID(), payload: JSON.stringify(body) };
    await pm.state.set('resend.messages', entries);
    return reply(200, { id: entries[key].id });
  })
  .listen(process.env.PORT || 4501);
