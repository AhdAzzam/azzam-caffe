# AZZAM orders server (Cloudflare Worker + D1)

The small server behind the café's ordering. A guest scans a table QR code
(or orders pickup), confirms on the website, and the order lands here; the
shop's **#/orders** page reads it back automatically — no WhatsApp, no
email, nobody retyping anything. The same Worker will later create Comgate
card payments, so the merchant secret never touches the website.

```
Guest phone ──POST /orders──────────────▶ Worker ──▶ D1 (orders table)
Shop screen ──GET /orders (staff key)───▶ Worker ◀── D1
Shop screen ──POST /orders/status───────▶ Worker ──▶ D1
```

Files: `worker.js` (the whole API), `schema.sql` (database), `wrangler.toml`
(config), `test.mjs` (offline tests with a fake database).

## What you need

- A free [Cloudflare account](https://dash.cloudflare.com/sign-up) — this is
  the one thing only the café owner can create. Everything below is then a
  few commands.
- Node.js on the computer you deploy from (for `npx wrangler …`).

## Deploy, step by step

Run these from this folder (`assets/orders-server/`):

```bash
# 1. Log in to Cloudflare (opens the browser once)
npx wrangler login

# 2. Create the orders database — copy the printed database_id
#    into wrangler.toml (replace REPLACE_WITH_D1_DATABASE_ID)
npx wrangler d1 create azzam-orders

# 3. Create the table
npx wrangler d1 execute azzam-orders --remote --file=./schema.sql

# 4. Set the staff key — invent a long random one (30+ characters).
#    This is the key typed once into the shop's #/orders page.
#    It is a secret: never commit it, never put it in the website.
npx wrangler secret put STAFF_KEY

# 5. Deploy — note the printed address, e.g.
#    https://azzam-orders.<your-subdomain>.workers.dev
npx wrangler deploy
```

Then connect the website: in `../../index.html` set

```js
var ORDERS = { endpoint: "https://azzam-orders.<your-subdomain>.workers.dev/orders", … };
```

and publish the site as usual (push to GitHub). That single value flips the
site live: confirmations say the order is on its way, the send-to-shop
button disappears, and the orders board shows **Live**.

Finally, on the shop screen open `#/orders`, type the staff key into
**Staff access** and save. The key is kept in that tab's `sessionStorage`
only — closing the tab locks the board again. Guests never see it; without
it the board can only show orders placed on that same device.

### Check it works

```bash
curl https://azzam-orders.<your-subdomain>.workers.dev/health
# {"ok":true,"service":"azzam-orders","staffKeyConfigured":true,…}
```

Place a test order from a table link (`?table=1#/shop`), watch it appear on
`#/orders` within ~10 seconds with a chime, move it
New → Preparing → Ready → Served, then clear finished.

## API

| Request | Who | What |
|---|---|---|
| `POST /orders` | guest | Place a cash order. Validated; item names/prices/total are checked against the menu catalogue in `worker.js`. Re-sending the same (unguessable) order `id` returns the existing order number/total instead of duplicating it — the receipt never echoes name/email/phone back. Rate-limited per connection. |
| `GET /orders?limit=200` | staff | Newest orders first. Header: `Authorization: Bearer <STAFF_KEY>`. |
| `POST /orders/status` | staff | Body `{"id": …, "status": …}`. Only forward moves: `new → preparing → ready → done`, or `cancelled` from any active state. |
| `DELETE /orders/finished` | staff | Delete all `done`/`cancelled` orders. |
| `GET /health` | anyone | Liveness + database + staff-key-configured check. |
| `POST /payments/comgate` | — | **Stub:** `501 comgate_not_configured` until the merchant account exists. |

Browser calls are accepted only from `ALLOWED_ORIGINS` in `wrangler.toml`
(the GitHub Pages origin today; add a custom domain there if the site
moves). Errors are JSON: `{"ok":false,"error":"<code>","message":"…"}`.

## Rules worth knowing

- **Prices live in two places** — `PRODUCTS` in `../../index.html` and
  `MENU` in `worker.js`. Change both and redeploy the Worker, or orders at
  the new price are rejected and the guest is offered the WhatsApp/email
  fallback instead (nothing is silently lost). Same for new products.
- **Cash only through `/orders`.** Card orders will be created by the
  Comgate flow after payment verification, so a "paid" order cannot be
  faked from a browser.
- **Fail closed.** If `STAFF_KEY` or the D1 binding is missing, order
  intake answers `503` and the website falls back to WhatsApp/email rather
  than storing orders nobody can read.
- **Retention.** A nightly cron deletes finished orders after 30 days and
  everything after 90 days (names, phones, emails included). Use
  **Clear finished** on the board for sooner. Orders are personal data —
  keep the staff key private and rotate it with
  `npx wrangler secret put STAFF_KEY` if it ever leaks.
- **Costs.** Workers + D1 free tiers cover a café's order volume many
  times over.

## Local development & tests

```bash
cp .dev.vars.example .dev.vars   # set a local STAFF_KEY, add localhost origin
npx wrangler d1 execute azzam-orders --local --file=./schema.sql
npx wrangler dev                 # API on http://localhost:8787
node test.mjs                    # offline API tests (fake D1, no network)
```

Point a local copy of the site at `http://localhost:8787/orders` to try the
full flow before deploying.

## Comgate, when the merchant account is approved

1. `npx wrangler secret put COMGATE_MERCHANT` and
   `npx wrangler secret put COMGATE_SECRET` (names to confirm against
   Comgate's API docs at implementation time).
2. Implement `POST /payments/comgate` in `worker.js`: validate the order
   exactly like `/orders`, store it as pending payment, create the Comgate
   payment server-side, answer `{"redirectUrl": "https://…"}`.
3. Implement the webhook: verify Comgate's notification, and only then
   flip the order to `new` + paid so it appears on the board. Never trust
   the browser's return URL alone.
4. Set `PAYMENT.createPaymentEndpoint` in `../../index.html` to
   `https://azzam-orders.<your-subdomain>.workers.dev/payments/comgate`.
   The checkout copy flips to the live wording by itself.
