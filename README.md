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

## Payment — Comgate (chosen 2027-01-01)

- **Provider:** Comgate, on its hosted payment page — the customer pays by card (Visa, Mastercard, Apple Pay) on Comgate's page, so card details never touch this site. Cash at pickup stays as the second option.
- **Status:** being activated. Until the Comgate merchant account is approved, the checkout shows card payment as "Being activated" (EN/SK) and cash at pickup is the available option; the banner and checkout note say the same, so nothing promises a payment that cannot yet be taken.
- **To go live:** creating a Comgate payment needs the merchant secret, which must stay on a server — never in this page. Once the account is approved, set `PAYMENT.createPaymentEndpoint` in `index.html` to the server endpoint that creates the payment; it receives the order as JSON and must answer with `{"redirectUrl":"https://…"}` pointing at Comgate. Filling in that one value flips the checkout copy to the live wording and makes "Pay via Comgate" redirect to Comgate.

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
