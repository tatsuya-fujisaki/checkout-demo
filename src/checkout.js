// Thin wrapper around the Checkout.com API calls this demo needs.
// The secret key only ever lives on the server.

const API_BASE = process.env.CKO_API_BASE || 'https://api.sandbox.checkout.com';

// idempotencyKey: when set, Checkout.com runs the request only once for that
// key. If the same request is sent again (a retry after a timeout, a double
// click), it returns the first result instead of moving money twice.
async function ckoRequest(method, path, body, { idempotencyKey } = {}) {
  const headers = {
    Authorization: `Bearer ${process.env.CKO_SECRET_KEY}`,
    'Content-Type': 'application/json',
  };
  if (idempotencyKey) headers['Cko-Idempotency-Key'] = idempotencyKey;
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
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
function refundPayment(paymentId, amount, reference, idempotencyKey) {
  return ckoRequest('POST', `/payments/${encodeURIComponent(paymentId)}/refunds`, {
    amount,
    reference,
  }, { idempotencyKey });
}

// POST /payments/{id}/captures: turns an authorization into a real charge,
// e.g. once the order has shipped. Without an amount, the full amount is captured.
function capturePayment(paymentId, reference, idempotencyKey) {
  return ckoRequest('POST', `/payments/${encodeURIComponent(paymentId)}/captures`, {
    reference,
  }, { idempotencyKey });
}

// POST /payments/{id}/voids: cancels an authorization that was not captured,
// so the customer is never charged and no refund is needed.
function voidPayment(paymentId, reference, idempotencyKey) {
  return ckoRequest('POST', `/payments/${encodeURIComponent(paymentId)}/voids`, {
    reference,
  }, { idempotencyKey });
}

module.exports = { createPaymentSession, getPayment, refundPayment, capturePayment, voidPayment };
