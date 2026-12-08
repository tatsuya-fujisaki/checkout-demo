// Shows the outcome of a payment. Flow (or the 3DS / redirect step) sends the
// customer here with ?cko-payment-id=pay_..., and we ask our server for the
// real status instead of trusting the URL.

const SUCCESS_STATUSES = ['Authorized', 'Captured', 'Card Verified'];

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

async function loadResult() {
  const paymentId = new URLSearchParams(window.location.search).get('cko-payment-id');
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
}

loadResult();
