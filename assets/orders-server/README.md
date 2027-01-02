# AZZAM orders server (Cloudflare Worker + D1)

The small server behind the café's ordering. A guest scans a table QR code
(or orders pickup), confirms on the website, and the order lands here; the
shop's **#/orders** page reads it back automatically — no WhatsApp, no
email, nobody retyping anything. The same Worker will later create Comgate
card payments, so the merchant secret never touches the website.

```
Guest phone ──POST /orders──────────────▶ Worker ──▶ D1 (orders table)
Shop screen ──GET /orders (access key)──▶ Worker ◀── D1
Shop screen ──POST /orders/status───────▶ Worker ──▶ D1
```

Files: `worker.js` (the whole API), `schema.sql` (database), `wrangler.toml`
(config), `test.mjs` (offline tests with a fake database).

## Live deployment (since 2027-01-01)

- **Worker:** `https://azzam-orders.ahdazzam01.workers.dev`
- **Orders endpoint used by the site:** `https://azzam-orders.ahdazzam01.workers.dev/orders`
  (`ORDERS.endpoint` in `../../index.html` is already set to this).
- **Health check:** `curl https://azzam-orders.ahdazzam01.workers.dev/health`
- **Access keys (three roles, added 2027-01-01):** Worker secrets on
  Cloudflare, never in this repository or the website:
  - `STAFF_KEY` — limited day-to-day responsibilities only: see orders,
    take orders at the order point, move them forward
    (New → Preparing → Ready → Served/Picked up), print invoices, switch
    availability, read the catalogue and latest activity. No cancelling,
    no moving back, no deleting, no prices/stock/bundles, no table QR
    sheet. Already set since the first deployment.
  - `ADMIN_KEY` — full access to everything: all staff work, plus cancel
    an order, move it back / reopen it, clear finished ones, delete an
    order outright, publish prices and stock, create/edit/delete
    discounted bundles, and see/print the table QR sheet.
  - `OWNER_KEY` — read-only: sees everything (orders board, order point,
    invoices, table QR sheet) but cannot change anything; the Worker
    refuses every write from this key (`403 insufficient_role`).
  On the shop screen open `#/orders`, type the key into **Orders access**
  and save; the panel then names the role it recognised (Staff / Admin /
  Owner) and only shows the controls that role may use — the Worker
  enforces the same rules, so a staff key cannot cancel even by calling
  the API directly (`403 insufficient_role`). The key is kept in that
  tab's `sessionStorage` only — closing the tab locks the board again,
  and so do 30 minutes without activity. Guests never see any of the
  keys. Which secrets are set is admin/owner data: the site's System
  tab shows it (never values); public `/health` is liveness only.
- **Redeploying from this folder:** `wrangler.toml` already carries the
  live D1 `database_id`, so `npx wrangler deploy` binds to the same
  database. Secrets (the three access keys, later Comgate) live on
  Cloudflare and are untouched by deploys.

## Deploy from scratch / redeploy, step by step

You need the café owner's Cloudflare account and Node.js on the computer
you deploy from (for `npx wrangler …`).

Run these from this folder (`assets/orders-server/`):

```bash
# 1. Log in to Cloudflare (opens the browser once)
npx wrangler login

# 2. Create the orders database — copy the printed database_id
#    into wrangler.toml (replace the database_id there;
#    for the live café it is already set — skip steps 2–3, and in
#    step 4 set only the keys /health says are missing)
npx wrangler d1 create azzam-orders

# 3. Create the table
npx wrangler d1 execute azzam-orders --remote --file=./schema.sql

# 4. Set the three access keys — a different long random value
#    (30+ characters) for each. These are typed once into the shop's
#    #/orders page, which recognises the role from the key itself.
#    They are secrets: never commit them, never put them in the website.
npx wrangler secret put STAFF_KEY
npx wrangler secret put ADMIN_KEY
npx wrangler secret put OWNER_KEY
npx wrangler secret put TABLE_TOKEN_SECRET   # signs the table QR links;
# without it the QR sheet and table orders fail closed (503). Rotating
# it invalidates every printed card — reprint the sheet afterwards.

# 5. Deploy — note the printed address, e.g.
#    https://azzam-orders.ahdazzam01.workers.dev  (the live address)
npx wrangler deploy
```

The website is already connected: in `../../index.html`

```js
var ORDERS = { endpoint: "https://azzam-orders.ahdazzam01.workers.dev/orders", … };
```

Confirmations say the order is on its way once the server accepts it, the
send-to-shop button only appears as a fallback if sending fails, and the
orders board shows **Live** once an access key is typed in (see above).
If the Worker address ever changes, update that one value and publish the
site as usual (push to GitHub).

### Check it works

```bash
curl https://azzam-orders.ahdazzam01.workers.dev/health
# {"ok":true,"service":"azzam-orders","time":"…"} — liveness only.
# Version + configured keys: site System tab with admin/owner key.
curl https://azzam-orders.ahdazzam01.workers.dev/menu
# {"ok":true,"overrides":[...],"bundles":[...]} — active bundles only;
# exact stock counts above 10 stay private (stock:null, stockTracked:true).
```

Place a test order from a signed table link (scan a card from the
admin/owner-unlocked `#/tables` sheet — a hand-typed `?table=1#/shop`
without its `&t=` token is refused), watch it appear on
`#/orders` within ~10 seconds with a chime, move it
New → Preparing → Ready → Served with the staff key, then clear finished
with the admin (or owner) key.

## API

| Request | Who | What |
|---|---|---|
| `POST /orders` | guest, or staff/admin with key (owner read-only: refused) | Place an order. Guests: cash only, pickup needs contact details, table orders need the signed QR token, rate-limited per connection. With a valid access key it is a staff order from the order point (`source:"pos"`, `pickupMode:"counter"` or a table number): no QR token, no guest contact details, cash or `card` (paid at the counter terminal; `comgate` is still refused for everyone). A `source:"pos"` order without a valid key gets `401`. Validated either way; item names/prices/total are checked against the menu catalogue in `worker.js`. Re-sending the same (unguessable) order `id` returns the existing order number/total instead of duplicating it — the receipt never echoes name/email/phone back. |
| `GET /orders?limit=200` | staff/admin/owner | Newest orders first, plus `role` naming the key's role. Header: `Authorization: Bearer <key>`. |
| `POST /orders/status` | staff/admin | Body `{"id": …, "status": …}`. Forward moves `new → preparing → ready → done` need staff or admin; `cancelled` from any active state, moving back one step (`preparing → new`, `ready → preparing`, `done → ready`) and reopening (`cancelled → new`) need **admin**. The owner key is read-only and is refused. |
| `DELETE /orders/finished` | admin | Delete all `done`/`cancelled` orders. |
| `POST /orders/delete` | admin | Body `{"id": …}`. Delete that one order outright. |
| `GET /admin/table-qr` | admin/owner (view) | The 20 table QR codes for the `#/tables` sheet, generated on the server. Each code carries a token signed with `TABLE_TOKEN_SECRET`; the codes are stored nowhere — not in the page, not in this repository — and cannot be recreated from public code. The staff key gets `403 insufficient_role`. |
| `GET /table/verify?table=N&t=…` | guest | Verifies a table link's signed token before the site enters table mode. Table orders must carry the same token (`tableToken`); unsigned or guessed links get `403 invalid_table_link`. |
| `GET /menu` | anyone | Published menu overrides (price / availability / stock state) plus active discounted bundles, each priced by the server from its components. Guests' shop, table menus and order point apply them; empty lists = standard catalogue, no bundles. Exact stock is only shown when low (≤10); healthy counts stay private. |
| `GET /admin/catalog` | staff/admin/owner | The dashboard catalogue: exact stock for every tracked item and all bundles, including switched-off ones. |
| `POST /admin/menu` | admin (price + availability + stock), staff (availability only) | Publish menu changes: `{"items":[{id, price?, available?, stock?}]}` (`stock:null` = untracked, `0` = sold out). Owner is read-only (403); a price or stock value in a staff payload is refused. Back-to-standard untracked rows are deleted. Orders are then validated and charged at the published price, sold-out items are refused `409 item_unavailable`, and ordering past tracked stock is refused `409 insufficient_stock`. |
| `POST /admin/bundles` | admin | Create or update a discounted bundle: `{"id"?, "name":{en,sk}, "description":{en,sk}, "discountPercent":1–90, "active":bool, "items":[{id,qty}]}` — 2–12 distinct catalogue items, no coming-soon item, no nested bundles. The server prices it from current component prices; staff/owner get 403. |
| `POST /admin/bundles/delete` | admin | Body `{"id": …}`. Delete that bundle; carts still holding it see it as sold out. |
| `GET /admin/activity?limit=30` | staff/admin/owner | Latest operational activity (orders, status moves, menu/stock/bundle changes, snapshots), newest first, limit clamped to 100. No guest names, emails, phones or notes are ever logged. |
| `GET /admin/reports?from=<ms>&to=<ms>` | admin/owner | Sales aggregate: daily revenue (done orders, Europe/Bratislava calendar days), totals, average ticket, cancelled, top products (bundles keep their EN/SK names), by source and payment. No guest names/contacts. Range capped at 400 days. The dashboard's weekly/monthly performance chart reads two ranges from here. |
| `GET /admin/backup` | admin/owner | Full JSON backup download: all orders (latest 5000) + menu overrides with exact stock + all bundles + latest 500 activity entries. Contains guest contacts — keep private. |
| `POST /admin/backup/run` | admin | Create a server snapshot now (the nightly cron also snapshots; last 14 kept). |
| `GET /admin/system` | admin/owner | Orders stored, last order, active menu overrides, bundle counts, stock tracked/low/out counts, snapshot list, version, keys configured. |
| `GET /health` | anyone | Liveness + database check only. Version and key configuration are admin/owner data (`GET /admin/system`), never public. |
| `POST /payments/comgate` | — | **Stub:** `501 comgate_not_configured` until the merchant account exists. |

Browser calls are accepted only from `ALLOWED_ORIGINS` in `wrangler.toml`
(the GitHub Pages origin today; add a custom domain there if the site
moves). Errors are JSON: `{"ok":false,"error":"<code>","message":"…"}` —
a valid key that is too low for the action gets
`403 {"error":"insufficient_role","required":"admin"|"owner",…}`, a missing
or wrong key `401 access_key_required`.

## Rules worth knowing

- **Prices** — `MENU` in `worker.js` (mirrored by `PRODUCTS` in
  `../../index.html`) is the standard catalogue. Day-to-day price and
  availability changes are published from the staff **Menu** dashboard
  (`#/orders` → Menu) into `menu_overrides` and apply everywhere with no
  redeploy: admin changes prices, staff switch availability, owner only
  looks. Adding a brand-new product still means editing both catalogues
  and redeploying. See `OPERATIONS.md` for backup, monitoring, SEO and
  the domain shortlist.
- **Bundles and stock are server-decided.** A bundle line is ordered as
  `id:"bundle:<id>"` (or `bundleId`) with the discounted price the shop
  displayed; the Worker recomputes regular price, discount and savings
  from the components' current prices and refuses any mismatch, an
  inactive/sold-out bundle, custom options, or a quantity beyond
  component stock. Stored bundle lines carry their components with the
  discount allocated proportionally (rounding settled on the last
  component), so invoices can split VAT rates exactly. Tracked stock
  (`menu_overrides.stock`, `NULL` = untracked) is reserved with a
  conditional decrement across the whole order — direct lines and bundle
  components combined — and released again if the order insert loses an
  idempotency race, is cancelled, or is deleted while active; reopening
  re-reserves and fails if the stock is gone. Idempotent retries never
  reserve twice. The schema migrates lazily on first use (stock column,
  `bundles`, `activity_log`), so deploying needs no manual D1 step and
  changes no existing price, availability or order.
- **Latest activity** records operational events only — order number,
  source/table, total, status moves, catalogue and bundle changes, the
  acting role — never guest names, emails, phones or notes. The nightly
  cron deletes entries after 90 days.
- **Cash only for guests through `/orders`.** Online card orders will be
  created by the Comgate flow after payment verification, so a "paid"
  order cannot be faked from a browser. Staff with a valid key may record
  `card` for a payment taken on the counter terminal — that is the order
  point, and it needs this Worker version deployed.
- **Nothing secret in the repository.** The three access keys (and later
  the Comgate merchant secret) exist only as Cloudflare Worker secrets;
  `wrangler.toml` carries no secret, `.dev.vars` is gitignored, and the
  table QR codes are generated on the server rather than stored in any
  file, and each carries an unguessable HMAC-signed token
  (`TABLE_TOKEN_SECRET`) that the server verifies before accepting a
  table order — knowing a table number is not enough to order to it. Browser calls are accepted only from the exact origins in
  `ALLOWED_ORIGINS` (no wildcard), responses carry `Cache-Control:
  no-store`, and key comparison is constant-time.
- **Fail closed.** If no access key at all (or the D1 binding) is missing,
  order intake answers `503` and the website falls back to WhatsApp/email
  rather than storing orders nobody can read. A missing admin/owner key
  only disables that level — staff work continues.
- **Backup.** The nightly cron first snapshots orders + menu (with exact
  stock) + bundles + recent activity into the `backups` table (last 14
  kept), and admin/owner can download a full JSON backup from the System
  tab any time. Snapshots share the database,
  so also download backups off-site and know D1 Time Travel exists —
  `OPERATIONS.md` explains the three layers.
- **Retention.** A nightly cron deletes finished orders after 30 days and
  everything after 90 days (names, phones, emails included). Use
  **Clear finished** (admin+) on the board for sooner. Orders are personal
  data — keep all three keys private, give staff only the staff key, and
  rotate any leaked key with `npx wrangler secret put <NAME>` (the old
  value stops working immediately; no redeploy needed for a rotation).
- **Costs.** Workers + D1 free tiers cover a café's order volume many
  times over.
- **Security audit (2027-01-02).** Failed sign-ins are rate-limited
  (`AUTH_RATE_LIMITER`, 30/min per connection — only failures count, so
  board polling with a valid key is never throttled); public `/health`
  and `/` disclose no version, key configuration or endpoint list;
  every answer carries CSP (`default-src 'none'; sandbox`), HSTS,
  `nosniff`, frame denial, `no-referrer`, `no-store` and a restrictive
  Permissions-Policy; request bodies must be `application/json`
  (415 otherwise — the future Comgate webhook is the one exception and
  verifies Comgate's signature instead); control characters are
  stripped from guest text; configuration errors name no secrets or
  bindings. Enable two-factor authentication on the Cloudflare (and
  GitHub) account that owns this Worker — that account, not the café
  keys, is where 2FA belongs.

## Local development & tests

```bash
cp .dev.vars.example .dev.vars   # set local STAFF/ADMIN/OWNER keys, add localhost origin
npx wrangler d1 execute azzam-orders --local --file=./schema.sql
npx wrangler dev                 # API on http://localhost:8787
node test.mjs                    # offline API tests, 146 checks (fake D1, no network)
```

Point a local copy of the site at `http://localhost:8787/orders` to try the
full flow before deploying.

## Comgate, when the merchant account is approved

1. `npx wrangler secret put COMGATE_MERCHANT` and
   `npx wrangler secret put COMGATE_SECRET` (names to confirm against
   Comgate's API docs at implementation time).
2. Implement `POST /payments/comgate` in `worker.js`: validate the order
   exactly like `/orders`, compute the amount from the Worker's own menu
   catalogue (never trust a total sent by the browser), store it as
   pending payment, create the Comgate payment server-side with the
   merchant secret, answer `{"redirectUrl": "https://…"}`. Card details
   are entered only on Comgate's hosted page — they never touch the
   site or this server.
3. Implement the webhook: verify Comgate's notification signature with
   the merchant secret, check the paid amount against the stored order,
   make it idempotent, and only then flip the order to `new` + paid so
   it appears on the board. Never trust the browser's return URL alone,
   and never mark an order paid from anything the browser sends.
4. Set `PAYMENT.createPaymentEndpoint` in `../../index.html` to
   `https://azzam-orders.ahdazzam01.workers.dev/payments/comgate`.
   The checkout copy flips to the live wording by itself.
