# Azzam Caffe — Bratislava

Coffee-brand website (EN/SK) with product photos, cart and checkout (card via Comgate or cash at pickup, pickup from the shop). Live at [ahdazzam.github.io/azzam-caffe](https://ahdazzam.github.io/azzam-caffe/).

Structure: `index.html` plus all images as separate files in `assets/`. No build step: serve the folder (GitHub Pages) so the asset paths resolve. The page references only the numbered served files `assets/asset-01.svg` … `assets/asset-33.svg` (SVG wrappers embedding the photo masters, which stay in the local working folder); see the asset inventory in the visual identity file before renaming anything.

## Menu

Home / Shop / Brew / Story, in English and Slovak. Shop categories: coffee bags, coffee drinks, **desserts**, fresh juices, sodas, and a coming-soon cold-brew concentrate. Order ahead, pick up at the shop in Bratislava — drinks are prepared when the customer arrives, desserts are baked fresh, bags are roasted to order.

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

## Table QR ordering + orders board (2027-01-01)

- **20 tables, one QR card each.** Every code opens the menu with the table attached — `https://ahdazzam.github.io/azzam-caffe/?table=N#/shop` (N = 1–20). The announcement bar and shop heading switch to "You are at Table N" (EN/SK, with a leave-table button), checkout drops the pickup-time picker and makes name/email/phone optional, payment becomes cash at the table or card via Comgate, and the confirmation receipt carries the table number. Pickup ordering is unchanged when no table is in the link.
- **Printable file:** [`assets/table-qr-codes.pdf`](assets/table-qr-codes.pdf) — 5 A4 pages, 4 cards per page, dashed cut line, ring-stain mark, `TABLE N · STÔL N`, bilingual scan line. Print at 100%. The same 20 cards live on the site at `#/tables` (footer: "Table QR codes") with a PDF download and a print-clean layout; the QR matrices are baked into `index.html` (33×33 packed bits) so the sheet needs no library or network. **If the site address ever changes, regenerate the PDF and the baked matrices** — the codes point at the GitHub Pages address above. Verified by decoding the printed page: each code resolves to its own table link. The PDF is written as plain ASCII (uncompressed vector drawing, standard fonts) so it pushes to GitHub through the same connector as the text files — keep it ASCII when regenerating, a binary/compressed PDF will not push.
- **Orders board:** `#/orders` (footer: "Orders (staff)") — newest first, New / Preparing / Ready counters, active/finished/all filter, table or pickup in large type, items with variants, note, customer phone (tap to call), payment and total. One button moves an order along (Start preparing → Mark ready → Served / Picked up), with cancel and clear-finished; a soft two-note chime sounds when a new order lands while the board is open (sound toggle included).
- **How an order reaches the shop:** live since 2027-01-01. `ORDERS.endpoint` in `index.html` is set to `https://azzam-orders.ahdazzam01.workers.dev/orders` — the orders server in [`assets/orders-server/`](assets/orders-server/README.md) (Cloudflare Worker + D1) deployed on the café owner's free Cloudflare account. Every confirmed order is POSTed to the Worker automatically; nothing is retyped and no WhatsApp/email step is needed in the normal flow.
- **Fully automatic:** guests' orders are validated, priced against the server's menu catalogue, and idempotent on retry, and the confirmation only says "on its way" after the server accepts; if sending ever fails, the guest gets a retry plus a WhatsApp/email fallback (WhatsApp if `ORDERS.whatsapp` is set to the shop number in international format, digits only, otherwise email to `ORDERS.email`), so no order is lost. The board polls every 10 seconds, chimes on new orders, and shows **Live**; status changes and clear-finished go through the server and roll back honestly if refused. Reading the board requires the **staff key** (Worker secret `STAFF_KEY`, already set on the deployed Worker — never committed to this repository — typed once into the board's Staff access panel, kept in `sessionStorage` only). Menu prices/ids live in both `PRODUCTS` (index.html) and the Worker's `MENU` — change both together and redeploy the Worker. The Comgate payment payload also carries `table` now.

## Payment — Comgate (chosen 2027-01-01)

- **Provider:** Comgate, on its hosted payment page — the customer pays by card (Visa, Mastercard, Apple Pay) on Comgate's page, so card details never touch this site. Cash at pickup stays as the second option.
- **Status:** being activated. Until the Comgate merchant account is approved, the checkout shows card payment as "Being activated" (EN/SK) and cash at pickup is the available option; the banner and checkout note say the same, so nothing promises a payment that cannot yet be taken.
- **To go live:** creating a Comgate payment needs the merchant secret, which must stay on a server — never in this page. The orders Worker already reserves `POST /payments/comgate` for this (currently a `501` stub; implementation steps in [`assets/orders-server/README.md`](assets/orders-server/README.md)). Once the account is approved and that route is implemented — order stored as pending payment, payment created server-side, order marked paid/new only after the verified webhook — set `PAYMENT.createPaymentEndpoint` in `index.html` to `https://azzam-orders.ahdazzam01.workers.dev/payments/comgate`; it receives the order as JSON and answers with `{"redirectUrl":"https://…"}` pointing at Comgate. Filling in that one value flips the checkout copy to the live wording and makes "Pay via Comgate" redirect to Comgate.

## Orders server — live (deployed 2027-01-01)

Chosen option: a small Cloudflare Worker + D1 database instead of WhatsApp, so orders arrive on the shop screen automatically and the same server can later create Comgate payments. The complete package — Worker API, database schema, Wrangler config, offline tests (37 checks, `node test.mjs`), and the deploy/redeploy guide — lives in [`assets/orders-server/`](assets/orders-server/README.md).

- **Live address:** `https://azzam-orders.ahdazzam01.workers.dev` (health check: [`/health`](https://azzam-orders.ahdazzam01.workers.dev/health)); the site posts orders to `https://azzam-orders.ahdazzam01.workers.dev/orders` via `ORDERS.endpoint` in `index.html`.
- **Staff key:** set as the Worker secret `STAFF_KEY` on Cloudflare; it is not in this repository or the website. On the shop screen, open `#/orders`, type it into **Staff access** once per tab.
- **Redeploying from this package:** `wrangler.toml` already carries the live D1 `database_id`, so `npx wrangler deploy` from `assets/orders-server/` redeploys against the same database (the staff key stays a Worker secret, untouched by deploys). Browser calls are accepted only from `https://ahdazzam.github.io` (`ALLOWED_ORIGINS`); add a custom domain there if the site moves.

## Visual identity

Full identity file: [`assets/VISUAL-IDENTITY.md`](assets/VISUAL-IDENTITY.md) — logo, palette, typography, shapes, photography, motion and the full asset inventory.

- **Mark:** an incomplete coffee ring stain — the trace a cup leaves on paper — thick and dark espresso brown (`#3b2314`) at the bottom of the ring, thinning, fading and breaking open near the top, with a small brass droplet. Wordmark `AZZAM` in Cormorant Garamond Bold; descriptor `COFFEE, BRATISLAVA` in letterspaced Jost.
- **Palette:** warm-cream ground (`#f7f0e3`, paper under a coffee cup), espresso brown carries the brand, roasted chestnut for signature moments, brass as a small accent only. Light mode only. (History: an earlier emerald identity with an eight-point star was replaced by this brown ring-stain identity on 2026-12-31; neither emerald nor the star appears anywhere in the current site or packaging.)
- **Product imagery:** every product photo is one full-bleed circle, subject centered, whole product visible.

### Packaging — three bag designs (250 g)

Exactly three designs, two blends per design, brown/cream tone varied per blend. Every bag carries `AZZAM`, `BRATISLAVA`, the blend name, tasting notes and `250g / WHOLE BEAN`.

| Design | Look | Blends |
|---|---|---|
| 01 · Matte Cream | Matte cream pouch, one very large ring stain in the upper half, `AZZAM` in large dark-brown serif capitals below | Espresso Blend (warm cream — also the hero/story bag), Ethiopia Yirgacheffe (honey cream, caramel-cinnamon ring) |
| 02 · Deep Espresso Brown | Deep dark-brown pouch, huge warm-cream ring stain cropped by the top and right edges, `AZZAM` printed vertically down the left side | Arabic Cardamom (roasted chestnut), Evening Decaf (near-black espresso brown) |
| 03 · Cream with Tide Line | Matte cream pouch, small ring stain up top, `AZZAM` in large dark-brown serif capitals, bottom quarter a dark-brown tide line with a wavy shoreline edge | Levant House Blend (roasted-chestnut tide), Brazil Cerrado (sand cream, chocolate-brown tide) |

**Before publishing:** menu items, prices and opening hours are a first draft — confirm them with the café's real details. No street address is shown yet, and card payment goes live only once the Comgate merchant account is approved and the payment endpoint above is set.
