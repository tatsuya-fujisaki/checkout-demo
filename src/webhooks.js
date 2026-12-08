// Receives Checkout.com webhooks (payment_approved, payment_captured,
// payment_declined, ...). There is no database, so events are kept in
// memory: they are lost when the server restarts, which is fine for a demo.

const crypto = require('crypto');

const MAX_EVENTS = 200;
const events = []; // newest first
const seenIds = new Set();

// Constant-time comparison so the check does not leak timing information.
function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

// A webhook is genuine when:
// 1. the Authorization header matches the key set on the webhook, and
// 2. Cko-Signature equals HMAC-SHA256(raw body, signature key) in hex.
// The raw body must be used: re-serialising parsed JSON can change it.
function isGenuine(req) {
  const authKey = process.env.CKO_WEBHOOK_AUTH_KEY;
  const signatureKey = process.env.CKO_WEBHOOK_SIGNATURE_KEY;
  if (!authKey || !signatureKey) return false;

  if (!safeEqual(req.get('Authorization') || '', authKey)) return false;

  const expected = crypto.createHmac('sha256', signatureKey).update(req.body).digest('hex');
  return safeEqual(req.get('Cko-Signature') || '', expected);
}

// Express handler. Mounted with express.raw() so req.body is a Buffer.
function receiveWebhook(req, res) {
  if (!isGenuine(req)) {
    console.warn('Rejected webhook: invalid authorization or signature');
    return res.sendStatus(401);
  }

  let event;
  try {
    event = JSON.parse(req.body.toString('utf8'));
  } catch {
    return res.sendStatus(400);
  }

  // Delivery is "at least once", so the same event can arrive twice.
  if (!seenIds.has(event.id)) {
    seenIds.add(event.id);
    events.unshift({
      id: event.id,
      type: event.type,
      created_on: event.created_on,
      payment_id: event.data?.id,
      amount: event.data?.amount,
      currency: event.data?.currency,
      reference: event.data?.reference,
      response_summary: event.data?.response_summary,
    });
    if (events.length > MAX_EVENTS) seenIds.delete(events.pop().id);
    console.log(`Webhook ${event.type} for ${event.data?.id}`);
  }

  // Acknowledge quickly: Checkout.com waits at most 10 seconds and retries
  // failed deliveries.
  res.sendStatus(200);
}

// Events for one payment, oldest first, for the result page.
function eventsForPayment(paymentId) {
  return events.filter((e) => e.payment_id === paymentId).reverse();
}

module.exports = { receiveWebhook, eventsForPayment };
