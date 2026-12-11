// Local Orders v2 and Payments v2 fixtures. Keep the merchant verification service synthetic.
const http = require('node:http');
const { randomUUID } = require('node:crypto');
http
  .createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    const reply = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (path === '/v1/oauth2/token') return reply(200, { access_token: 'fixture-token' });
    if (req.headers.authorization !== 'Bearer fixture-token' && !path.startsWith('/__test/'))
      return reply(401, {});
    const body = typeof req.body === 'string' && req.body ? JSON.parse(req.body) : req.body;
    if (path === '/v1/notifications/verify-webhook-signature')
      return reply(200, {
        verification_status:
          body.transmission_sig === 'fixture-signature' && body.webhook_id === 'fixture-webhook'
            ? 'SUCCESS'
            : 'FAILURE',
      });
    if (path === '/v2/checkout/orders' && req.method === 'POST') {
      const id = randomUUID();
      const order = {
        id,
        status: 'PAYER_ACTION_REQUIRED',
        intent: body.intent,
        purchase_units: body.purchase_units,
        links: [
          { rel: 'payer-action', href: 'https://www.sandbox.paypal.com/checkoutnow?token=' + id },
        ],
      };
      await pm.state.set(id, order);
      return reply(201, order);
    }
    const parts = path.split('/');
    if (parts[1] === '__test' && parts[2] === 'approve') {
      const order = await pm.state.get(parts[3]);
      order.status = 'APPROVED';
      await pm.state.set(order.id, order);
      return reply(200, order);
    }
    if (path.startsWith('/v2/checkout/orders/')) {
      const order = await pm.state.get(parts[4]);
      if (!order) return reply(404, {});
      if (req.method === 'GET') return reply(200, order);
      if (
        parts[5] === 'capture' &&
        order.status === 'APPROVED' &&
        req.headers['paypal-request-id']
      ) {
        order.status = 'COMPLETED';
        order.purchase_units[0].payments = {
          captures: [
            {
              id: order.id,
              status: 'COMPLETED',
              amount: order.purchase_units[0].amount,
              final_capture: true,
            },
          ],
        };
        await pm.state.set(order.id, order);
        return reply(201, order);
      }
      return reply(422, {});
    }
    if (parts[3] === 'captures' && parts[5] === 'refund') {
      const order = await pm.state.get(parts[4]);
      const id = randomUUID();
      const refund = { id, status: 'COMPLETED', invoice_id: body.invoice_id, amount: body.amount };
      order.purchase_units[0].payments.refunds = [{ id }];
      await pm.state.set(id, refund);
      await pm.state.set(order.id, order);
      return reply(201, refund);
    }
    if (parts[3] === 'refunds') return reply(200, await pm.state.get(parts[4]));
    return reply(404, {});
  })
  .listen(process.env.PORT || 4506);
