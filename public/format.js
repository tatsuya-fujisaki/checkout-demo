// Formats an API amount (minor units) for display.
// The number of decimals depends on the currency: HKD and EUR have 2
// (19900 -> HK$199.00), JPY has none (3300 -> ¥3,300). Intl knows each
// currency's decimals, so no hard-coded table is needed.
function formatAmount(amount, currency, locale = 'en') {
  const formatter = new Intl.NumberFormat(locale, { style: 'currency', currency });
  const decimals = formatter.resolvedOptions().maximumFractionDigits;
  return formatter.format(amount / 10 ** decimals);
}
