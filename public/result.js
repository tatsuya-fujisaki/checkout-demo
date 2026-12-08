// Shows the outcome of a payment. Flow (or the 3DS / redirect step) sends the
// customer here with ?cko-payment-id=pay_..., and we ask our server for the
// real status instead of trusting the URL.

const SUCCESS_STATUSES = ['Authorized', 'Captured', 'Card Verified', 'Partially Refunded', 'Refunded'];

function show(title, message) {
  document.getElementById('result-title').textContent = title;
  document.getElementById('result-message').textContent = message;
}

function showDetails(payment) {
  const details = document.getElementById('result-details');
  const rows = {
    Status: payment.status,
    'Payment ID': payment.id,
    Reference: payment.reference,
    Amount: formatAmount(payment.amount, payment.currency),
  };
  if (payment.total_refunded > 0) {
    rows.Refunded = formatAmount(payment.total_refunded, payment.currency);
  }
  if (payment.customer) {
    rows.Customer = payment.customer.name;
    rows.Email = payment.customer.email;
  }
  if (payment.three_ds) {
    const { authenticated, challenged, version } = payment.three_ds;
    rows['3D Secure'] = `${authenticated ? 'Authenticated' : 'Not authenticated'}`
      + `${challenged ? ' (challenge)' : ''}${version ? `, v${version}` : ''}`;
  }
  // textContent (not innerHTML) because some values were typed by the customer.
  details.replaceChildren();
  for (const [label, value] of Object.entries(rows)) {
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    dd.textContent = value;
    details.append(dt, dd);
  }
  details.hidden = false;
}

const paymentId = new URLSearchParams(window.location.search).get('cko-payment-id');

async function loadResult() {
  if (!paymentId) {
    show('No payment found', 'We could not find a payment to check.');
    return;
  }

  const res = await fetch(`/api/payments/${encodeURIComponent(paymentId)}`);
  if (!res.ok) {
    show('Something went wrong', 'We could not check your payment. Please contact us.');
    return;
  }

  const payment = await res.json();
  if (SUCCESS_STATUSES.includes(payment.status)) {
    show('Thank you for your order!', 'Your payment was successful.');
  } else if (payment.status === 'Pending') {
    show('Payment pending', 'Your payment is being processed. We will email you once it is confirmed.');
  } else {
    show('Payment failed', payment.response_summary
      ? `Your payment was not completed (${payment.response_summary}). Please try again.`
      : 'Your payment was not completed. Please try again.');
  }
  showDetails(payment);
  showRefund(payment);
  watchWebhooks(payment.id);
}

// Shows the refund form while some of the captured amount is left to refund.
function showRefund(payment) {
  const section = document.getElementById('refund-section');
  if (!payment.available_to_refund) {
    section.hidden = true;
    return;
  }
  section.hidden = false;
  document.getElementById('refund-currency').textContent = payment.currency;
  document.getElementById('refund-available').textContent =
    `You can refund up to ${formatAmount(payment.available_to_refund, payment.currency)}.`;
}

function setupRefundForm() {
  const form = document.getElementById('refund-form');
  const input = document.getElementById('refund-amount');
  const message = document.getElementById('refund-message');
  const button = form.querySelector('button');

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    button.disabled = true;
    message.hidden = false;
    message.className = '';
    message.textContent = 'Requesting refund…';

    try {
      const res = await fetch(`/api/payments/${encodeURIComponent(paymentId)}/refunds`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: input.value }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'The refund could not be requested.');

      message.textContent = `Refund of ${formatAmount(body.amount, body.currency)} requested.`;
      input.value = '';
      // The refund completes shortly after the API accepts it, so reload the
      // payment after a few seconds to show the new status and balance.
      setTimeout(loadResult, 4000);
    } catch (err) {
      message.className = 'error';
      message.textContent = err.message;
    } finally {
      button.disabled = false;
    }
  });
}

// Webhooks arrive a few seconds after the payment, so check every 3 seconds
// for up to 30 seconds and list what our server has received.
let webhookTimer = null;

function watchWebhooks(paymentId) {
  const section = document.getElementById('webhook-section');
  const list = document.getElementById('webhook-events');
  section.hidden = false;
  let attempts = 0;
  clearTimeout(webhookTimer); // restart when the page is refreshed after a refund

  async function refresh() {
    attempts += 1;
    const res = await fetch(`/api/payments/${encodeURIComponent(paymentId)}/events`);
    const events = res.ok ? await res.json() : [];
    list.replaceChildren();
    if (events.length === 0) {
      const li = document.createElement('li');
      li.textContent = attempts < 10 ? 'Waiting for webhooks…' : 'No webhooks received yet.';
      list.append(li);
    }
    for (const event of events) {
      const li = document.createElement('li');
      const type = document.createElement('span');
      type.textContent = event.type;
      const time = document.createElement('span');
      time.className = 'qty';
      time.textContent = new Date(event.created_on).toLocaleTimeString();
      li.append(type, time);
      list.append(li);
    }
    if (attempts < 10) webhookTimer = setTimeout(refresh, 3000);
  }
  refresh();
}

setupRefundForm();
loadResult();
