# T Case Co. – Checkout.com Flow デモ

[English](README.md) | 日本語

香港とオランダで iPhone ケースを販売する加盟店向けのチェックアウトページです。決済には Sandbox 環境の [Checkout.com Flow](https://www.checkout.com/docs/payments/accept-payments/accept-a-payment-on-your-website) を使っています。

デモサイト：https://checkout-demo.onrender.com

## できること

- 2 種類のケースを入れた、固定のカートがあります。価格はマーケットごとに決めています（香港は HKD、オランダは EUR、追加で日本の JPY）。
- カード決済と Apple Pay を、1 つの Flow コンポーネントで受け付けます。カード情報は Checkout.com の iframe に入力されるため、このサーバーには一切届きません（PCI SAQ A の範囲）。
- すべての決済で 3D セキュアを必須にしています。
- カード名義と email を決済に渡しています。
- 画面は英語、繁体字中国語（香港）、オランダ語、日本語に切り替えられます。
- `payment_approved`、`payment_captured`、`payment_declined`、`payment_refunded` の Webhook を受け取り、本物か検証しています。
- **売上確定は手動です。** 決済の時点では与信（オーソリ）だけを取り、金額をカードに確保します。結果画面で、お店は発送したら capture（売上確定）し、注文をキャンセルするなら void（与信の取り消し）します。void ならカードに請求されないので、返金も必要ありません。
- 売上確定（capture）の後は、返金できる残り金額の範囲で、任意の金額を返金できます。
- capture、void、返金のリクエストには idempotency key を付けているため、再送されてもお金が二重に動くことはありません。
- データベースは使っていません。Webhook のイベントはメモリに保存しています。

## 仕組み

```
ブラウザ                        自分のサーバー (Node.js)          Checkout.com
--------                        ------------------------          ------------
1. 名前と email を入力  ──────▶ POST /api/payment-sessions ─────▶ POST /payment-sessions
                                （金額はサーバーのカタログから      （secret key）
                                  決める。ブラウザの値は使わない）
                        ◀────── payment session
2. Flow がカード入力欄 /
   Apple Pay を表示  ──────────────────────────────────────────▶ （public key、iframe）
3. 3DS 認証と決済  ◀──────────────────────────────────────────▶
4. /result.html に戻る  ──────▶ GET /api/payments/:id ─────────▶ GET /payments/:id
   （ステータス：Authorized）
5. capture か void      ──────▶ POST /api/payments/:id/captures ▶ POST /payments/:id/captures
                                POST /api/payments/:id/voids ───▶ POST /payments/:id/voids
6. 返金（任意）         ──────▶ POST /api/payments/:id/refunds ─▶ POST /payments/:id/refunds
                                （どれも Cko-Idempotency-Key 付き）
                                POST /webhooks/checkout ◀─────── Webhook（署名付き）
```

**売上確定を手動にした理由**：物を売るお店では、発送したときに売上を確定するのが一般的です。在庫切れや注文キャンセルのときは、与信を void するだけで済みます。返金より手数料がかからず、お客さんのカードに請求が出ることもありません。

**Flow を選んだ理由**：1 つの組み込みで、カードと wallet の両方を受けられます。カード入力欄は Checkout.com が提供するため、加盟店は PCI の対象範囲を小さくできます。3DS、多言語表示、どの決済手段を出すかの判定も、Flow が引き受けます。サーバーの仕事は、正しい金額で payment session を作ることだけです。

**セキュリティ**
- secret key はサーバーだけに置いています。ブラウザに渡すのは public key と payment session だけです。
- カートと金額はサーバー側で決めているので、ブラウザから価格を書き換えることはできません。
- Webhook は 2 つの方法で確認しています。`Authorization` ヘッダーが Dashboard で設定したキーと一致すること、そして `Cko-Signature` が本文の HMAC-SHA256 と一致することです。どちらも比較にかかる時間が一定になる方法で比べています。
- Webhook は同じイベントが複数回届くことがあるため、イベント ID で重複を除いています。
- 返金を依頼する前に、サーバーが決済情報を取り直し、金額が `available_to_refund` 以内か確認しています。capture と void も同じように、`available_to_capture` と `available_to_void` で確認しています。
- ブラウザは capture、void、返金のたびにランダムなキー（UUID）を作り、再送するときも同じキーを送ります。サーバーはそれを `Cko-Idempotency-Key` として Checkout.com に渡すので、Checkout.com はリクエストを 1 回だけ実行し、同じキーの再送には最初の結果を返します。

## ファイル構成

| ファイル | 役割 |
|---|---|
| `server.js` | 画面、API、Webhook の Express ルート |
| `src/catalog.js` | マーケットと商品。価格は最小単位で持ち、ここでカートを作る |
| `src/checkout.js` | Checkout.com API の呼び出し（payment session 作成、決済の取得、capture、void、返金） |
| `src/webhooks.js` | Webhook の検証と、メモリ上のイベント保存 |
| `public/index.html`, `app.js` | カート、お客さん情報、Flow コンポーネント |
| `public/result.html`, `result.js` | 決済結果、capture と void のボタン、返金フォーム、Webhook イベント |
| `public/format.js` | 通貨ごとの金額表示（HKD と EUR は小数 2 桁、JPY は 0 桁） |

## ローカルでの起動

Node.js 20.12 以上が必要です。

```bash
npm install
cp .env.example .env   # Sandbox の値を入れる
npm run dev            # http://localhost:3000
```

| 環境変数 | 取得場所 |
|---|---|
| `CKO_PUBLIC_KEY`, `CKO_SECRET_KEY` | Dashboard → Developers → Keys。secret key には、payment session の作成、決済の参照、返金の権限が必要。Apple Pay のドメイン登録には `vault:apme-enrollment` も必要 |
| `CKO_PROCESSING_CHANNEL_ID` | Dashboard（`pc_` で始まる値） |
| `CKO_API_BASE` | `https://{client ID の先頭 8 文字}.api.sandbox.checkout.com` |
| `CKO_WEBHOOK_AUTH_KEY`, `CKO_WEBHOOK_SIGNATURE_KEY` | Dashboard → Developers → Webhooks。ここで `https://<ホスト>/webhooks/checkout` を登録する |

Webhook は公開 URL がないと届かないため、受け取れるのはデプロイ先のサイト（またはトンネル経由）だけです。

## テスト方法

- **カード**：`4242 4242 4242 4242`、有効期限は未来の任意の日付、CVV は `100`。ほかのカードは Checkout.com の[テストカード](https://www.checkout.com/docs/developer-resources/testing/test-cards)のページにあります。
- **3DS 認証のパスワード**：`Checkout1!`。Checkout.com の Sandbox シミュレーターが決めている値で、認証画面にヒントとして表示されます。
- **マーケットと言語**：ヘッダーで切り替えるか、`?market=HK|NL|JP&lang=en|zh-HK|nl|ja` を URL で直接指定します。
- **capture と void**：支払うと、結果画面のステータスは Authorized になります。**Capture** を押すとカードに請求され（Captured）、**Void** を押すと注文が取り消されます（Voided）。
- **返金**：capture の後、結果画面で金額（例：`98` や `50.50`）を入力します。一部を返金するとステータスは Partially Refunded、全額を返金すると Refunded になります。

すべて Sandbox で動いているため、実際のお金は動きません。

## Part 3 の対応状況

| 項目 | 状況 |
|---|---|
| カード名義と email を決済リクエストに含める | 対応済み |
| Flow を別の言語で表示する | 対応済み（en、zh-HK、nl、ja） |
| 3DS を必須にする | 対応済み（`challenge_requested`。結果画面に認証結果を表示） |
| ほかの通貨 | 対応済み（HKD、EUR、JPY） |
| approved、captured、declined（と refunded）の Webhook | 対応済み（検証あり） |
| capture 後に、入力した金額で返金する | 対応済み |

## 制限事項

- **Apple Pay は実機で試していません。** ドメインは Checkout.com に登録済みです。ただ、実機で試すには Apple の Sandbox テスター用アカウントが必要で、そのためには有料の Apple Developer Program に入る必要があります。
- **Webhook のイベントはメモリに保存しています。** そのため、サーバーが再起動すると消えます。実際のお店ではデータベースに保存し、キューで処理します。
- **capture、void、返金の API に認証がありません。** デモのために置いています。本番では、ログインが必要な管理画面で行う操作です。
- **capture は全額だけです。** API は一部の capture にも対応しています（注文の一部だけ発送する場合など）。
- **国ごとの決済手段がありません。** オランダ向けなら iDEAL を追加するのが自然ですが、この Sandbox アカウントでは有効になっていません。
- **Render の自動デプロイが push で動かなかった**ため、毎回手動でデプロイしました。
