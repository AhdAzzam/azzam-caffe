# Azzam Caffe — Bratislava

Coffee-brand website (EN/SK) with product photos, cart and checkout (card via Comgate or cash at pickup, pickup from the shop). Live at [ahdazzam.github.io/azzam-caffe](https://ahdazzam.github.io/azzam-caffe/).

Structure: `index.html` plus all images as separate files in `assets/`. No build step: serve the folder (GitHub Pages) so the asset paths resolve. The page references only the numbered served files `assets/asset-01.svg` … `assets/asset-33.svg` (SVG wrappers embedding the photo masters, which stay in the local working folder); the asset inventory is kept with the owner's private identity file — check it before renaming anything.

## Menu

Home / Shop / Brew / Story, in English and Slovak. Shop categories: **discounted bundles** (when the admin has published any), coffee bags, coffee drinks, **desserts**, fresh juices, sodas, and a coming-soon cold-brew concentrate. Order ahead, pick up at the shop in Bratislava — drinks are prepared when the customer arrives, desserts are baked fresh, bags are roasted to order.

### Desserts (added 2027-01-01)

European café classics with an Arabic touch, shown on the home page ("Something sweet with it" — croissant, tiramisu and baklava) and as their own shop category with a category tile. Draft prices, to be confirmed like the rest of the menu.

| Dessert | Notes | Draft price | Served photo |
|---|---|---|---|
| Butter Croissant | Flaky and golden, baked fresh every morning | 2,90 € / 1 piece | `assets/asset-28.svg` |
| Tiramisu | Espresso-soaked ladyfingers, mascarpone, cocoa | 4,90 € / 1 slice | `assets/asset-29.svg` |
| Basque Cheesecake | Caramelised top, creamy centre, no crust | 4,90 € / 1 slice | `assets/asset-30.svg` |
| Viennese Apple Strudel | Thin pastry, cinnamon apples, raisins, powdered sugar | 3,90 € / 1 slice | `assets/asset-31.svg` |
| Pistachio Baklava | Crisp filo, pistachio, light syrup — "Arabic classic" badge, also the desserts tile photo | 4,50 € / 2 pieces | `assets/asset-32.svg` |
| Date Ma'amoul | Semolina cookie, date filling, a dusting of sugar | 3,50 € / 2 pieces | `assets/asset-33.svg` |

## Ordering experience (2027-01-01)

- **Pickup time + phone** at checkout: as soon as possible (~15 min), in 30 minutes, in 1 hour, or a chosen time today (validated, at least 10 minutes ahead), plus a required phone number. Both appear on the confirmation receipt and in the Comgate payment payload.
- **Cart survives a refresh** on the same device (cart, grind choices and language in `localStorage` under `azzam-caffe-cart-v1`; name/email/phone are never stored). A restored cart shows a short toast; the cart clears after a confirmed order.
- **Product details, customization, allergens:** every card's photo, name and "Details & allergens" link open a detail sheet (bottom sheet on phones) with a longer description, size/roast/caffeine facts, common allergens with a tell-us-about-allergies note, and per-product options — grind for bags; milk, sugar, extra shot, size and ice for drinks; sugar and extra cardamom for Arabic coffee; warming for pastries; ice/lemon serving for sodas. Paid extras (oat milk +0,50 €, extra shot +0,80 €, large +0,80/0,90 €, extra cardamom +0,30 €) update the unit price everywhere. Quick "Add to cart" still adds the standard serve, and customized lines stay separate in the cart. Flavour notes (hazelnut, almond) are tasting notes, never listed as allergens; allergen lists follow the draft recipes and must be confirmed with the real menu.
- **Order summary at checkout:** itemised list with thumbnails, variants, quantities and line totals above Payment, with an "Edit cart" shortcut back to step 1.
- **Sticky cart button on phones:** a fixed pill above the bottom navigation showing item count and total whenever the cart is non-empty (hidden while the cart drawer or product sheet is open).

## Table QR ordering + staff workspace + order point (2027-01-01, split 2027-01-02)

- **20 tables, one QR card each.** Every code opens the menu with the table attached — `https://ahdazzam.github.io/azzam-caffe/?table=N&t=<token>#/shop` (N = 1–20, token signed by the server — see below). The announcement bar and shop heading switch to "You are at Table N" (EN/SK, with a leave-table button), checkout drops the pickup-time picker and makes name/email/phone optional, payment becomes cash at the table or card via Comgate, and the confirmation receipt carries the table number. Pickup ordering is unchanged when no table is in the link.
- **The codes are not public.** The 20 cards render at `#/tables` (print-clean layout, print from the browser at 100%, cut along the dashed line) **only after an admin or owner key is proved to the orders server** (admin full access; owner view-only) (`GET /admin/table-qr`). The codes are generated on the server and stored nowhere — not in `index.html`, not in this repository (it is public, so anything committed here is downloadable by anyone) — and each carries an unguessable token signed with a Worker secret (`TABLE_TOKEN_SECRET`): the site only enters table mode after the server verifies the token, and table orders without a valid token are refused, so a guessed `?table=N` link does not work. The staff key cannot open the sheet. The page is not linked anywhere on the site; bookmark it on the shop screen. The earlier printable PDF was removed from the repository for the same reason; the unlocked sheet replaces it. **If the site address ever changes, update `TABLE_QR_BASE` in `assets/orders-server/worker.js` and redeploy** — the codes point at the GitHub Pages address above. Verified by decoding: each generated code resolves to its own table link.
- **Staff workspace — orders & admin:** `#/orders` (not linked anywhere on the site — bookmark it on the shop screen; locked, showing nothing but the key card, until the server accepts a staff, admin or owner key). A dark operations screen with its own identity, deliberately unlike the cream guest site: no marketing chrome, big tap targets, status-coloured columns (New / Preparing / Ready, longest waiting first), elapsed-time badges that turn red when an order waits too long, a chime + badge when a new order lands, and the screen is kept awake while it is open. **Order source is unmistakable:** table orders carry a wine-red band and "Tables" chip, counter orders brass, pickup orders blue — with a source filter (All / Tables / Counter / Pickup) above the board. One big button moves each order along (Start preparing → Mark ready → Served / Picked up); cancel, move-back/reopen, delete and clear-finished appear for the admin only (full access); staff responsibilities are limited to taking orders, moving them forward and printing invoices, and the owner key is read-only — it sees the whole board (and the order point, invoices and table QR sheet) with no action controls at all. The server enforces the same rules, refusing writes from staff beyond their remit and every write from the owner key.
- **Order point:** its own standalone page, `#/pos` — not a tab inside the orders/menu/admin workspace. A dark cashier screen (bookmark it on the counter screen; the amber **Order point ↗** button in the workspace opens it, same key and roles, locked until the server accepts the key) where staff take orders themselves — category tabs + menu search, tap-to-add tiles with counts, a ticket with quantity steppers and per-line options (milk, sugar, shot, size, ice, grind…), Counter or Table 1–20, optional name/note, Cash (with tendered/change) or Card at the terminal, one Place-order button. The order is sent with the access key, so no table QR token and no guest email/phone are needed; it lands on the board like any other order, and the cashier stays on the order point ready for the next guest. Published menu prices/availability reach the open order point within seconds (it refreshes on open and every 10 seconds while open), and price edits in Menu publish reliably — the draft updates as the price is typed, so the Save click is never eaten by a re-render. If sending fails it is kept on the screen as a local-only card with a resend button, never lost. **This needs the updated Worker redeployed** (`npx wrangler deploy` from `assets/orders-server/`): the previously deployed Worker refuses keyed counter/table orders.
- **Invoice printing:** every order card has **Invoice** — a Slovak invoice document (Faktúra, or Zjednodušená faktúra up to €400 without customer details) with supplier/customer blocks (IČO / DIČ / IČ DPH), document number, issue and supply dates, itemised lines with quantity, unit price excluding VAT and VAT rate, and a per-rate recap (tax base, DPH, total) per §74 of the Slovak VAT Act, downloadable as a print-ready A4 or 80 mm receipt file (Ctrl+P in the preview prints only the invoice too). **Table orders have fixed defaults staff cannot change:** VAT payer on, served in café, and always an 80 mm VAT invoice; placing and paying a table order at the order point sends that invoice straight to the printer with no preview or settings in between, and saved A4/no-VAT/takeaway preferences from other orders never leak into it. Customer details and any missing seller details can be filled in the preview; fill `INVOICE.seller` in `index.html` once with the registered business details so they print by default. VAT rates in `vatRateFor()` follow the Slovak bands for this menu (served food 5%, served non-alcoholic drinks and coffee bags 19%, takeaway sweet desserts/sodas 23%, fresh juice 5%) — confirm them with the accountant and keep them matching the eKasa register. A fiscal receipt (pokladničný doklad) with its QR code and document UID must still be issued by the eKasa register itself; this printout is the invoice, not a substitute for it.
- **How an order reaches the shop:** live since 2027-01-01. `ORDERS.endpoint` in `index.html` is set to `https://azzam-orders.ahdazzam01.workers.dev/orders` — the orders server in [`assets/orders-server/`](assets/orders-server/README.md) (Cloudflare Worker + D1) deployed on the café owner's free Cloudflare account. Every confirmed order is POSTed to the Worker automatically; nothing is retyped and no WhatsApp/email step is needed in the normal flow.
- **Fully automatic:** guests' orders are validated, priced against the server's menu catalogue, and idempotent on retry, and the confirmation only says "on its way" after the server accepts; if sending ever fails, the guest gets a retry plus a WhatsApp/email fallback (WhatsApp if `ORDERS.whatsapp` is set to the shop number in international format, digits only, otherwise email to `ORDERS.email`), so no order is lost. The board polls every 10 seconds, chimes on new orders, and shows **Live**; status changes and clear-finished go through the server and roll back honestly if refused. Reading the board requires an **access key** — one of three Worker secrets (`STAFF_KEY` / `ADMIN_KEY` / `OWNER_KEY`, never committed to this repository), typed once into the board's Orders access panel and kept in `sessionStorage` only; the panel names the role it recognised and the board shows only that role's controls. Menu prices/ids live in both `PRODUCTS` (index.html) and the Worker's `MENU` — change both together and redeploy the Worker. The Comgate payment payload also carries `table` now.

## Payment — Comgate (chosen 2027-01-01)

- **Provider:** Comgate, on its hosted payment page — the customer pays by card (Visa, Mastercard, Apple Pay) on Comgate's page, so card details never touch this site. Cash at pickup stays as the second option.
- **Status:** being activated. Until the Comgate merchant account is approved, the checkout shows card payment as "Being activated" (EN/SK) and cash at pickup is the available option; the banner and checkout note say the same, so nothing promises a payment that cannot yet be taken.
- **To go live:** creating a Comgate payment needs the merchant secret, which must stay on the server as a Worker secret — never in this page and never in this repository. The amount charged is computed by the Worker from its own menu catalogue, never trusted from the browser, and an order is only marked paid after Comgate's webhook is verified server-side. The orders Worker already reserves `POST /payments/comgate` for this (currently a `501` stub; implementation steps in [`assets/orders-server/README.md`](assets/orders-server/README.md)). Once the account is approved and that route is implemented — order stored as pending payment, payment created server-side, order marked paid/new only after the verified webhook — set `PAYMENT.createPaymentEndpoint` in `index.html` to `https://azzam-orders.ahdazzam01.workers.dev/payments/comgate`; it receives the order as JSON and answers with `{"redirectUrl":"https://…"}` pointing at Comgate. Filling in that one value flips the checkout copy to the live wording and makes "Pay via Comgate" redirect to Comgate.

## Orders server — live (deployed 2027-01-01)

Chosen option: a small Cloudflare Worker + D1 database instead of WhatsApp, so orders arrive on the shop screen automatically and the same server can later create Comgate payments. The complete package — Worker API, database schema, Wrangler config, offline tests (146 checks, `node test.mjs`), and the deploy/redeploy guide — lives in [`assets/orders-server/`](assets/orders-server/README.md).

- **Live address:** `https://azzam-orders.ahdazzam01.workers.dev` (health check: [`/health`](https://azzam-orders.ahdazzam01.workers.dev/health)); the site posts orders to `https://azzam-orders.ahdazzam01.workers.dev/orders` via `ORDERS.endpoint` in `index.html`.
- **Access keys — staff, admin, owner (2027-01-01):** three Worker secrets on Cloudflare (`STAFF_KEY`, `ADMIN_KEY`, `OWNER_KEY`); none is in this repository or the website. **Staff** have limited responsibilities: see orders, take orders at the order point, move them forward, print invoices — nothing else. **Admin** has full access to everything, including cancelling, moving back / reopening, clearing finished, deleting outright and the table QR sheet. **Owner** is read-only: sees everything (board, order point, invoices, table QR sheet) but cannot change anything, and the Worker refuses every write from the owner key. On the shop screen, open `#/orders` and type the key into **Orders access** once per tab — the board recognises the role from the key, names it in the panel, and shows only that role's controls (the Worker enforces the same rules on the API). The admin key (full access) and the owner key (view-only) also unlock the table QR sheet at `#/tables`; the staff key does not. `STAFF_KEY` has been set since the first deployment; to activate admin/owner, set the two secrets (`npx wrangler secret put ADMIN_KEY` / `OWNER_KEY` from `assets/orders-server/`) and redeploy the Worker, then check the **System** tab (admin/owner) — it reports which keys are set, never their values; public `/health` is liveness only. Give staff only the staff key; rotate any leaked key with the same `secret put` command.
- **Redeploying from this package:** `wrangler.toml` already carries the live D1 `database_id`, so `npx wrangler deploy` from `assets/orders-server/` redeploys against the same database (the access keys stay Worker secrets, untouched by deploys). Browser calls are accepted only from `https://ahdazzam.github.io` (`ALLOWED_ORIGINS`); add a custom domain there if the site moves.

## Menu dashboard, reports, legal pages, backup (2027-01-02)

The staff workspace (`#/orders`) is five tools in one: **Orders · Menu · Reports · Guide · System**, in the dark operations identity. The **order point** (`#/pos`) is a separate standalone cashier page with its own dark identity — not part of that tab system.

- **Menu:** prices and availability editable without code — staff can switch an item off (sold out), admin publishes price changes, owner is read-only. Published overrides are served by the Worker (`GET /menu`) and enforced on every order, so guests always pay the published price.
- **Reports:** daily/monthly sales from the full order history (admin/owner; no guest names in the report).
- **Legal drafts:** `#/terms` and `#/privacy` (terms, privacy, GDPR) in EN/SK — drafts until the café's legal details are filled in and reviewed.
- **Guide:** staff operating guide inside the workspace. **System:** server health/version, snapshot list, downloadable full backup (admin/owner — contains guest contacts, keep it private, never commit it).
- **Backup/monitoring:** nightly server snapshots (last 14), downloadable backup, D1 Time Travel; see [`assets/orders-server/OPERATIONS.md`](assets/orders-server/OPERATIONS.md) for the layers, the domain shortlist (availability not verified) and what still needs the owner.
- **SEO/security:** canonical/hreflang/Open Graph/Twitter meta, `CafeOrCoffeeShop` JSON-LD, root `robots.txt` + `sitemap.xml`, Content-Security-Policy meta, hero preload.
- **Activation:** publishing this repository updates the website only. Menu publishing, full-history reports, server snapshots and system info need the updated Worker deployed once (`npx wrangler deploy` from `assets/orders-server/`, owner's Cloudflare login); until then the Menu tab says so honestly and previews changes on that screen only. Offline tests: 146 checks (`node test.mjs`).

## Bundles, stock, sales performance, latest activity (2027-01-02)

- **Discounted bundles:** the admin builds a bundle in Menu from at least two menu items, names it in English and Slovak, and sets one discount (1–90%). Active bundles appear first in the shop and at the order point with their contents, regular price, discounted price and saving; guests can order them for pickup or at a table like any other item. The Worker recomputes the regular price and discount from the current component prices on every order and refuses a tampered price, an inactive bundle, custom options on bundle lines, or a quantity the component stock cannot cover. Bundle items are served in their standard form (whole bean; cezve-fine for Arabic Cardamom), and invoices flatten a bundle into its components with the discount allocated across them so each VAT rate stays correct. No bundle is seeded — the shelf stays empty until the admin creates the first one.
- **Stock per product:** Menu gains a Stock column (admin only; staff still switch availability, owner read-only). Blank means untracked, a number is tracked, and zero is sold out everywhere. Every order reserves tracked stock — combined across direct lines and bundle components — cancelling or deleting an active order returns it, reopening reserves it again, and overselling is refused by the server even if two guests check out at once. Guests only see a count when stock is low ("Only 3 left"); exact healthy counts stay in the dashboard.
- **Sales performance:** Reports opens with a weekly (last 7 days) / monthly (last 30 days) chart of completed sales — revenue, daily average, orders, change against the previous period, best day — above the existing period tables and CSV export. Admin/owner figures come from the full server history in Bratislava calendar days; staff see the device copy, labelled as such.
- **Latest activity:** the Orders board shows the newest operational events — orders placed, status moves, menu/stock changes, bundle created/updated/deleted, snapshots — with who did them and when. The log carries no guest names or contacts and is deleted after 90 days.
- **Activation:** these need the updated Worker (`2027-01-02-bundles-stock-activity`) deployed once with the owner's Cloudflare login (`npx wrangler deploy` from `assets/orders-server/`). The database migrates itself on first use (stock column, bundles and activity tables); existing prices, availability and orders are untouched, stock starts untracked and no bundle exists until the admin creates one. Until the deploy, the published site keeps selling the standard menu and the dashboard says the server update is pending instead of faking a save.

## Security audit (2027-01-02)

A 25-point pre-launch checklist was run over the site and the orders
server. Already in place: all secrets are Worker secrets (nothing
secret in this public repository — no `.env`, no QR codes, no private
files; a root `.gitignore` now also blocks them), prices/totals/roles
are decided on the server, SQL is parameterised, guest text is escaped
wherever it renders, CORS is the exact site origin, errors are generic,
the API returns the minimum (guest receipts carry no personal data,
reports carry no names), table links are HMAC-signed, nightly backups
run (last 14) with a downloadable copy, and everything is HTTPS
(GitHub Pages redirects and sends HSTS; the Worker answers HTTPS only).

Fixed by the audit: failed sign-in attempts (access keys and table
tokens) are now rate-limited per connection; the public `/health` and
`/` answers no longer disclose the version, key configuration or the
endpoint list (that moved behind admin/owner in System); API responses
gained CSP/HSTS/Permissions-Policy headers; non-JSON request bodies are
refused; control characters are stripped from guest text; the staff
session locks itself after 30 minutes without activity; orders cached
on a device (guest names/phones/emails) live in `sessionStorage` only
and any older `localStorage` copy is deleted; menu-file import checks
type, size and shape before applying; the page CSP also forbids frames
and workers and upgrades subresources to HTTPS.

Not applicable, by design: there are no customer accounts, so no user
passwords to hash, no password-reset links, no per-customer data
isolation (guests cannot read anything back; staff/admin/owner roles
are the isolation), no file uploads to the server (menu import is a
local JSON file, validated in the browser and again on publish), no
user files or signed download links (the backup and QR sheet are
key-gated), no AI API keys, and no third-party libraries to update
(vanilla JS; Google Fonts is the only external resource). Two-factor
authentication belongs to the accounts that hold the keys: enable it
on the owner's **GitHub** and **Cloudflare** accounts. Card payment is
not active yet; when Comgate goes live, its webhook signature, amount
and idempotency checks are already specified in
[`assets/orders-server/README.md`](assets/orders-server/README.md) and
the stub refuses everything until then. Both halves are live: the site
with this repository, and the Worker deployed 2027-01-02 (verified:
minimal `/health`, security headers, 415 on non-JSON bodies, 401
without a key). Future Worker changes deploy the same way —
`npx wrangler deploy` from `assets/orders-server/` with the owner's
Cloudflare login.

## Visual identity

The identity shows on the site as imagery — the ring-stain mark, the
packaging photography, the printed table cards. Its written details
(colours, typography, asset inventory) are kept with the owner's own
files, not in this public repository.

- **Background decoration (2027-01-02):** the coffee-ring stains sit at a
  middle setting — clearly visible and gently moving (larger rings and
  droplets drifting and turning, dashed orbit rings with a brass bead, a
  soft ease as the page scrolls), calmer than a first over-strong pass and
  clearer than the original faint one, without disturbing reading.
- **Phone version:** the same site scaled down with intent, not a
  different personality — type, cards and spacing a step smaller so more
  fits the screen, tap targets kept generous (bottom navigation, sticky
  cart pill, full-width cart drawer, bottom-sheet product details), and
  motion a touch shorter so it settles quickly under the thumb.
- **Phone photos (2027-01-02):** photos were not appearing on the
  owner's phone — each served photo was a large SVG wrapper (up to
  385 KB, ~4.2 MB for the set) that phone browsers struggled to fetch
  and decode. The embedded photos are now re-encoded at display size
  (product circles 720 px, hero 880 px, quality 76–80; the set is
  ~1.9 MB, largest file ~118 KB), every photo reference moved to
  `?v=8` so phones drop the old cached copies, images decode async,
  a failed photo retries once quietly, and scroll-reveal sections
  have a failsafe sweep so nothing can stay invisible if the
  intersection observer misses an entry. Desktop composition is
  unchanged.
- **Phone declutter (2027-01-02, phones only, desktop unchanged):** the
  announcement bar steps aside on phones (table mode still shows it),
  the header is solid so copy never clips half-visible underneath it,
  hero actions share one row, the arch and cards sit smaller with air
  around them, and View Cart is a compact centred pill above a slimmer
  bottom nav that tucks away while scrolling down and returns on
  scroll up, with bottom padding always reserving room for both.

**Before publishing:** menu items, prices and opening hours are a first draft — confirm them with the café's real details. No street address is shown yet, and card payment goes live only once the Comgate merchant account is approved and the payment endpoint above is set.
