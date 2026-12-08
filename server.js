const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { getBasket } = require('./src/catalog');
const { createPaymentSession, getPayment } = require('./src/checkout');

const app = express();
// Hosts like Render put a proxy in front of the app. Trusting it makes
// req.protocol report "https", so the success / failure URLs are correct.
app.set('trust proxy', 1);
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

// Creates a payment session for the basket. The amount is calculated here,
// not taken from the browser, so the customer cannot change it.
app.post('/api/payment-sessions', async (req, res) => {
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
      items: basket.items,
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
    });
  } catch (err) {
    console.error(err.message, err.details);
    res.status(err.status === 404 ? 404 : 502).json({ error: 'Could not retrieve payment' });
  }
});

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`Checkout demo running on http://localhost:${port}`);
});
