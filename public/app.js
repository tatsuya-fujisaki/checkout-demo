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

async function startFlow() {
  // 1. Ask our server to create a payment session (it uses the secret key).
  const [config, paymentSession] = await Promise.all([
    fetch('/api/config').then((r) => r.json()),
    fetch('/api/payment-sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ market: MARKET }),
    }).then((r) => {
      if (!r.ok) throw new Error('Could not create payment session');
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
    onReady: () => {
      document.getElementById('flow-container').classList.remove('placeholder');
    },
    // Called for payments that finish in the page (no 3DS or redirect).
    onPaymentCompleted: (_component, paymentResponse) => {
      goToResult(paymentResponse.id);
    },
    onError: (_component, error) => {
      console.error('Flow error', error);
      showError('The payment could not be completed. Please check your details and try again.');
    },
  });

  // 3. Mount the Flow component in the page.
  document.getElementById('flow-container').textContent = '';
  checkout.create('flow').mount('#flow-container');
}

setupSelectors();
loadBasket();
startFlow().catch((err) => {
  console.error(err);
  showError('Payment options could not be loaded. Please refresh the page.');
});
