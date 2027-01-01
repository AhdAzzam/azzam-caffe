# AZZAM — Visual Identity

**Brand:** AZZAM Coffee, Bratislava
**Idea:** Italian espresso discipline meets Arabic cardamom ritual.
**Tagline in use:** "Espresso discipline with an Arabic soul."
**Last updated:** 2027-01-01 (three access keys for the orders board — staff / admin / owner, see §7; orders server deployed and live earlier the same day — Cloudflare Worker + D1 at `azzam-orders.ahdazzam01.workers.dev`, `ORDERS.endpoint` set in `index.html`, orders reach the staff board automatically with a WhatsApp/email fallback only if sending fails; table QR ordering for 20 tables + staff orders board, desserts section and Comgate payment earlier the same day; identity unchanged)
**Source of truth:** the design tokens at the top of `index.html` (`:root`). If this file and the site ever disagree, the site tokens win and this file gets updated.

This file lives in `assets/` so it is saved to GitHub together with every image and icon the brand uses.

---

## 1. Logo & mark

- **Wordmark:** `AZZAM` in Cormorant Garamond Bold, letter-spacing `0.22em`, espresso brown `#3b2314` on light, warm paper `#f3e9d7` on dark.
- **Descriptor under the wordmark:** `COFFEE, BRATISLAVA` in Jost SemiBold, 9.5px, letter-spacing `0.42em`, uppercase, brass `#96702f`.
- **Mark (adopted 2026-12-31):** an **incomplete coffee ring stain** — the trace a cup leaves on paper. The ring is thick and dark at the bottom, thins and fades toward the top, and breaks open near the top; a small brass droplet sits outside it at lower right, with a fainter speck above. On light backgrounds the ring is espresso brown `#3b2314` with a brass `#a67c3d` droplet; on brown (footer) the ring is warm paper `#f3e9d7` with a light-brass `#c9a45c` droplet. Header size 44px (38px on phones), footer 48px; on hover in the header it lifts slightly. The outline is embedded as an SVG path (`#ring-mark` symbol in `index.html`, variable stroke width baked into the filled path, top fade via a luminance mask), so it renders identically everywhere and stays readable down to favicon size.
- **Why this mark:** the eight-point star was not accepted as the basis of the identity, and a trial of the Arabic letter ع in the logo was rejected as well. The ring stain won because it is literally coffee's own signature — no generic café symbol, no letterform — and it carries the espresso-brown colorway the owner chose from the color variants. The drifting background decoration became small ring stains and droplets to match (see §6). On 2026-12-31 the same mark replaced the star on all packaging photography, and later that day the owner chose the final packaging system: exactly the first three bag concepts proposed (a second set of three was shown and not taken) — 01 Matte Cream, 02 Deep Espresso Brown, 03 Cream with Tide Line — two blends per design, tones varied per blend (see §2). The hero/story bag is Concept 01.
- **Favicon / app icon:** the ring stain in espresso brown `#3b2314` with its brass droplet, centered on a warm-cream `#f7f0e3` rounded square (corner radius ≈ 22% of the side) — a stain on paper, readable at 16px. Files: `assets/favicon.svg` (master) and `assets/asset-01.svg` (served, cache-busted `?v=5`).
- **Clear space:** keep at least the height of the ring mark empty around the lockup. Never stretch it, close the gap at the top, even out the thickness, recolor outside the palette, or set the wordmark in another typeface. The imperfection is the identity.
- **Footer signature:** the wordmark set huge (up to 176px) as a brass outline only (`-webkit-text-stroke: 1px rgba(201,164,92,.45)`, transparent fill) on espresso brown.

## 2. Color palette

Warm cream ground — paper under a coffee cup; espresso brown carries the brand; brass is a small accent only; roasted chestnut is used sparingly for the signature/ritual moments.

| Token | Hex | Use |
|---|---|---|
| `--ground` | `#f7f0e3` | Page background, warm cream |
| `--paper` | `#f3e9d7` | Panels, text on brown, image backdrop |
| `--mist` | `#e3d2b8` | Soft fills, progress tracks, roast dots (off) |
| `--brown` | `#3b2314` | Primary brand color: headings, buttons, header/footer, marquee, ring-stain mark |
| `--brown2` | `#54331e` | Hover / secondary brown |
| `--brown-soft` | `#eadfc9` | Selected states, pickup & shipping info boxes |
| `--brass` | `#96702f` | Small accent only: droplet in the mark, some background stains, price labels, focus ring |
| `--brass2` | `#c9a45c` | Light brass on dark, badge fills, marquee rules |
| `--wine` | `#5c2a1a` | Roasted chestnut: signature banner background, product badges, errors |
| `--ink` | `#2b1a10` | Body text |
| `--muted` | `#6f5847` | Secondary text |
| `--faint` | `#8a6f5a` | Captions, uppercase micro-labels |
| `--line` | `#ddcbb0` | Hairline borders |
| `--card` | `#fffaf1` | Card surface, warm white |

Rules:

- The site is **light mode only** (`color-scheme: light`) on the warm-cream `--ground` — the paper the ring stain sits on. Espresso brown and roasted chestnut appear as full-bleed sections, never as the page background. No emerald/green anywhere — interface or packaging. The only green left in photography is natural: plant leaves and cardamom pods in editorial shots.
- Brass is a small accent, not a fill for large areas: the droplet, a few background stains, hairlines and micro-labels. One brass element per view is usually enough.
- Text on brown is warm paper `#f3e9d7`; secondary text on brown is `#e8d5b8` / `#cdb091`; brass on brown is always the light `--brass2`.

### Packaging system (coffee bags, 250 g) — adopted 2026-12-31

Three designs only, chosen by the owner from the first concept board (a second set of three was proposed and not taken); two blends share each design, with the brown/cream tone varied per blend so no two bags are identical. Every bag carries `AZZAM`, `BRATISLAVA`, the blend name, its tasting notes and `250g / WHOLE BEAN`, all readable in the circular product photo. No emerald, no star, anywhere on packaging.

- **01 · Matte Cream** — matte cream pouch dominated by one very large incomplete ring stain in the upper half (thick and dark at the bottom of the ring, fading and breaking open near the top), `AZZAM` in large dark-brown serif capitals below it, blend name and notes under, `250g` near the base.
- **02 · Deep Espresso Brown** — deep dark-brown pouch, one huge warm-cream ring stain cropped by the top and right edges, `AZZAM` printed vertically down the left side with vertical `BRATISLAVA` beside it, blend name and notes lower left, `250g` lower right.
- **03 · Cream with Tide Line** — matte cream pouch, small ring stain centered in the upper third, `AZZAM` in large dark-brown serif capitals, blend name below, and the bottom quarter filled by a dark-brown tide line with an irregular wavy shoreline edge carrying the notes and `250g` in cream.

| Blend | Design | Tone |
|---|---|---|
| Espresso Blend | 01 · Matte Cream | Warm cream, espresso-brown ring (also the hero/story bag) |
| Ethiopia Yirgacheffe | 01 · Matte Cream | Deeper honey cream, caramel-cinnamon ring |
| Arabic Cardamom | 02 · Deep Espresso Brown | Roasted chestnut |
| Evening Decaf | 02 · Deep Espresso Brown | Near-black espresso brown |
| Levant House Blend | 03 · Cream with Tide Line | Warm cream, roasted-chestnut tide |
| Brazil Cerrado | 03 · Cream with Tide Line | Deeper sand cream, chocolate-brown tide |
| Cold Brew Concentrate (coming soon) | — | Dark bottle, espresso-brown label, ring stain + gold wordmark |

## 3. Typography

| Role | Typeface | Notes |
|---|---|---|
| Display / headings | **Cormorant Garamond** 500–700 | Serif elegance; headlines are one solid colour, no italic accent word |
| UI / body | **Jost** 400–600 | Geometric sans; body 16.5px, line-height 1.65 |
| Arabic accents | **Amiri** | Only for short Arabic touches: قهوة عزام, the giant قهوة watermark in the roasted-chestnut banner |

Scale & habits:

- H1 `clamp(52px, 7vw, 92px)`, section H2 `clamp(38px, 5vw, 58px)`, card titles ≈ 30px, all Cormorant SemiBold, line-height ≈ 1.08, color `--brown`.
- Buttons and micro-labels: uppercase, letter-spacing `0.14–0.24em`.
- Prices in Cormorant Bold with a small uppercase unit under them (`12,90 €` / `250 g`). Euro format uses a comma decimal.
- Fallbacks: Georgia for serif, system sans for Jost.

## 4. Shapes & layout

- **The circle** is the product shape (see §5).
- **The arch** (`border-radius: 999px 999px 26px 26px`) frames hero and story photography, with a thin brass outline ring offset 16px outside it.
- Cards: radius 28px, 1px `--line` border, `--card` surface. Feature/banner/calculator blocks: radius 36px. Buttons, filters, chips, badges: fully rounded pills (999px).
- Content width 1200px, side padding 28px (20px on phones). Sections breathe: ≈104px top padding on desktop, 76px on mobile.
- Shadows are soft and brown-tinted, never grey/black: `0 24px 50px -22px rgba(59,35,20,.35)` (large), `0 10px 28px -14px rgba(59,35,20,.3)` (small).
- Grids: products 3-up → 2-up (≤1020px) → 1-up (≤600px); category tiles 5-up (drinks, desserts, juices, sodas, coming soon) → 3-up (≤1020px) → 2-up on phones with the last tile centered; on phones a floating espresso-brown bottom navigation bar replaces the top nav.

## 5. Imagery — the circle rule

**Every product and category image is a full circle: the photograph itself fills the entire circle from edge to edge, with the subject centered in it. Never a smaller rectangular picture sitting inside an empty circle, never a blurred filler behind a contained photo, never visible photo edges inside the circle.**

How it is implemented:

- The image fills the circle (`object-fit: cover`, `object-position: 50% 50%` unless a focal point is set) and is clipped by the circle. On hover the image scales gently to `1.045` inside the circle; the circle itself may lift.
- Scenic photos (coffee drinks, desserts, juices, espresso, cezve) are center-cropped by the circle. Dessert photos are square 840×840 masters, subject centered, so the whole piece (or pair) sits complete inside the circle. If the subject is off-center, a per-product focal point (`pos` in the product data, e.g. Arabic coffee `80% 50%`) keeps it in the middle of the circle.
- Plain-backdrop product shots (coffee bags, soda cans, the cold-brew bottle) use square versions (the `*-sq.jpg` masters in `assets/`, served as the numbered SVG wrappers listed in §9): the original studio backdrop is extended to a square so the whole product stays complete and centered while its own background fills the circle seamlessly. The original portrait files are kept next to them.
- The same full-bleed circle applies to the small round images: hero product chip, cart thumbnails, and the fly-to-cart animation.
- Badges (Bestseller / Signature / Arabic classic / Coming soon) sit as a small pale pill at the top center of the circle, roasted-chestnut text, uppercase, letter-spacing `0.24em`.
- Photography style: warm natural light, shallow depth, neutral studio backdrops for packaged goods, real café scenes for drinks. No cold blue light, no pure-white e-commerce cutouts except the soda cans' own backdrop.

Other imagery:

- Hero: arched photo of the Concept 01 matte-cream Espresso Blend bag (large ring stain) with brass cezve and cup against a deep espresso-brown wall and marble table (`assets/asset-03.svg`, master `brand-hero.jpg`) with living steam rising from the cup (see §6; steam overlay anchored at left 54% / top 34%, width 28%, height 30% to sit on this cup), a rotating circular text badge ("Azzam Coffee — Bratislava —"), and a floating product chip.
- Feature section: full-height cezve pouring photo beside espresso-brown copy.
- Brew cards and story use rectangular/arch photos — rectangles are for editorial photography, circles are for products.
- Desserts (added 2027-01-01): six items — Butter Croissant, Tiramisu, Basque Cheesecake and Viennese Apple Strudel (the European café classics), Pistachio Baklava ("Arabic classic" badge, also the desserts category-tile photo) and Date Ma'amoul (the two from home). Home shows three of them under "Something sweet with it" (croissant, tiramisu, baklava) with a "See all desserts" link into the shop's Desserts category; prices are the same unconfirmed draft as the rest of the menu.

## 6. Motion — the living background

The background is never static:

- Two large soft radial glows (brass top-right, espresso brown bottom-left) drift and breathe on 26s/32s alternate loops.
- A dashed brass ring rotates slowly (95s).
- **Background ring stains:** about twenty small incomplete ring stains and droplet clusters (roughly 18–48px) spread across the whole background in espresso brown with brass every third one, each drifting on its own path (±20–36px) and rotating a full turn on staggered 25–46s loops at soft opacity (about 0.17–0.26) with a gentle fade — the movement is clearly visible against the warm-cream ground, including on phones (14 of them there), yet stays calm and elegant, like faint traces of cups past, never sparkle noise.
- **Living steam:** the hero photo's cup carries an animated steam overlay — layered soft white wisps (blurred SVG strokes, `mix-blend-mode: screen`) rising, curling and fading in staggered 5–7s loops, anchored over the cup rim and moving with the photo's parallax. The photograph itself carries no steam (the original baked-in steam was removed from `brand-hero.jpg` / `asset-03.svg`), so the animated wisps are the only steam — never a frozen wisp under a moving one. Subtle and elegant, never a smoke effect.
- An espresso-brown marquee under the hero scrolls upright serif phrases separated by short brass rules, pausing on hover.
- Page changes fade/slide (0.7s), headline words rise one by one, sections reveal on scroll, product cards lift on hover, the add-to-cart image flies into the cart button, and the cart count pops. Brew guides and story values are editorial rows with hairline separators, not card grids.
- Easing: `--ease: cubic-bezier(.22,1,.36,1)` for most motion, `--spring: cubic-bezier(.34,1.4,.4,1)` for playful pops.
- `prefers-reduced-motion` disables animation and shows content immediately; the steam overlay is hidden entirely (the photograph has no steam of its own, so the cup simply sits still) and the background ring stains sit still. Motion must always be slow and elegant — nothing bounces hard or flashes.

## 7. Components

- **Primary button:** espresso-brown pill, warm-paper uppercase text; hover lightens to `--brown2` and lifts 2px; arrow slides right. Variants: brass, ghost (brown outline), paper (on dark).
- **Filters / grind options:** outline pills; selected = espresso-brown fill (filters) or `--brown-soft` with brown border (grind).
- **Product card:** white card, full-bleed circle photo, brass category label, serif name, muted tasting notes, roast dots (brass = on), price + brown pill add button.
- **Cart drawer:** pale ground panel sliding from the right, 3-step progress (Cart → Checkout → Done), brown-soft pickup box, round thumbnails, animated success ring.
- **Payment (Comgate, chosen 2027-01-01):** two choice pills — "Card via Comgate" (Visa, Mastercard, Apple Pay) and "Cash at pickup". Choosing card opens a pay panel in the brand's own materials: `--card` surface, 1px `--line` border, 18px radius, Cormorant heading "Secure payment by Comgate", a small brass uppercase status pill ("Being activated" until the merchant account is approved, then "Secure redirect"), muted explanation, and a hairline-topped methods line (`Visa · Mastercard · Apple Pay`). No Comgate logo, badge or brand color is used — the provider is named in type only, in EN and SK. The customer pays on Comgate's hosted page, so card details never touch this site; the merchant secret stays on a server and only the endpoint URL (`PAYMENT.createPaymentEndpoint` in `index.html`) is set here when activation completes. Until then cash at pickup is preselected, trying to pay by card shakes the panel with a roasted-chestnut attention outline, and the banner/checkout copy says card payment is being activated.
- **Announcement bar:** espresso-brown strip, warm-paper uppercase micro-type, brass highlight words: "Order ahead for **pickup at the shop** in Bratislava, roasted in small batches". In table mode (arriving from a table QR code, `?table=N#/shop`) the same strip reads "You are at **Table N** — order here and we will bring it to you" with a small outlined "✕ Leave table" pill; the shop heading, cart and checkout switch to table wording (no pickup-time picker, contact fields optional, "Cash at the table").
- **Table QR cards (20 tables):** the print identity of the café table. Each card: ring-stain mark, `AZZAM` in letterspaced Cormorant, `COFFEE, BRATISLAVA` descriptor, the QR code itself in espresso brown `#3b2314` on white (never pure black, never recolored — brown on white scans reliably), `TABLE N · STÔL N` in Cormorant Bold, then the bilingual scan line ("Scan to order — we bring it to your table" / "Naskenujte a objednajte — prinesieme vám to k stolu") and the site address in small muted type. Card ground is `--card` warm white inside a dashed cut line. Two forms, identical artwork: `_private/table-qr-codes.pdf` in the repository (5 A4 pages, 4 cards per page — the file to print; kept outside the served site, GitHub Pages does not serve `_private/`) and the `#/tables` page (same cards, print-clean), which stays locked until an admin or owner key is proved to the orders server — the codes are not in the page and the sheet is not linked from the site. Codes encode `https://ahdazzam.github.io/azzam-caffe/?table=N#/shop`; if the address changes, regenerate both. On the printed card the ring is drawn as a variable-width arc (thick at the bottom, gap near the top, brass droplet) approximating the master mark.
- **Orders board (`#/orders`, staff):** same materials as the shop — `--card` order cards, 26px radius, Cormorant for the table/pickup headline and totals. Status pills: New = roasted chestnut `--wine`, Preparing = brass, Ready = espresso brown, Done = `--mist` with brown text, Cancelled = outline only. New orders carry a chestnut border; finished ones fade to 62%. Counters are stat pills with a status dot. A live-state pill beside the counters reads **Live** / **This device** / **Key needed** / **Offline — retrying** (EN/SK), and the orders-access panel is a `--brown-soft` rounded block with a Cormorant heading — the endpoint is connected (live since 2027-01-01), so the panel shows and the pill reads **Key needed** until a key is typed in, then **Live**. The panel names the role the key belongs to (**Staff** / **Admin** / **Owner**, EN/SK), and the board only shows the controls that role may use: staff move orders forward; admin also sees **Cancel order** and **Clear finished**; the owner also sees **Move back** / **Reopen order** and **Delete order** (two taps to confirm) as small uppercase text buttons under the main advance button. No new colors, no provider branding.
- **Orders server (live, deployed 2027-01-01):** the backend is a small Cloudflare Worker + D1 database in `assets/orders-server/` (API, schema, Wrangler config, offline tests, deploy guide), deployed at `https://azzam-orders.ahdazzam01.workers.dev` with `ORDERS.endpoint` in `index.html` set to `https://azzam-orders.ahdazzam01.workers.dev/orders`. It carries no visual identity of its own — guests and staff only ever see this site. Confirmed orders go straight to the shop's board; the confirmation screen offers the one-tap WhatsApp/email send only as a fallback if sending ever fails, with a retry first. Board access is three Worker secrets — `STAFF_KEY` (see orders, move them forward), `ADMIN_KEY` (also cancel and clear finished) and `OWNER_KEY` (also move back / reopen and delete an order) — never in this repository or the page; the Worker reports the key's role and enforces it. The same Worker will later create Comgate payments server-side (`PAYMENT.createPaymentEndpoint` will become `https://azzam-orders.ahdazzam01.workers.dev/payments/comgate`), keeping the merchant secret off the website.
- **Icons:** thin-line (1.9 stroke) outline icons only — shopping bag, chevron (`assets/asset-02.svg`); the ring-stain logo mark is the one solid-fill exception. No emoji as icons, no sparkle glyphs; → is the only decorative glyph.

## 8. Voice & language

- The shop speaks **English and Slovak** (EN/SK switch in the header); product names stay in English where they are blend names, descriptions translate.
- Tone: calm, classic, confident. Short sentences. Ritual words (cezve, cardamom, small batches, sealed at its peak) over marketing hype.
- Service model stated everywhere: **order ahead, pick up at the shop in Bratislava**; drinks are prepared when the customer arrives and desserts are baked fresh; pay by card via Comgate (being activated — until then the copy says so plainly and offers cash) or cash at pickup.
- Arabic appears as a heritage accent (قهوة عزام), never as full UI text.

## 9. Asset inventory (`assets/`)

**The site references only the numbered files `asset-01.svg` … `asset-33.svg`** (with a `?v=` cache-bust). Those exact names are what exists in the GitHub repository (`AhdAzzam/azzam-caffe`) and on GitHub Pages — pointing `index.html` at the descriptive `.jpg` master names breaks every image on Pages with 404s (this happened on 2026-12-31). Each numbered file is an SVG wrapper embedding the master JPEG unchanged; the descriptive masters are kept alongside for editing, and a wrapper is regenerated from its master whenever a photo changes. Never rename the numbered files or revert references to master names without renaming on GitHub in the same change.

| Served file | Master | Subject |
| --- | --- | --- |
| `asset-01.svg` | `favicon.svg` | Favicon (brown ring stain on warm cream) |
| `asset-02.svg` | `chevron.svg` | Sort-select chevron |
| `asset-03.svg` | `brand-hero.jpg` | Hero / story arch photo |
| `asset-04.svg` | `bag-espresso-sq.jpg` | Espresso Blend bag |
| `asset-05.svg` | `drink-cappuccino.jpg` | Cappuccino |
| `asset-06.svg` | `juice-orange.jpg` | Orange juice |
| `asset-07.svg` | `soda-coke-sq.jpg` | Coca-Cola can |
| `asset-08.svg` | `soon-coldbrew-sq.jpg` | Coming-soon cold-brew bottle |
| `asset-09.svg` | `cezve.jpg` | Arabic coffee in cezve |
| `asset-10.svg` | `beans.jpg` | Roasted beans |
| `asset-11.svg` | `espresso.jpg` | Espresso cup |
| `asset-12.svg` | `tamping.jpg` | Tamping |
| `asset-13.svg` | `bag-arabic-sq.jpg` | Arabic Cardamom bag |
| `asset-14.svg` | `bag-levant-sq.jpg` | Levant House Blend bag |
| `asset-15.svg` | `bag-ethiopia-sq.jpg` | Ethiopia Yirgacheffe bag |
| `asset-16.svg` | `bag-brazil-sq.jpg` | Brazil Cerrado bag |
| `asset-17.svg` | `bag-decaf-sq.jpg` | Evening Decaf bag |
| `asset-18.svg` | `drink-latte.jpg` | Caffè latte |
| `asset-19.svg` | `drink-icedlatte.jpg` | Iced latte |
| `asset-20.svg` | `drink-coldbrew.jpg` | Cold brew |
| `asset-21.svg` | `drink-affogato.jpg` | Affogato |
| `asset-22.svg` | `juice-lemonmint.jpg` | Lemon-mint juice |
| `asset-23.svg` | `juice-pomegranate.jpg` | Pomegranate juice |
| `asset-24.svg` | `juice-mango.jpg` | Mango juice |
| `asset-25.svg` | `soda-pepsi-sq.jpg` | Pepsi can |
| `asset-26.svg` | `soda-sprite-sq.jpg` | Sprite can |
| `asset-27.svg` | `soda-fanta-sq.jpg` | Fanta can |
| `asset-28.svg` | `dessert-croissant.jpg` | Butter croissant |
| `asset-29.svg` | `dessert-tiramisu.jpg` | Tiramisu slice |
| `asset-30.svg` | `dessert-cheesecake.jpg` | Basque cheesecake slice |
| `asset-31.svg` | `dessert-strudel.jpg` | Viennese apple strudel slice |
| `asset-32.svg` | `dessert-baklava.jpg` | Pistachio baklava (also the desserts tile) |
| `asset-33.svg` | `dessert-maamoul.jpg` | Date ma'amoul |

Master naming: lowercase, hyphenated, prefixed by category (`bag-`, `drink-`, `dessert-`, `juice-`, `soda-`); plain-backdrop products also keep a `-sq` square master and the portrait original (`bag-*.jpg`, `soda-*.jpg`, `soon-coldbrew.jpg`). A new photo gets the next free `asset-NN.svg` number, added to this table and pushed to GitHub with the page change. `VISUAL-IDENTITY.md` is this file.

One deliberate exception to the numbered naming: `_private/table-qr-codes.pdf`, the printable sheet of the 20 table QR cards (see §7), kept in the repository under that descriptive name but outside the served site, so it is saved on GitHub without being downloadable from the website. The file is plain ASCII — uncompressed vector drawing with standard Type1 fonts (Times-Bold for the serif, Helvetica for the sans), Slovak diacritics as WinAnsi octal escapes — so it pushes through the GitHub connector like the text files; a binary/compressed PDF cannot. Keep it ASCII when regenerating.

A second exception: `assets/orders-server/` — the orders backend package (`worker.js`, `schema.sql`, `wrangler.toml`, `test.mjs`, `README.md`, `.dev.vars.example`, `.gitignore`), saved to GitHub with the site so the whole ordering system lives in one repository. It is not referenced by the page and GitHub Pages serving it as static files is harmless; it contains no secrets (the staff/admin/owner access keys and later the Comgate credentials are Worker secrets, never committed — `.dev.vars` is git-ignored). Menu prices/ids live in both `PRODUCTS` (`index.html`) and `MENU` (`worker.js`) — change both together.

## 10. Do / don't

- ✅ Full-bleed circle photos, subject centered, product complete.
- ✅ Warm-cream ground, espresso-brown structure, brass as a small accent, roasted chestnut for signature moments.
- ✅ Cormorant headlines in one solid colour, written as plain sentences; no eyebrow lines above them.
- ✅ Slow drifting background glows and ring, gentle reveals. Plentiful soft ring stains and droplets in brown and brass drifting and rotating across the whole background — the same mark as the logo, at whisper opacity; living steam over the hero cup, with no static steam baked into the photo.
- ❌ A rectangular photo floating inside an empty or blurred circle.
- ❌ Emerald/green interface colors (the old identity), pure white or grey page backgrounds, black shadows, cold/blue photography.
- ❌ New accent colors, gradient headings, large or fast sparkle/star decoration (the background stains stay soft brown/brass and move calmly, however many there are), three-card icon rows, invented statistics, emoji icons.
- ❌ Setting the wordmark in another font, closing the ring stain's gap, evening out its thickness, or recoloring it outside espresso brown / warm paper with its brass droplet.
- ❌ Payment-provider logos, badges or brand colors in the checkout, card fields on this site, or copy that presents Comgate card payment as live before the merchant account is approved and the payment endpoint is set.
