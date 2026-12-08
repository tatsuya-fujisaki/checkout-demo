# T Case Co. – Checkout.com Flow demo

English | [日本語](README.ja.md)

A checkout page for a merchant selling iPhone cases in Hong Kong and the Netherlands. Payments use [Checkout.com Flow](https://www.checkout.com/docs/payments/accept-payments/accept-a-payment-on-your-website) in the sandbox.

Live demo: https://checkout-demo.onrender.com

## What it does

- A hard-coded basket of two cases, priced per market: HKD for Hong Kong, EUR for the Netherlands, and JPY for Japan as an extra.
- Card payments and Apple Pay through one Flow component. Card details are typed into Checkout.com's own iframes, so they never touch this server (PCI SAQ A scope).
- 3D Secure is required on every payment.
- The cardholder name and email are passed to the payment.
- The page is translated into English, Traditional Chinese (Hong Kong), Dutch and Japanese.
- The server receives and verifies webhooks for `payment_approved`, `payment_captured`, `payment_declined` and `payment_refunded`.
- After capture, you can refund any amount up to what is left to refund.
- There is no database. Webhook events are kept in memory.

## How it works

```
Browser                         Our server (Node.js)              Checkout.com
-------                         --------------------              ------------
1. Enter name & email   ──────▶ POST /api/payment-sessions ─────▶ POST /payment-sessions
                                (amount comes from the server's    (secret key)
                                 catalog, never the browser)
                        ◀────── payment session
2. Flow component renders
   card form / Apple Pay ─────────────────────────────────────▶ (public key, iframes)
3. 3DS challenge, payment ◀───────────────────────────────────▶
4. Redirect to /result.html ──▶ GET /api/payments/:id ─────────▶ GET /payments/:id
5. Refund (optional)    ──────▶ POST /api/payments/:id/refunds ─▶ POST /payments/:id/refunds
                                POST /webhooks/checkout ◀─────── webhooks (signed)
```

**Why Flow.** One integration covers cards and wallets. Checkout.com hosts the card fields, which keeps the merchant out of PCI scope. Flow also handles 3DS, localisation and payment method rules for you. The server's only job is to create the payment session with the correct amount.

**Security**
- The secret key stays on the server. The browser only gets the public key and the payment session.
- The basket and amount are worked out on the server, so the price cannot be changed from the browser.
- Every webhook is checked twice: its `Authorization` header must match the key set in the Dashboard, and its `Cko-Signature` must match an HMAC-SHA256 of the raw body. Both comparisons are constant-time.
- Events are de-duplicated by event id, because webhooks can be delivered more than once.
- Before a refund is sent, the server reads the payment again and checks the amount against `available_to_refund`.

## Project layout

| File | What it does |
|---|---|
| `server.js` | Express routes for the page, the API and webhooks |
| `src/catalog.js` | Markets and products with prices in minor units, plus the basket |
| `src/checkout.js` | Calls to the Checkout.com API: payment sessions, get payment, refund |
| `src/webhooks.js` | Webhook verification and the in-memory event store |
| `public/index.html`, `app.js` | Basket, customer details, Flow component |
| `public/result.html`, `result.js` | Payment result, refund form, webhook events |
| `public/format.js` | Formats amounts by currency (HKD/EUR use 2 decimals, JPY uses 0) |

## Run locally

Requires Node.js 20.12 or later.

```bash
npm install
cp .env.example .env   # then fill in your sandbox values
npm run dev            # http://localhost:3000
```

| Variable | Where to find it |
|---|---|
| `CKO_PUBLIC_KEY`, `CKO_SECRET_KEY` | Dashboard → Developers → Keys. The secret key must be allowed to create payment sessions, read payments and refund. Apple Pay domain enrollment also needs `vault:apme-enrollment` |
| `CKO_PROCESSING_CHANNEL_ID` | Dashboard (starts with `pc_`) |
| `CKO_API_BASE` | `https://{first 8 characters of your client ID}.api.sandbox.checkout.com` |
| `CKO_WEBHOOK_AUTH_KEY`, `CKO_WEBHOOK_SIGNATURE_KEY` | Dashboard → Developers → Webhooks, where you register `https://<your-host>/webhooks/checkout` |

Webhooks need a public URL, so they only arrive on the deployed site (or through a tunnel).

## Testing

- **Card:** `4242 4242 4242 4242`, any future expiry date, CVV `100`. You can find more cards in Checkout.com's [test cards](https://www.checkout.com/docs/developer-resources/testing/test-cards) page.
- **3DS challenge password:** `Checkout1!`. Checkout.com's sandbox simulator sets it and shows it as a hint on the challenge screen.
- **Market and language:** use the selectors in the header, or open `?market=HK|NL|JP&lang=en|zh-HK|nl|ja` directly.
- **Refund:** on the result page, enter an amount (for example `98` or `50.50`). The payment becomes Partially Refunded, then Refunded once the full amount is returned.

Everything runs in the sandbox. No real money moves.

## Part 3 checklist

| Item | Status |
|---|---|
| Cardholder name and email in the payment request | Done |
| Flow in another language | Done: en, zh-HK, nl, ja |
| 3DS required | Done: `challenge_requested`, and the result page shows the authentication outcome |
| Other currencies | Done: HKD, EUR, JPY |
| Webhooks for approved, captured and declined (plus refunded) | Done, with verification |
| Refund an amount the user enters, after capture | Done |

## Known limitations

- **Apple Pay is not tested on a device.** The domain is enrolled with Checkout.com, but a real test needs an Apple sandbox tester account, and that requires the paid Apple Developer Program.
- **Webhook events live in memory,** so they are lost when the server restarts. A real shop would store them in a database and process them in a queue.
- **The refund endpoint has no authentication.** It is here for the demo. In production, refunds belong in a back office behind a login.
- **No local payment methods.** iDEAL would be the obvious one to add for the Netherlands, but it is not enabled on this sandbox account.
- **Render auto-deploy did not run on push,** so deployments were triggered by hand.
