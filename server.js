const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { getBasket } = require('./src/catalog');
const { createPaymentSession, getPayment, refundPayment, capturePayment, voidPayment } = require('./src/checkout');
const { receiveWebhook, eventsForPayment } = require('./src/webhooks');

const app = express();
// Hosts like Render put a proxy in front of the app. Trusting it makes
// req.protocol report "https", so the success / failure URLs are correct.
app.set('trust proxy', 1);

// Webhooks need the raw body to check the signature, so this route is
// registered before the JSON parser.
app.post('/webhooks/checkout', express.raw({ type: '*/*', limit: '1mb' }), receiveWebhook);

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// The browser's origin, used to build the success / failure URLs.
function baseUrl(req) {
  return process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
}

// Basket summary shown on the checkout page.
app.get('/api/basket', (req, res) => {
  res.json(getBasket(req.query.market));
});

// Public settings the browser needs to start Flow. Never the secret key.
app.get('/api/config', (req, res) => {
  res.json({ publicKey: process.env.CKO_PUBLIC_KEY, environment: 'sandbox' });
});

// Checks the name and email the customer typed before they reach the API.
function readCustomer(input = {}) {
  const name = String(input.name || '').trim();
  const email = String(input.email || '').trim();
  if (!name || name.length > 100) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 255) return null;
  return { name, email };
}

// Creates a payment session for the basket. The amount is calculated here,
// not taken from the browser, so the customer cannot change it.
app.post('/api/payment-sessions', async (req, res) => {
  const customer = readCustomer(req.body.customer);
  if (!customer) {
    return res.status(400).json({ error: 'Please enter your name and a valid email address.' });
  }
  const basket = getBasket(req.body.market);
  const reference = `ORD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

  try {
    const session = await createPaymentSession({
      amount: basket.amount,
      currency: basket.currency,
      reference,
      processing_channel_id: process.env.CKO_PROCESSING_CHANNEL_ID,
      payment_type: 'Regular',
      display_name: 'T Case Co.',
      billing: { address: { country: basket.market.country } },
      // Part 3: the name and email collected on the page go to the payment.
      customer,
      items: basket.items,
      // Part 3: always ask for 3D Secure. attempt_n3d: false means the
      // payment is not sent without 3DS if authentication is unavailable.
      '3ds': { enabled: true, attempt_n3d: false, challenge_indicator: 'challenge_requested' },
      // Manual capture: the payment is only authorized (the money is held on
      // the card). The shop captures it once the order ships, or voids it if
      // the order is cancelled.
      capture: false,
      success_url: `${baseUrl(req)}/result.html`,
      failure_url: `${baseUrl(req)}/result.html`,
    });
    res.json(session);
  } catch (err) {
    console.error(err.message, err.details);
    res.status(502).json({ error: 'Could not create payment session', details: err.details });
  }
});

// Looks up the real payment status, so the result page never trusts
// what the browser says.
app.get('/api/payments/:id', async (req, res) => {
  try {
    const payment = await getPayment(req.params.id);
    res.json({
      id: payment.id,
      status: payment.status,
      approved: payment.approved,
      amount: payment.amount,
      currency: payment.currency,
      reference: payment.reference,
      response_summary: payment.response_summary,
      customer: payment.customer && {
        name: payment.customer.name,
        email: payment.customer.email,
      },
      available_to_capture: payment.balances?.available_to_capture ?? 0,
      available_to_void: payment.balances?.available_to_void ?? 0,
      total_refunded: payment.balances?.total_refunded ?? 0,
      available_to_refund: payment.balances?.available_to_refund ?? 0,
      // authentication_response "Y" means the cardholder passed 3DS.
      three_ds: payment['3ds'] && {
        authenticated: payment['3ds'].authentication_response === 'Y',
        challenged: Boolean(payment['3ds'].challenged),
        version: payment['3ds'].version,
      },
    });
  } catch (err) {
    console.error(err.message, err.details);
    res.status(err.status === 404 ? 404 : 502).json({ error: 'Could not retrieve payment' });
  }
});

// Number of decimals for a currency: 2 for HKD and EUR, 0 for JPY.
function currencyDecimals(currency) {
  return new Intl.NumberFormat('en', { style: 'currency', currency })
    .resolvedOptions().maximumFractionDigits;
}

// The browser makes one key per action (a UUID) and sends it again if it
// retries, so the same capture, void or refund is never run twice.
function readIdempotencyKey(req) {
  const key = String(req.get('Idempotency-Key') || '');
  return /^[A-Za-z0-9-]{8,64}$/.test(key) ? key : null;
}

// Captures the full authorized amount, e.g. once the order has shipped.
// Like refunds, in a real shop this belongs in a back office behind a login.
app.post('/api/payments/:id/captures', async (req, res) => {
  const key = readIdempotencyKey(req);
  if (!key) return res.status(400).json({ error: 'Missing idempotency key.' });
  try {
    const payment = await getPayment(req.params.id);
    if (!(payment.balances?.available_to_capture > 0)) {
      return res.status(400).json({ error: 'This payment has nothing left to capture.' });
    }
    const capture = await capturePayment(payment.id, `${payment.reference}-C`, key);
    res.status(202).json({ action_id: capture.action_id });
  } catch (err) {
    console.error(err.message, err.details);
    res.status(502).json({ error: 'The capture could not be requested.', details: err.details });
  }
});

// Voids an authorization that has not been captured, e.g. the order was
// cancelled before shipping. The hold on the card is released: no charge,
// so no refund is needed.
app.post('/api/payments/:id/voids', async (req, res) => {
  const key = readIdempotencyKey(req);
  if (!key) return res.status(400).json({ error: 'Missing idempotency key.' });
  try {
    const payment = await getPayment(req.params.id);
    if (!(payment.balances?.available_to_void > 0)) {
      return res.status(400).json({ error: 'This payment can no longer be voided.' });
    }
    const voided = await voidPayment(payment.id, `${payment.reference}-V`, key);
    res.status(202).json({ action_id: voided.action_id });
  } catch (err) {
    console.error(err.message, err.details);
    res.status(502).json({ error: 'The void could not be requested.', details: err.details });
  }
});

// Part 3: refunds an amount the user types (e.g. "100.50") from a captured
// payment. In a real shop this would be a back-office action behind a login;
// here it is open so the demo can show it.
app.post('/api/payments/:id/refunds', async (req, res) => {
  const key = readIdempotencyKey(req);
  if (!key) return res.status(400).json({ error: 'Missing idempotency key.' });
  try {
    const payment = await getPayment(req.params.id);
    const available = payment.balances?.available_to_refund ?? 0;
    const decimals = currencyDecimals(payment.currency);

    // Accept at most as many decimals as the currency has, then convert to
    // minor units, the same way the payment amount is sent.
    const input = String(req.body.amount ?? '').trim();
    const pattern = decimals > 0 ? new RegExp(`^\\d+(\\.\\d{1,${decimals}})?$`) : /^\d+$/;
    if (!pattern.test(input)) {
      return res.status(400).json({ error: 'Please enter a valid amount.' });
    }
    const amount = Math.round(Number(input) * 10 ** decimals);
    if (amount <= 0 || amount > available) {
      return res.status(400).json({ error: 'The amount must be more than zero and no more than the amount left to refund.' });
    }

    const refund = await refundPayment(payment.id, amount, `${payment.reference}-R`, key);
    res.status(202).json({ action_id: refund.action_id, amount, currency: payment.currency });
  } catch (err) {
    console.error(err.message, err.details);
    res.status(502).json({ error: 'The refund could not be requested.', details: err.details });
  }
});

// Webhook events received for a payment, shown on the result page.
app.get('/api/payments/:id/events', (req, res) => {
  res.json(eventsForPayment(req.params.id));
});

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`Checkout demo running on http://localhost:${port}`);
});
