# AZZAM — Visual Identity

The complete visual identity of **AZZAM**, a coffee brand from Bratislava.
This file is the single source of truth for how the brand looks, moves and
speaks. The website (`../index.html`) is built directly from these rules;
when the site and this file disagree, fix one of them — never let them drift.

---

## 1. Brand idea

- **Name:** AZZAM (always set in capitals in the wordmark).
- **Descriptor:** Coffee, Bratislava.
- **Positioning:** a coffee *brand*, not an ordinary café — espresso blends
  and Arabic cardamom coffee, roasted in small batches, ordered ahead and
  picked up at the shop.
- **Character:** refined, classic, quiet luxury. Levantine coffee ritual
  (cezve, cardamom, the eight-pointed star) meeting Central-European
  restraint (pale emerald porcelain, deep green, brass, generous space).
- **Copy rule:** little text, chosen well. Short lines only — never
  over-explain, never shout. Elegance is the volume.

## 2. Logo

The logo is the **eight-pointed star** next to the wordmark.

- Star: an outlined eight-pointed star (two rotated squares' rhythm) with a
  solid dot at its centre, drawn with rounded line joins.
  - viewBox `0 0 64 64`
  - path: `M32 3l4.8 17.2L51 10l-10.2 14.2L58 29l-17.2 4.8L51 48l-14.2-10.2L32 55l-4.8-17.2L13 48l10.2-14.2L6 29l17.2-4.8L13 10l14.2 10.2z`
  - stroke width `2.2`, centre dot `r=3.2`. The star appears only as the
    logo (header lockup and favicon), never as scattered decoration.
- Wordmark: **AZZAM** in Cormorant Garamond 700, letter-spacing `0.22em`,
  deep green. Beneath it, the descriptor `COFFEE, BRATISLAVA` in Jost 600,
  `9.5px`, letter-spacing `0.42em`, uppercase, brass.
- Header lockup: star `40×40px` in brass, `13px` gap, wordmark `30px`.
  On hover the star rotates `45°` over `0.8s` — the only logo animation.
- Favicon (`asset-01.svg`): brass star outline (`#c9a45c`, stroke `2.4`) on a
  deep-green (`#0f3527`) rounded square (`rx=14`).
- Clear space: keep at least the height of the star empty around the lockup.
- Never: recolour the star outside the palette, stretch it, add shadows,
  outlines or effects, or set the wordmark in another typeface.

## 3. Colour palette

Pale emerald porcelain ground (green-grey, deliberately not cream or beige). Deep emerald green is the brand colour;
brass is the accent; wine is a rare, deliberate punctuation.

| Token | Hex | Role |
|---|---|---|
| `--ground` | `#eef2ec` | Page background, pale emerald porcelain |
| `--paper` | `#e2eae0` | Soft fills, text on green, photo circle backdrop |
| `--mist` | `#cfdccf` | Deeper pale green, inactive roast dots |
| `--green` | `#0f3527` | Primary brand colour: headings, buttons, header text, announcement/marquee bands, theme colour |
| `--green2` | `#174631` | Green hover / gradient partner |
| `--green-soft` | `#dbe6d8` | Pale green wash |
| `--brass` | `#96702f` | Accent: star mark, prices' details, focus ring |
| `--brass2` | `#c9a45c` | Light brass: rings, glows, cart count, marquee rules |
| `--wine` | `#6d1f2c` | Product badges only — use sparingly |
| `--ink` | `#18261e` | Body text |
| `--muted` | `#55645a` | Secondary text |
| `--faint` | `#7e8d80` | Captions, inactive labels |
| `--line` | `#c7d3c4` | Hairline borders |
| `--card` | `#ffffff` | Card surface |

Rules:

- Backgrounds are the pale emerald ground or paper; never cream or beige.
  Green appears as bands, buttons and type — never as a full dark page
  (that was the portfolio's world, not this brand's).
- Brass is jewellery, not paint: lines, the logo star, small labels.
  Headings are one solid colour. If brass covers a large area, it is wrong.
- Wine appears only on product badges (Bestseller / Signature / Coming soon).
- Text selection: green background, pale paper text.
- Shadows are green-tinted, never grey:
  - `--shadow: 0 24px 50px -22px rgba(15,53,39,.35)`
  - `--shadow-sm: 0 10px 28px -14px rgba(15,53,39,.3)`

## 4. Typography

Three typefaces, each with one job:

| Face | Weights | Job |
|---|---|---|
| **Cormorant Garamond** (serif) | 500, 600, 700 | Display: headings, wordmark, prices, marquee |
| **Jost** (sans) | 400, 500, 600 | Interface: body text, buttons, labels, navigation |
| **Amiri** (Arabic serif) | 400 | Arabic words only (e.g. قهوة) as a quiet signature |

- Headings: Cormorant Garamond 600, line-height `1.08`, deep green,
  one solid colour throughout. No italic accent word, no gradient text,
  no eyebrow/kicker line above a heading.
  - H1: `clamp(52px, 7vw, 92px)`
  - Section H2: `clamp(38px, 5vw, 58px)`
- Body: Jost, `16.5px`, line-height `1.65`, ink; secondary text in muted.
- Buttons/nav/labels: uppercase Jost 600, letter-spacing `0.14–0.18em`,
  `12.5–14px`.
- Fallbacks: Georgia for the serif, system sans for Jost.
- Languages: the site speaks **English and Slovak** (EN/SK switch in the
  header); Arabic appears only as brand flavour, never as UI.

## 5. Shape language

Two shapes carry the whole identity:

1. **The circle** — every product lives in a circle.
   - Product cards: photo fills a `1:1` circle completely
     (`border-radius:50%`, `object-fit:cover`, centred `50% 50%`), up to
     `334px` wide, pale paper backdrop, hairline inset ring, soft green shadow.
   - The product is **centred in the circle and fills it** — the photograph
     is composed for the circle (square source, subject in the middle),
     never a rectangular photo dropped into a round frame with dead space.
   - Category tiles (Coffee drinks / Fresh juices / Sodas / Coming soon)
     use the same circular treatment, up to `284px`, label below the circle.
   - Hero chip thumbnail and cart thumbnails: small circles, same rule.
   - On hover the photo inside the circle scales to `1.045` over `1.1s`;
     tiles also lift `-6px`.
2. **The arch** — hero and story imagery sits in an arch:
   `border-radius: 999px 999px 26px 26px`, aspect `4/5` (hero) or `4/4.6`
   (story split), wrapped by a thin brass ring offset `-16px`
   (`border-radius: 999px 999px 34px 34px`, brass2, 75% opacity).

Supporting shapes:

- Cards: `28px` radius, card surface, `1px` line border.
- Buttons, filters, badges, inputs: full pills (`999px` radius).
- Roast level: five `7px` dots, brass for filled, mist for empty.

## 6. Photography

- Warm, soft, editorial. Brass cezve, ceramic cups, coffee bags in AZZAM
  packaging (deep green / sand / brass), beans, pouring and tamping.
- Product shots are composed square with the product centred, so the circle
  crop is the composition — bags, drinks, juices and sodas alike.
- No stock-photo gloss, no people posing, no cluttered backgrounds, no
  text baked into images except the packaging itself.
- Coming-soon product photography is slightly desaturated (`saturate(.85)`)
  with a dashed-brass notify button — the future looks quieter than the now.

## 7. Layout

- Content column: max `1200px`, `28px` side padding.
- Sections breathe: `104px` top padding, section heads max `640px` wide
  with `56px` below.
- Header: sticky, ground colour at 88% with `16px` backdrop blur, `74px`
  bar, soft shadow once scrolled. Announcement band above it: green, pale
  uppercase text, brass highlight word, written as one plain sentence.
- Pages: **Home / Shop / Brew / Story**, smooth transitions between them
  (see Motion). The shop is clearly arranged by category with a photo,
  price and *Add to cart* on every product; checkout is pickup-from-shop
  with both payment options — online card and cash at pickup.
- Breakpoints: `1020px`, `900px`, `600px`. On phones the category circles
  sit in a two-by-two grid; nothing overflows horizontally, ever.

## 8. Motion

Movement is decoration with manners — smooth everywhere, never frantic,
never 3D. The background is alive but quiet.

- **Living background** (fixed, behind everything, pointer-events none):
  - Two soft radial glows — brass top-right, green bottom-left — drifting
    slowly (`26s` / `32s`, ease-in-out, alternate).
  - One dashed brass ring rotating counter-clockwise (`95s`).
- **Easing:** `--ease: cubic-bezier(.22,1,.36,1)` for almost everything;
  `--spring: cubic-bezier(.34,1.4,.4,1)` for small playful pops
  (cart count, nav dot, chip button).
- **Page transitions:** entering page fades up `26px` over `0.7s`;
  leaving page fades up `-14px` over `0.28s`. Language switch replays a
  gentler `0.55s` version. Scrolling is smooth (`scroll-behavior:smooth`,
  `118px` scroll padding for the sticky header).
- **Reveals:** elements fade up `34px` over `0.95s` when they enter,
  staggered with per-element delays.
- **Hero:** headline words rise one by one (`1s`, masked); the arch photo
  parallaxes gently; a circular rotating badge (`22s` spin) reads
  “Azzam Coffee — Bratislava —”; the product chip floats (`6s`).
- **Marquee:** green band, upright Cormorant phrases separated by short
  brass rules, `30s` linear loop, pauses on hover.
- **Micro-interactions:** buttons lift `-2px` with shadow, arrows slide
  `4px`; cards lift and deepen shadow; adding to cart flies the product
  circle to the cart button and pops the count badge.
- **Accessibility:** `prefers-reduced-motion` stills the background and
  transitions. Focus is always visible: `2px` brass outline, `3px` offset.

## 9. Components

- **Buttons:** pill, uppercase. Primary = green with pale text; brass =
  brass with white text; ghost = transparent green outline filling on
  hover; paper = for use on green bands.
- **Filters:** pill outline buttons; active = solid green, pale text.
- **Product card:** circle photo (badge pill centred at its top), name in
  serif, tasting notes in muted, roast dots for bags, grind choice for
  bags, price in serif, full-width add-to-cart pill.
- **Cart:** drawer from the side, circular thumbnails, pickup-only messaging,
  totals, then checkout with name/email and both payment options
  (online card / cash at pickup), ending in an order confirmation with
  order number and receipt. The checkout is a labelled demo until real
  payment is connected.
- **Announcement + marquee bands:** green with pale/brass — the brand's
  two dark moments per page, no more.

## 10. Voice

- Short, calm, confident. “Order ahead, pick up at the shop.” — not
  paragraphs of persuasion.
- Product names are plain and proud: Espresso Blend, Arabic Cardamom,
  Levant House Blend, Ethiopia Yirgacheffe, Brazil Cerrado, Evening Decaf.
- Tasting notes are three beats separated by commas:
  “Green cardamom, cocoa, dates”. Headlines are plain sentences, never
  dot-separated fragments.
- Slovak is a full equal language, not an afterthought translation.

## 11. Asset inventory

All imagery lives in this `assets/` folder as separate files, referenced
from `../index.html` — nothing inlined. The GitHub connector pushes UTF-8
text only, so photographs are stored as `.svg` files wrapping the original
JPEG at its exact dimensions; they render as the full photographs.

| File | What it is | Used for |
|---|---|---|
| `asset-01.svg` | Favicon — brass star on green | Browser tab |
| `asset-02.svg` | Brass chevron | Sort select arrow |
| `asset-03.svg` | Espresso Blend bag, brass cezve, cup | Hero arch, story |
| `asset-04.svg` | Espresso Blend bag (square, centred) | Hero chip, Espresso Blend product |
| `asset-05.svg` | Cappuccino | Coffee-drinks tile, Cappuccino product |
| `asset-06.svg` | Fresh orange juice | Juices tile, Orange Juice product |
| `asset-07.svg` | Coca-Cola can (square, centred) | Sodas tile, Coca-Cola product |
| `asset-08.svg` | Cold Brew Concentrate bottle (square) | Coming-soon tile + product |
| `asset-09.svg` | Arabic coffee poured from cezve | Feature, brew row, Arabic Coffee product |
| `asset-10.svg` | Freshly roasted beans | Story arch |
| `asset-11.svg` | Espresso cup with crema | Brew row, Espresso product |
| `asset-12.svg` | Tamping ground coffee | Brew row |
| `asset-13.svg` | Arabic Cardamom bag (square) | Arabic Cardamom product |
| `asset-14.svg` | Levant House Blend bag (square) | Levant House product |
| `asset-15.svg` | Ethiopia Yirgacheffe bag (square) | Ethiopia product |
| `asset-16.svg` | Brazil Cerrado bag (square) | Brazil product |
| `asset-17.svg` | Evening Decaf bag (square) | Evening Decaf product |
| `asset-18.svg` | Caffè Latte | Latte product |
| `asset-19.svg` | Iced Latte | Iced Latte product |
| `asset-20.svg` | Cold Brew | Cold Brew product |
| `asset-21.svg` | Affogato | Affogato product |
| `asset-22.svg` | Lemon & Mint | Lemon & Mint product |
| `asset-23.svg` | Pomegranate Juice | Pomegranate product |
| `asset-24.svg` | Mango Juice | Mango product |
| `asset-25.svg` | Pepsi can (square, centred) | Pepsi product |
| `asset-26.svg` | Sprite can (square, centred) | Sprite product |
| `asset-27.svg` | Fanta Orange can (square, centred) | Fanta product |
| `VISUAL-IDENTITY.md` | This file | The identity itself |

## 12. Do / Don't

**Do**

- Keep the pale emerald ground light, the green deep, the brass rare.
- Centre every product in its circle and let the photo fill the circle.
- Let the background move slowly; let pages glide.
- Write less. Headlines are plain sentences in one solid colour.

**Don't**

- No 3D models, no dark orange engineering look, no copying the portfolio.
- No rectangular product photos, no dead space inside circles, no
  over-cropped products.
- No cream or beige ground, no gradient or italic-accent headings, no
  eyebrow lines, no sparkle/star decoration, no three-card icon rows,
  no invented statistics, no heavy shadows, no clutter.
- No invented facts: product names, prices and hours stay drafts until the
  café confirms them; no street address is shown until it is real.

---

*AZZAM — Coffee, Bratislava. Identity as built in `index.html`;
update this file in the same commit as any visual change.*
