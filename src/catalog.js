// Hard-coded catalogue and basket. No database is needed for this demo.
// Prices are stored in the currency's minor unit, exactly as the
// Checkout.com API expects `amount` to be sent:
//   HKD 199.00 -> 19900, EUR 24.99 -> 2499 (2 decimals)
//   JPY 3,300  -> 3300 (JPY has no decimals, so the full amount is sent)

// Each market sets the currency, the billing country sent to Checkout.com,
// and the locale used to format prices.
const MARKETS = {
  HK: { country: 'HK', currency: 'HKD', locale: 'en-HK', label: 'Hong Kong' },
  NL: { country: 'NL', currency: 'EUR', locale: 'nl-NL', label: 'Netherlands' },
  JP: { country: 'JP', currency: 'JPY', locale: 'ja-JP', label: 'Japan' },
};

const PRODUCTS = {
  'case-clear': {
    name: 'Clear Armour Case – iPhone 16',
    prices: { HKD: 19900, EUR: 2499, JPY: 3300 },
  },
  'case-leather': {
    name: 'Olive Leather Case – iPhone 16 Pro',
    prices: { HKD: 39900, EUR: 4999, JPY: 6600 },
  },
};

// The basket the customer is checking out with.
const BASKET = [
  { productId: 'case-clear', quantity: 1 },
  { productId: 'case-leather', quantity: 1 },
];

// Builds the basket for a market. The server is the single source of truth
// for the amount, so the browser can never change what gets charged.
function getBasket(marketCode = 'HK') {
  const market = MARKETS[marketCode] || MARKETS.HK;
  const items = BASKET.map(({ productId, quantity }) => {
    const product = PRODUCTS[productId];
    const unitPrice = product.prices[market.currency];
    return {
      reference: productId,
      name: product.name,
      quantity,
      unit_price: unitPrice,
      total_amount: unitPrice * quantity,
    };
  });
  const amount = items.reduce((sum, item) => sum + item.total_amount, 0);
  return { market, items, amount, currency: market.currency };
}

module.exports = { MARKETS, getBasket };
