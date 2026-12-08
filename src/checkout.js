// Thin wrapper around the two Checkout.com API calls this demo needs.
// The secret key only ever lives on the server.

const API_BASE = process.env.CKO_API_BASE || 'https://api.sandbox.checkout.com';

async function ckoRequest(method, path, body) {
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${process.env.CKO_SECRET_KEY}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(`Checkout.com ${method} ${path} failed with ${res.status}`);
    error.status = res.status;
    error.details = data;
    throw error;
  }
  return data;
}

// POST /payment-sessions: tells Checkout.com what is being paid for.
// The response is passed as-is to Flow in the browser.
function createPaymentSession(payload) {
  return ckoRequest('POST', '/payment-sessions', payload);
}

// GET /payments/{id}: confirms the real outcome of a payment on the server.
function getPayment(paymentId) {
  return ckoRequest('GET', `/payments/${encodeURIComponent(paymentId)}`);
}

// POST /payments/{id}/refunds: returns money from a captured payment.
// `amount` is in minor units and can be less than the total (partial refund).
// Checkout.com answers 202: the refund is accepted and completes shortly after.
function refundPayment(paymentId, amount, reference) {
  return ckoRequest('POST', `/payments/${encodeURIComponent(paymentId)}/refunds`, {
    amount,
    reference,
  });
}

module.exports = { createPaymentSession, getPayment, refundPayment };
