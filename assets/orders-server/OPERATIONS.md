# AZZAM Coffee — operations, backup, monitoring, domains

The staff workspace (`#/orders` on the site) is five tools in one —
**Orders · Menu · Reports · Guide · System** — and the order point
(`#/pos`) is its own standalone cashier page. This file is
the owner's companion: what runs where, how backup and monitoring work,
what still needs a human decision, and the domain shortlist.

## Deploying the Worker (one command)

The website half of every update ships with the repository. The Worker
half — most recently bundles, per-product stock, latest activity and
Bratislava-day reports (`2027-01-02-bundles-stock-activity`), after the
2027-01-02 security audit — needs one deploy with the owner's
Cloudflare login:

```bash
cd assets/orders-server
npx wrangler deploy
curl https://azzam-orders.ahdazzam01.workers.dev/health
# expect {"ok":true,"service":"azzam-orders",...} — liveness only,
# no version or key configuration (that is admin/owner data now)
curl https://azzam-orders.ahdazzam01.workers.dev/menu
# expect {"ok":true,"overrides":[...],"bundles":[...]}
curl -i https://azzam-orders.ahdazzam01.workers.dev/admin/activity
# expect 401 without a key — activity is dashboard data
```

Then open the site's **System** tab with the admin or owner key: the
server version there should read `2027-01-02-bundles-stock-activity`.
No schema step to remember: the Worker migrates itself on first use
(stock column on `menu_overrides`, plus `bundles` and `activity_log`
tables; `schema.sql` also carries them for fresh installs). Existing
prices, availability and orders are untouched; stock starts untracked
and no bundle exists until the admin creates one. Secrets are untouched by the deploy, and the site works
with both Worker versions, so order of publishing does not matter.

## Who may do what

| Action | Staff | Admin | Owner |
|---|---|---|---|
| See orders, move them forward, order point | ✓ | ✓ | read-only |
| Switch an item's availability (sold out) | ✓ | ✓ | — |
| Change a price and publish | — | ✓ | — |
| Set tracked stock (blank = untracked, 0 = sold out) | — | ✓ | — |
| Create / edit / delete discounted bundles | — | ✓ | — |
| See latest activity + exact stock counts | ✓ | ✓ | ✓ |
| Sales reports (full history) | device copy | ✓ | ✓ |
| Download full backup | — | ✓ | ✓ |
| Create a server snapshot | — | ✓ | — |
| Cancel / move back / delete / clear finished | — | ✓ | — |
| Table QR sheet | — | ✓ | ✓ |

The Worker enforces this on every endpoint; the page only hides controls
a key may not use.

## Bundles, stock, activity — daily operation

- **Stock:** in Menu, blank = untracked (never sells out by count), a
  number = tracked, `0` = sold out in the shop, at tables and at the
  order point. Orders reserve tracked stock immediately; cancelling or
  deleting an active order returns it, reopening takes it again, served
  orders keep it consumed. Keep counts honest: if the shelf and the
  number disagree, guests are refused at checkout or staff oversell.
  Low stock (≤5) is flagged in Menu; guests see "Only N left" at ≤10.
- **Bundles:** Menu → Discounted bundles → New bundle. Pick at least two
  items with quantities, name it in English and Slovak, set the discount,
  publish. It appears in the shop's Bundles shelf and the order point's
  Bundles tab, priced by the server from the components — if a component
  price changes, the bundle price follows on the next catalogue refresh.
  A bundle sells out by itself when any component's tracked stock (or
  availability) runs out; switch it off to hide it without deleting it.
  Bundle items are standard serve only — no milk/sugar/grind choices.
- **Latest activity:** top of the Orders board — newest orders, status
  moves, stock/menu/bundle changes and snapshots, with the acting role.
  It holds no guest personal data and clears itself after 90 days.
- **Performance chart:** Reports opens with weekly/monthly completed
  sales (revenue, daily average, orders, change vs the previous period).
  Admin/owner read the full server history; staff see this device's copy.

## Backup — three layers

1. **Nightly server snapshots.** The existing 03:17 UTC cron now first
   snapshots all orders + menu settings (exact stock) + bundles + recent activity into the `backups` table and
   keeps the last 14. Covers accidental deletion / clearing. It lives in
   the same D1 database, so it does **not** cover losing the database.
2. **Downloadable full backup.** System tab → *Download full backup*
   (admin/owner) saves one JSON file with every order, the menu
   settings with exact stock, all bundles and recent activity. Download one weekly and before clearing finished orders or
   rotating keys. It contains guest names/contacts: keep it private,
   never commit it to the public repository.
3. **Cloudflare D1 Time Travel.** D1 keeps point-in-time restore for the
   database itself (Cloudflare dashboard → D1 → azzam-orders → Time
   Travel, or `npx wrangler d1 time-travel`). This is the layer that
   covers database loss; check the retention window in the dashboard.

Restore: orders can be re-imported from a backup JSON by re-POSTing them
(ids are idempotent, so no duplicates); menu settings including stock
restore through Menu → Import JSON; bundles are recreated in Menu →
Discounted bundles from the backup's bundle list. Test a restore once
before opening day.

## Monitoring

- **In the workspace:** System tab checks `/health` on open and every
  minute while open, shows response time, server version, which keys are
  configured, orders stored, last order, active menu overrides, bundle
  counts, stock tracked/low/out counts, snapshot list, and this
  session's check history. The Orders board pill already shows Live /
  Offline and retries by itself, and Latest activity shows who changed
  what most recently.
- **Outside the café (recommended, needs an account):** point a free
  uptime monitor (e.g. UptimeRobot, Better Stack) at
  `https://azzam-orders.ahdazzam01.workers.dev/health` every 5 minutes
  with an alert to the owner's email/phone. That is the only layer that
  notices an outage when nobody has the board open. Creating that
  account is an owner decision — nothing here signs up for anything.
- **Logs:** `npx wrangler tail` streams Worker errors live.

## SEO, speed, security — what changed on the site

- Meta description, canonical, hreflang EN/SK, Open Graph + Twitter card
  (share image `assets/asset-03.svg`, the published hero; swap in a JPG/PNG share image when hosting allows binary uploads or the custom domain lands), `CafeOrCoffeeShop` JSON-LD
  (no invented address/hours — add `streetAddress`, `openingHours` and
  `geo` once the café details are real).
- `robots.txt` and `sitemap.xml` live at the repository root (search
  engines only read them there; the staff/order paths are hash routes
  and are not linked). `assets/seo/` keeps identical mirrors with the
  site source — edit both together.
- Content-Security-Policy meta: the page may only talk to itself, Google
  Fonts and the orders Worker. `frame-ancestors`, HSTS and
  `X-Content-Type-Options` need real HTTP headers — GitHub Pages cannot
  set them; put the custom domain behind Cloudflare (free) and add them
  there, or move hosting. The Worker API already sends `no-store`,
  `nosniff`, `no-referrer`, `X-Frame-Options: DENY` and exact-origin CORS.
- Hero image preloaded with `fetchpriority=high`; product images stay
  lazy. Next speed step when real photos land: serve the existing JPGs
  directly instead of the SVG wrappers that embed them.

## Domain shortlist (availability NOT verified — check at a registrar)

Availability could not be verified from the build environment (registry
lookups were blocked), so treat this as a ranked shortlist, not a result.
Registering is the owner's decision; check each name at a registrar
(e.g. Cloudflare Registrar, Websupport for `.sk`) before deciding.

1. **azzam.coffee** — first choice. The site already prints
   `hello@azzam.coffee`; owning the domain protects the brand email and
   lets the site, email and QR cards share one name.
2. **azzamcaffe.sk** — Slovak, exact brand spelling.
3. **azzam.cafe** — short and international.
4. **azzamcoffee.sk** — descriptive, easy to search.
5. **azzam-caffe.sk** — hyphen fallback.
6. **drinkazzam.com** — if the short names are taken.

When a domain is registered: point it at GitHub Pages (or Cloudflare),
add its origin to `ALLOWED_ORIGINS` in `wrangler.toml` and redeploy the
Worker, update `TABLE_QR_BASE` in `worker.js` (then reprint table cards),
and update canonical/OG/sitemap URLs in `index.html`.

## Still needs the owner / outside parties

- Deploy the updated Worker (above) — one command with the owner's
  Cloudflare login.
- Real details for the legal drafts: legal name, address, IČO/DIČ/IČ DPH,
  café address, opening hours, phone; lawyer/accountant review.
- Uptime-monitor account (above).
- Domain registration (above).
- Comgate merchant account, eKasa register, real menu/prices/photos —
  unchanged from before.
