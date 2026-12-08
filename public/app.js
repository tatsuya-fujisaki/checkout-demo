// The market and Flow language come from the URL (?market=NL&lang=nl), so a
// change simply reloads the page and every step starts again with the new
// values: basket, payment session (amount, currency, country) and Flow.
const MARKET_DEFAULT_LANGUAGE = { HK: 'en', NL: 'nl', JP: 'ja' };
const params = new URLSearchParams(window.location.search);
const MARKET = MARKET_DEFAULT_LANGUAGE[params.get('market')] ? params.get('market') : 'HK';
const LANGUAGES = ['en', 'zh-HK', 'nl', 'ja']; // Flow locale codes
const LANGUAGE = LANGUAGES.includes(params.get('lang'))
  ? params.get('lang')
  : MARKET_DEFAULT_LANGUAGE[MARKET];

function setupSelectors() {
  const marketSelect = document.getElementById('market-select');
  const languageSelect = document.getElementById('language-select');
  marketSelect.value = MARKET;
  languageSelect.value = LANGUAGE;

  // A new market resets the language to that market's default.
  marketSelect.addEventListener('change', () => {
    window.location.search = `?market=${marketSelect.value}`;
  });
  languageSelect.addEventListener('change', () => {
    window.location.search = `?market=${MARKET}&lang=${languageSelect.value}`;
  });
}

async function loadBasket() {
  const res = await fetch(`/api/basket?market=${MARKET}`);
  const basket = await res.json();
  const { currency } = basket;
  const { locale } = basket.market;

  const list = document.getElementById('basket-items');
  list.innerHTML = '';
  for (const item of basket.items) {
    const li = document.createElement('li');
    li.innerHTML = `
      <span>${item.name}<br><span class="qty">Qty ${item.quantity}</span></span>
      <span>${formatAmount(item.total_amount, currency, locale)}</span>`;
    list.appendChild(li);
  }
  document.getElementById('basket-total').textContent =
    formatAmount(basket.amount, currency, locale);
}

function showError(message) {
  const box = document.getElementById('payment-error');
  box.textContent = message;
  box.hidden = false;
}

// Sends the customer to the result page, which checks the status on the server.
function goToResult(paymentId) {
  window.location.href = `/result.html?cko-payment-id=${encodeURIComponent(paymentId)}`;
}

let flowComponent = null;

async function startFlow(customer) {
  // 1. Ask our server to create a payment session (it uses the secret key).
  //    The name and email are sent so they reach the payment API.
  const [config, paymentSession] = await Promise.all([
    fetch('/api/config').then((r) => r.json()),
    fetch('/api/payment-sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ market: MARKET, customer }),
    }).then(async (r) => {
      if (!r.ok) throw new Error((await r.json()).error || 'Could not create payment session');
      return r.json();
    }),
  ]);

  // 2. Start Flow with the public key and the session.
  //    Card details go straight from Flow to Checkout.com, never to our server.
  const checkout = await CheckoutWebComponents({
    publicKey: config.publicKey,
    environment: config.environment,
    paymentSession,
    locale: LANGUAGE,
    appearance: {
      colorAction: '#323416',
      colorPrimary: '#323416',
      colorBorder: '#8C9E6E',
      colorFormBorder: '#8C9E6E',
      borderRadius: ['6px', '6px'],
    },
    // Part 3: pre-fill the cardholder name with the name typed above.
    componentOptions: {
      card: { data: { cardholderName: customer.name } },
    },
    onReady: () => {
      document.getElementById('flow-container').classList.remove('placeholder');
    },
    // Called for payments that finish in the page. Payments with a 3DS
    // challenge come back through success_url / failure_url instead.
    onPaymentCompleted: (_component, paymentResponse) => {
      goToResult(paymentResponse.id);
    },
    onError: (_component, error) => {
      console.error('Flow error', error);
      showError('The payment could not be completed. Please check your details and try again.');
    },
  });

  // 3. Mount the Flow component in the page.
  const container = document.getElementById('flow-container');
  container.textContent = '';
  flowComponent = checkout.create('flow');
  flowComponent.mount(container);
}

// Step 1 collects the name and email; step 2 shows Flow.
function setupDetailsForm() {
  const form = document.getElementById('details-form');
  const nameInput = document.getElementById('customer-name');
  const emailInput = document.getElementById('customer-email');
  const paymentStep = document.getElementById('payment-step');

  // Keep the details if the page reloads (e.g. after a language change).
  const saved = JSON.parse(sessionStorage.getItem('customer') || '{}');
  nameInput.value = saved.name || '';
  emailInput.value = saved.email || '';

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const customer = { name: nameInput.value.trim(), email: emailInput.value.trim() };
    sessionStorage.setItem('customer', JSON.stringify(customer));

    form.hidden = true;
    form.previousElementSibling.hidden = true; // "Your details" heading
    paymentStep.hidden = false;
    document.getElementById('customer-summary').textContent = `${customer.name} · ${customer.email}`;
    document.getElementById('payment-error').hidden = true;

    startFlow(customer).catch((err) => {
      console.error(err);
      showError(err.message || 'Payment options could not be loaded. Please try again.');
    });
  });

  // Going back to edit the details removes Flow; a new session is created
  // with the new details when the customer continues again.
  document.getElementById('edit-details').addEventListener('click', () => {
    if (flowComponent) flowComponent.unmount();
    flowComponent = null;
    const container = document.getElementById('flow-container');
    container.classList.add('placeholder');
    container.textContent = 'Loading payment options…';
    paymentStep.hidden = true;
    form.hidden = false;
    form.previousElementSibling.hidden = false;
  });
}

setupSelectors();
setupDetailsForm();
loadBasket();
