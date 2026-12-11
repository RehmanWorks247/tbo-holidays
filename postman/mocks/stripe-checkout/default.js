// Synthetic subset of https://docs.stripe.com/api/checkout/sessions/create and
// https://docs.stripe.com/api/refunds/create. No live credentials or real charges.
const http = require('node:http');
http
  .createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    const reply = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    const body = new URLSearchParams(typeof req.body === 'string' ? req.body : '');
    // The intercepting runner may parse x-www-form-urlencoded bodies into objects.
    const field = (name) => body.get(name) ?? req.body?.[name];
    let sessions = (await pm.state.get('stripe.sessions')) || [];
    let refunds = (await pm.state.get('stripe.refunds')) || [];
    // A fixture control for exercising lost responses and delayed/expired sessions locally.
    const transition = /^\/__test\/sessions\/(cs_test_[\w-]+)\/(open|expired|paid)$/.exec(path);
    if (req.method === 'POST' && transition) {
      const session = sessions.find((item) => item.id === transition[1]);
      if (!session) return reply(404, {});
      session.status = transition[2] === 'paid' ? 'complete' : transition[2];
      session.payment_status = transition[2] === 'paid' ? 'paid' : 'unpaid';
      await pm.state.set('stripe.sessions', sessions);
      return reply(200, { status: session.status });
    }
    if (req.method === 'GET' && path === '/v1/account')
      return reply(200, {
        object: 'account',
        id: 'acct_syntheticAgency',
        charges_enabled: true,
        payouts_enabled: true,
      });
    if (req.method === 'POST' && path === '/v1/checkout/sessions') {
      if (field('mode') !== 'payment' || !field('metadata[paymentId]'))
        return reply(400, { error: { type: 'invalid_request_error' } });
      const expiresAt = Number(field('expires_at'));
      const lifetime = expiresAt - Math.floor(Date.now() / 1000);
      if (!Number.isInteger(expiresAt) || lifetime < 1800 || lifetime > 86400)
        return reply(400, { error: { type: 'invalid_request_error', param: 'expires_at' } });
      const key = field('metadata[paymentId]');
      let session = sessions.find((item) => item.metadata.paymentId === key);
      if (!session) {
        const startsOpen = req.headers['x-test-checkout-state'] === 'open';
        session = {
          id: `cs_test_${key}`,
          object: 'checkout.session',
          mode: 'payment',
          client_reference_id: key,
          metadata: {
            paymentId: key,
            bookingId: field('metadata[bookingId]'),
            merchantAccountId: field('metadata[merchantAccountId]'),
          },
          success_url: field('success_url'),
          cancel_url: field('cancel_url'),
          amount_total: Number(field('line_items[0][price_data][unit_amount]')),
          currency: field('line_items[0][price_data][currency]'),
          payment_status: startsOpen ? 'unpaid' : 'paid',
          status: startsOpen ? 'open' : 'complete',
          payment_intent: `pi_${key}`,
          url: `https://checkout.stripe.com/c/pay/cs_test_${key}`,
          expires_at: expiresAt,
          livemode: false,
        };
        sessions.push(session);
        await pm.state.set('stripe.sessions', sessions);
      }
      return reply(200, session);
    }
    if (req.method === 'GET' && path === '/v1/checkout/sessions')
      return reply(200, { object: 'list', data: sessions, has_more: false });
    if (req.method === 'GET' && path.startsWith('/v1/checkout/sessions/')) {
      const found = sessions.find((item) => item.id === path.split('/').pop());
      return reply(found ? 200 : 404, found || { error: { type: 'invalid_request_error' } });
    }
    if (req.method === 'POST' && path === '/v1/refunds') {
      const key = field('metadata[refundKey]');
      let refund = refunds.find((item) => item.metadata.refundKey === key);
      const session = sessions.find((item) => item.payment_intent === field('payment_intent'));
      if (!session || !key) return reply(400, { error: { type: 'invalid_request_error' } });
      if (!refund) {
        refund = {
          id: `re_${refunds.length + 1}`,
          amount: Number(field('amount')),
          currency: session.currency,
          payment_intent: session.payment_intent,
          metadata: { refundKey: key },
          status: 'succeeded',
        };
        refunds.push(refund);
        await pm.state.set('stripe.refunds', refunds);
      }
      return reply(200, refund);
    }
    if (req.method === 'GET' && path === '/v1/refunds')
      return reply(200, { object: 'list', data: refunds, has_more: false });
    if (req.method === 'GET' && path.startsWith('/v1/refunds/')) {
      const found = refunds.find((item) => item.id === path.split('/').pop());
      return reply(found ? 200 : 404, found || { error: { type: 'invalid_request_error' } });
    }
    reply(501, { error: { type: 'simulation_endpoint_not_implemented' } });
  })
  .listen(process.env.PORT || 4500);
