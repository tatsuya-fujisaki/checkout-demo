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
  if (payment.status === 'Authorized') {
    show('Thank you for your order!', 'Your payment is authorized. Your card will be charged when the order ships.');
  } else if (payment.status === 'Voided') {
    show('Order cancelled', 'The payment was voided. Your card has not been charged.');
  } else if (SUCCESS_STATUSES.includes(payment.status)) {
    show('Thank you for your order!', 'Your payment was successful.');
  } else if (payment.status === 'Pending') {
    show('Payment pending', 'Your payment is being processed. We will email you once it is confirmed.');
  } else {
    show('Payment failed', payment.response_summary
      ? `Your payment was not completed (${payment.response_summary}). Please try again.`
      : 'Your payment was not completed. Please try again.');
  }
  showDetails(payment);
  showCapture(payment);
  showRefund(payment);
  watchWebhooks(payment.id);
}

// Capture, void and refund finish a few seconds after the API accepts them,
// so reload the payment a few times to show the new status and balances.
let reloadTimers = [];
function reloadSoon() {
  reloadTimers.forEach(clearTimeout);
  reloadTimers = [3000, 6000, 10000, 15000].map((ms) => setTimeout(loadResult, ms));
}

// Each money-moving action gets its own idempotency key (a random UUID). The
// same key is sent again if the request is retried, so Checkout.com runs it
// only once. A new key is made only after the action has been accepted.
async function postAction(path, body, key) {
  const res = await fetch(`/api/payments/${encodeURIComponent(paymentId)}/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify(body || {}),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'The request failed.');
  return data;
}

// Capture and void are shown only while the payment is authorized and not yet captured.
function showCapture(payment) {
  const section = document.getElementById('capture-section');
  section.hidden = !(payment.available_to_capture > 0 || payment.available_to_void > 0);
  document.getElementById('capture-button').hidden = !(payment.available_to_capture > 0);
  document.getElementById('void-button').hidden = !(payment.available_to_void > 0);
}

function setupCaptureButtons() {
  const message = document.getElementById('capture-message');
  const buttons = [document.getElementById('capture-button'), document.getElementById('void-button')];
  const keys = { captures: crypto.randomUUID(), voids: crypto.randomUUID() };
  const labels = { captures: 'Capture', voids: 'Void' };

  async function run(path) {
    buttons.forEach((b) => { b.disabled = true; });
    message.hidden = false;
    message.className = '';
    message.textContent = `Requesting ${labels[path].toLowerCase()}…`;
    try {
      await postAction(path, null, keys[path]);
      keys[path] = crypto.randomUUID();
      message.textContent = `${labels[path]} requested.`;
      reloadSoon();
    } catch (err) {
      message.className = 'error';
      message.textContent = err.message;
    } finally {
      buttons.forEach((b) => { b.disabled = false; });
    }
  }

  buttons[0].addEventListener('click', () => run('captures'));
  buttons[1].addEventListener('click', () => run('voids'));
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
  // Same key while the amount stays the same, so a retry is not a second refund.
  let refundKey = crypto.randomUUID();
  input.addEventListener('input', () => { refundKey = crypto.randomUUID(); });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    button.disabled = true;
    message.hidden = false;
    message.className = '';
    message.textContent = 'Requesting refund…';

    try {
      const body = await postAction('refunds', { amount: input.value }, refundKey);
      refundKey = crypto.randomUUID();

      message.textContent = `Refund of ${formatAmount(body.amount, body.currency)} requested.`;
      input.value = '';
      reloadSoon();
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

setupCaptureButtons();
setupRefundForm();
loadResult();
