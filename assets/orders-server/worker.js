/**
 * AZZAM orders server — a single Cloudflare Worker backed by D1.
 *
 * What it does
 *   POST   /orders            Guest places an order (public, rate-limited,
 *                             validated, prices checked against the menu
 *                             catalogue below). Idempotent on the order id,
 *                             so a retry never creates a duplicate.
 *   GET    /orders            Order list, newest first (any access key;
 *                             the response names the key's role).
 *   POST   /orders/status     Move an order along. Forward moves need the
 *                             staff key, cancelling needs admin, moving
 *                             back / reopening needs the owner key.
 *   DELETE /orders/finished   Clear finished orders (admin key or higher).
 *   POST   /orders/delete     Delete one order outright (owner key only).
 *   GET    /admin/table-qr    The 20 table QR codes (admin key or
 *                             higher) — never shipped in the page.
 *   GET    /health            Liveness + database check.
 *   POST   /payments/comgate  Stub for now: answers 501 until the Comgate
 *                             merchant account exists. See README.md.
 *
 * Secrets (set with `wrangler secret put`, never commit them) — three
 * access keys, each a long random value typed once into the #/orders
 * page, sent as `Authorization: Bearer <key>` and kept by the page in
 * sessionStorage only. A higher key can do everything a lower one can:
 *   STAFF_KEY   Day-to-day board: see orders, move them forward.
 *   ADMIN_KEY   Staff, plus cancel orders, clear finished ones, and
 *               see/print the table QR sheet.
 *   OWNER_KEY   Admin, plus move an order back / reopen it and delete
 *               an order outright — fixing mistakes.
 *
 * Vars (wrangler.toml):
 *   ALLOWED_ORIGINS  Comma-separated site origins allowed to call this API,
 *                    e.g. "https://ahdazzam.github.io".
 *
 * IMPORTANT — menu prices live in two places: PRODUCTS in ../../index.html
 * and MENU below. When a price or product changes on the site, change it
 * here too and redeploy, otherwise orders with the new price are rejected
 * (the site then offers the WhatsApp/email fallback, so no order is lost).
 */

const MAX_BODY_BYTES = 32 * 1024;
const MAX_ITEMS = 50;
const MAX_TOTAL_QTY = 200;
const TABLES = 20;
const STATUSES = ["new", "preparing", "ready", "done", "cancelled"];
/* Forward = the normal flow (staff). Cancelling an active order is
   admin. Back = undoing a tap / reopening a finished order (owner). */
const FORWARD = { new: "preparing", preparing: "ready", ready: "done" };
const BACK = { preparing: "new", ready: "preparing", done: "ready", cancelled: "new" };
const ACTIVE = ["new", "preparing", "ready"];

/* Access-key hierarchy: a higher role can do everything below it. */
const ROLE_LEVEL = { staff: 1, admin: 2, owner: 3 };
const ROLE_SECRETS = [["owner", "OWNER_KEY"], ["admin", "ADMIN_KEY"], ["staff", "STAFF_KEY"]];

/* Table QR codes: module matrices (33x33, packed bits, base64) for the
   ?table=N links, one per table. They live here, not in the page, and
   are only served to an admin/owner key (GET /admin/table-qr) so the
   public site never shows the sheet. Regenerate if the site address
   ever changes; the printable PDF is kept in the repository under
   _private/, which the site does not serve. */
const TABLE_QR = {
  1: "/gafP8EXk1Bupwnrt19XNdut07LsFCxFB/qqqv4BUjgAvg/TPny0XJt74GmazB1l3ee6Egnf4L37nByRk5TBeU/M6tB62N7efptE33M+l7mcz+BsyQ3fSNvLForfOH1hOm2Ok/lA+QB2HkV/k+pq0FJT8euqQo/F1N7Gfus4qMEEDTic/rBTkQA=",
  2: "/kafP8EXk1Burwnrt1pXNdut07LsFCxFB/qqqv4BYjgAvg/TPnyUXJtJ4Gma1ZFl3e+2kgnd4b37nNrxk5TieU/M68B62N7efptnxnI+jzWcj+wuSQ3cyYvLFoifOH0jKm2OkvlA+QB2HkV/i+pq0FoT8euowo/F1J7GfusYqMEEDTic/qBTkQA=",
  3: "/gafP8EXk1Burwnrt1ZXNduvU7LsFGxFB/qqqv4BcjgAvh/TPni0XJtq4GmaxZFl3e46EgnezX37nNjRk5TDSU/My8B62N7efptl1nI+hj1cz+liqQ3ewBvLFg7/OH1DCm2Os/lA+QB0HkV/mmpq0FrT8euqAo/F1A7Gfus4qMEEPTic/qBTkQA=",
  4: "/safP8FaJZBunGRLt15XNdujZWrsE0HxB/qqqv4BxOMAt3JlpbyUXJtXxrL3ZjTTBoO6EgnYSqaWK/sHSPihWU/MfhsXbjZIpfbU3vO+gKLxOT200mBsTQvLFN2Sjqay8QA4kulA+QB7qMY/uYfqEFYT8eul9F+t1zNwpus4qMEEm+Px/s3lSgA=",
  5: "/gafP8E3k1Bupwnrt1JXNdusU7LsFGxFB/qqqv4BYjgAvg/TPji0XJtZ8GmazRll3eI2kgnewL37nJyRk5SAaU/M6sB62Nr+fptWzvO+nzFcz+Vu6Q3eRJvLFoifOH1gCm2Os+lA+QBUHkV/k2pq0FbT8euqgo/F1M7GfusYqMEEHTic/qBTkQA=",
  6: "/safP8FaJZBulGRLt1dXNduh5WrsEwHxB/qqqv4B5OMAt2JlpbiUXJtGxrL3b7jTBoo6EgnZZ2aWKz9HSPijaU/MXwsXbjZIpfb11/K+kSYxOTS6smBtxcvLFFmyjqaQwQA4sulA+QB5qMY/sAfqEF6T8eultF+t1+Nwpus4qMEEq+Px/t3lSgA=",
  7: "/gafP8E3k1Burwnrt1tXNduu07LsFCxFB/qqqv4BQjgAvh/TPjy0XJtI8GmaxJVl3eu2kgnf7X37nFjRk5SCWU/My9B62Nr+fpt3x/K+jrWcz+xgiQ3fzFvLFgy/OH1COm2Ok+lA+QBWHkV/mupq0F5T8euqwo/F1B7GfusYqMEELTic/rBTkQA=",
  8: "/kafP8EHk1Butwnrt1dXNduu07LsFOxFB/qqqv4BcjgAvg/TPniUXJtJ+Gma1R1l3eK0EgnfZL37nF7Rk5TASU/My8B62J7cfJtlxvM+jzGcj+RiqQ3cZAvLFsi/OH0DCm2Os+lA+QB2HkV/kmpq0F4T8euqQo/F1Z7Gfut4qMEEHTic/qBTkQA=",
  9: "/gafP8EHk1Butwnrt1tXNdusU7LsFKxFB/qqqv4BYjgAvh/TPny0XJtq+GmaxR1l3eM4kgncSH37nFzxk5TheU/M68B62J7cfJtn1vM+hjlcz+EuSQ3ebZvLFk7fOH1jKm2OkulA+QB0HkV/g+pq0F7T8euogo/F1Q7GfutYqMEELTic/qBTkQA=",
  10: "/mrfP8Eko1BuroHrt1sKNduuebLsFiAFB/qqqv4BIQgAvm7TPiQqXJtXn+ma36Cl3en/OgnfqGn7nYpHs5Savm/MTpVq2M4gXptbg+s+lzwUz+H2443c4w/bFthZOH0DJX2Nk9xQ+QBNPkV/nXNq0FhfseuraA/F1duGfusGqMEETiic/s9DkQA=",
  11: "/urfP8FJFZBulexLt1MKNdujT2rsEc2xB/qqqv4Bl9MAtwNlpaQKXJtKuTL3bQkTBoHzOgnbA7KWKqmxaPj6jm/M2l4HbiaWhfbKkms+gKO5eTSqmOBtyh/bFE10jqaQzhA7ksxQ+QBCiMY/v57qEFCf8eumPt+t16YwpusmqMEEyPPx/qL1SgA=",
  12: "/mrfP8Eko1BuroHrt18KNduuebLsFuAFB/qqqv4BIQgAvm7TPmQqXJtlh+ma3yyl3ez7ugnfpSn7nUwHs5T4rm/MboVq2IoiXptbmms+lzTUz+V6I43cS8/bFtwZOH1BNX2NssxQ+QBvPkV/lPJq0FBfseutKA/F1EuGfusGqMEEfiic/t9DkQA=",
  13: "/mrfP8Eko1BuroHrt1cKNduu+bLsFmAFB/qqqv4BIQgAvm7TPmQKXJtVl+ma1qil3eT3ugneqCn7nQpHs5SYnm/MTpVq2I4iXptKi+s+ljAUz+2wg43dYt/bFppZOH1gBX2Ns9xQ+QBNPkV/jXJq0Fif8eutyA/F1VuGfusmqMEETiic/t9DkQA=",
  14: "/urfP8FJFZBuhexLt1sKNdujz2rsEQ2xB/qqqv4Bt9MAtwNlpeQKXJtpsTL3bIkTBoz5ugnZinKWKmnxaPj5vm/M2l4HbiK0hfbbims+iCP5eTnquOBuS5/bFE80jqaQ/hA7k8xQ+QBCiMY/pp5qEFifseuiHt+t16YwputmqMEE6PPx/rL1SgA=",
  15: "/mrfP8Eko1BuvoHrt1MKNduu+bLsFuAFB/qqqv4BAQgAvm7TPmQqXJt0l+ma3iCl3eT1ugndIan7nUoHs5SZjm/MTpVq2MoCXptKm+s+n7xUz+y2w43fYo/bFtoZOH0DFX2NktxQ+QBNPkV/hHPq0FBf8euvSA/F1duGfutGqMEEbiic/t9DkQA=",
  16: "/mrfP8Eko1BuvoHrt18KNduuebLsFqAFB/qqqv4BAQgAvm7TPiQKXJt2n+ma1yil3en9OgncIen7ncoHs5Sbrm/MTpVq2IoAXptbk+s+nrBUz+Dwo43e41/bFpgZOH1gNX2NstxQ+QBNPkV/lHLq0FCfseup6A/F1VuGfutmqMEEbiic/s9DkQA=",
  17: "/twEP8FHLVBut6Vrt0t79duv3SLsEa49B/qqqv4AjzAAn8pBS7hbm4cPq3vT/SKdPmcqV78GotEYEKjV+rCKWXO9Shcj/AA4vRVR793l8Yx3QdyoSqlODVOq0kwQHO955vO13nqL/IBMsEW/pNZqkFQuMfuoLJ+N18W+numdxXcE0BB//uvR2AA=",
  18: "/lwEP8FEIVBupoHrt1d79dumebLsECglB/qqqv4BkwAAgu7TZ3x7m4c2h+ma1ayFX+Ik178EK+HbHYxns5TIeXO9b5Vq2MYi3JNi/t3l5bC0Tek0A43cKYOq0lo5OH1jp3Wt32qL/IBvvkV/nHNq0EiucfunqA/F0gOm/umdxXcE7CC8/t9DkQA=",
  19: "/twEP8FHLVBur6Vrt0979duv3SLsES49B/qqqv4AnzAAn8pBS/xbm4cPs3vT/a6dPmoo178GKtEYEO61+rCoSXO9axcj/EQ6vRVz713l6IS3QdVs6qlNAJOq0o4wHO9a9vO13nqL/IBOskW/rNfqkFBuMfuubJ+N1pW+num9xXcE0BB//vvR2AA=",
  20: "/irfP8Eko1BupoHrt14KNduuebLsFiAFB/qqqv4BEQgAvm7TPiQKXJtln+maxiyl3eHzugndqWn7nUwns5S5vm/MT4Vq2M4gXpt4muo+j7AUj+20Y43fYl/bFtoZOH1BNX2NktxQ+QBNPkV/hXNq0FAfseup6A/F1ZuGfusmqMEETiic/t9DkQA=",
};


/* Menu catalogue: id -> { price (EUR), kind, name {en, sk} }.
   Mirrors PRODUCTS in index.html (draft prices, to be confirmed).
   The coming-soon cold-brew concentrate is deliberately absent: it
   cannot be ordered until it launches. */
const MENU = {
  espresso:      { price: 12.90, kind: "bag",     name: { en: "Espresso Blend",        sk: "Espresso Blend" } },
  arabic:        { price: 13.90, kind: "bag",     name: { en: "Arabic Cardamom",       sk: "Arabská s kardamónom" } },
  levant:        { price: 11.90, kind: "bag",     name: { en: "Levant House Blend",    sk: "Levant House Blend" } },
  ethiopia:      { price: 14.90, kind: "bag",     name: { en: "Ethiopia Yirgacheffe",  sk: "Etiópia Yirgacheffe" } },
  brazil:        { price: 12.50, kind: "bag",     name: { en: "Brazil Cerrado",        sk: "Brazília Cerrado" } },
  decaf:         { price: 12.90, kind: "bag",     name: { en: "Evening Decaf",         sk: "Večerná bezkofeínová" } },
  "d-espresso":  { price: 2.20,  kind: "drink",   name: { en: "Espresso",              sk: "Espresso" } },
  "d-arabic":    { price: 3.50,  kind: "drink",   name: { en: "Arabic Coffee",         sk: "Arabská káva" } },
  "d-cappuccino":{ price: 3.40,  kind: "drink",   name: { en: "Cappuccino",            sk: "Cappuccino" } },
  "d-latte":     { price: 3.90,  kind: "drink",   name: { en: "Caffè Latte",           sk: "Caffè Latte" } },
  "d-icedlatte": { price: 4.20,  kind: "drink",   name: { en: "Iced Latte",            sk: "Ľadové latte" } },
  "d-coldbrew":  { price: 4.50,  kind: "drink",   name: { en: "Cold Brew",             sk: "Cold Brew" } },
  "d-affogato":  { price: 4.90,  kind: "drink",   name: { en: "Affogato",              sk: "Affogato" } },
  "x-croissant": { price: 2.90,  kind: "dessert", name: { en: "Butter Croissant",      sk: "Maslový croissant" } },
  "x-tiramisu":  { price: 4.90,  kind: "dessert", name: { en: "Tiramisu",              sk: "Tiramisu" } },
  "x-cheesecake":{ price: 4.90,  kind: "dessert", name: { en: "Basque Cheesecake",     sk: "Baskický cheesecake" } },
  "x-strudel":   { price: 3.90,  kind: "dessert", name: { en: "Viennese Apple Strudel",sk: "Viedenská jablková štrúdľa" } },
  "x-baklava":   { price: 4.50,  kind: "dessert", name: { en: "Pistachio Baklava",     sk: "Pistáciová baklava" } },
  "x-maamoul":   { price: 3.50,  kind: "dessert", name: { en: "Date Ma'amoul",         sk: "Datľový ma'amoul" } },
  "j-orange":    { price: 3.90,  kind: "juice",   name: { en: "Fresh Orange Juice",    sk: "Čerstvá pomarančová šťava" } },
  "j-lemonmint": { price: 3.90,  kind: "juice",   name: { en: "Lemon & Mint",          sk: "Citrón a mäta" } },
  "j-pomegranate":{ price: 4.50, kind: "juice",   name: { en: "Pomegranate Juice",     sk: "Granátová šťava" } },
  "j-mango":     { price: 4.50,  kind: "juice",   name: { en: "Mango Juice",           sk: "Mangová šťava" } },
  "s-coke":      { price: 1.90,  kind: "soda",    name: { en: "Coca-Cola",             sk: "Coca-Cola" } },
  "s-pepsi":     { price: 1.90,  kind: "soda",    name: { en: "Pepsi",                 sk: "Pepsi" } },
  "s-sprite":    { price: 1.90,  kind: "soda",    name: { en: "Sprite",                sk: "Sprite" } },
  "s-fanta":     { price: 1.90,  kind: "soda",    name: { en: "Fanta Orange",          sk: "Fanta pomaranč" } },
};

/* Customisation options per product, mirroring optionsFor() in index.html.
   Only the listed keys/values are accepted; anything else is rejected. */
const OPT = {
  milk:     ["regular", "oat", "lactoseFree"],
  sugarStd: ["sugarNone", "sugarLess", "sugarNormal"],
  sugarAr:  ["sugarNormal", "sugarLess", "sugarNone", "sugarSweet"],
  sugarJu:  ["sugarNormal", "sugarLess", "sugarNone"],
  shot:     ["no", "yes"],
  size:     ["sizeRegular", "sizeLarge"],
  ice:      ["iceNormal", "iceLess", "iceNone"],
  warm:     ["warmNo", "warmYes"],
  cardamom: ["no", "yes"],
  serve:    ["serveIceLemon", "serveIce", "servePlain"],
};
const OPTIONS = {
  "d-espresso":  { shot: OPT.shot },
  "d-arabic":    { sugar: OPT.sugarAr, cardamom: OPT.cardamom },
  "d-cappuccino":{ milk: OPT.milk, sugar: OPT.sugarStd, shot: OPT.shot },
  "d-latte":     { milk: OPT.milk, sugar: OPT.sugarStd, shot: OPT.shot, size: OPT.size },
  "d-icedlatte": { milk: OPT.milk, sugar: OPT.sugarStd, shot: OPT.shot, size: OPT.size, ice: OPT.ice },
  "d-coldbrew":  { shot: OPT.shot, size: OPT.size, ice: OPT.ice },
  "d-affogato":  { shot: OPT.shot },
  "x-croissant": { warm: OPT.warm },
  "x-strudel":   { warm: OPT.warm },
  "x-baklava":   { warm: OPT.warm },
  "x-maamoul":   { warm: OPT.warm },
  "j-orange":    { ice: OPT.ice, size: OPT.size },
  "j-lemonmint": { sugar: OPT.sugarJu, ice: OPT.ice },
  "j-pomegranate":{ ice: OPT.ice, size: OPT.size },
  "j-mango":     { ice: OPT.ice, size: OPT.size },
  "s-coke":      { serve: OPT.serve },
  "s-pepsi":     { serve: OPT.serve },
  "s-sprite":    { serve: OPT.serve },
  "s-fanta":     { serve: OPT.serve },
};
const GRINDS = ["whole", "espresso", "cezve"];

/* Paid extras, mirroring the deltas in optionsFor() in index.html. */
function optionDelta(product, options) {
  let d = 0;
  if (options.milk === "oat") d += 0.50;
  if (options.milk === "lactoseFree") d += 0.30;
  if (options.shot === "yes") d += 0.80;
  if (options.cardamom === "yes") d += 0.30;
  if (options.size === "sizeLarge") d += product.kind === "juice" ? 0.90 : 0.80;
  return d;
}

class HttpError extends Error {
  constructor(status, code, message, required) {
    super(message || code);
    this.status = status;
    this.code = code;
    if (required) this.required = required;
  }
}

const round2 = (n) => Math.round(n * 100) / 100;

function corsOrigin(request, env) {
  const origin = request.headers.get("Origin");
  if (!origin) return null; /* curl / server-to-server: no CORS needed */
  const allowed = String(env.ALLOWED_ORIGINS || "https://ahdazzam.github.io")
    .split(",").map((s) => s.trim()).filter(Boolean);
  return allowed.includes(origin) || allowed.includes("*") ? origin : false;
}

function json(data, status, origin) {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Vary": "Origin",
  };
  if (origin) headers["Access-Control-Allow-Origin"] = origin;
  return new Response(JSON.stringify(data), { status: status || 200, headers });
}

function preflight(origin) {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin",
    },
  });
}

async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

function keysConfigured(env) {
  return {
    staff: !!env.STAFF_KEY,
    admin: !!env.ADMIN_KEY,
    owner: !!env.OWNER_KEY,
  };
}

/* Which role does the presented key belong to? Constant-time comparison
   against every configured secret, highest role first (so if two secrets
   were ever set to the same value, the higher role wins). Returns null
   for a missing or wrong key. */
async function accessRole(request, env) {
  const match = /^Bearer\s+(.+)$/i.exec(request.headers.get("Authorization") || "");
  if (!match) return null;
  const given = await sha256(match[1].trim());
  let role = null;
  for (const [name, secret] of ROLE_SECRETS) {
    if (!env[secret]) continue;
    const expected = await sha256(env[secret]);
    let diff = 0;
    for (let i = 0; i < given.length; i++) diff |= given[i] ^ expected[i];
    if (diff === 0 && !role) role = name;
  }
  return role;
}

/* Require at least `minRole`. Fails closed when no key secret is set at
   all; a valid but too-low key gets 403 insufficient_role (with the role
   that would be needed), never a misleading "wrong key". */
async function requireRole(request, env, minRole) {
  const configured = keysConfigured(env);
  if (!configured.staff && !configured.admin && !configured.owner) {
    throw new HttpError(503, "server_not_configured",
      "No access-key secret (STAFF_KEY / ADMIN_KEY / OWNER_KEY) is set on the Worker.");
  }
  const role = await accessRole(request, env);
  if (!role) {
    throw new HttpError(401, "access_key_required", "A valid staff, admin or owner key is required.");
  }
  if (ROLE_LEVEL[role] < ROLE_LEVEL[minRole]) {
    throw new HttpError(403, "insufficient_role",
      "This needs the " + minRole + " key or higher.", minRole);
  }
  return role;
}

function requireDb(env) {
  if (!env.DB) throw new HttpError(503, "server_not_configured", "D1 binding DB is missing.");
  return env.DB;
}

async function readJson(request) {
  const declared = Number(request.headers.get("Content-Length") || 0);
  if (declared > MAX_BODY_BYTES) throw new HttpError(413, "body_too_large", "Request body is too large.");
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) {
    throw new HttpError(413, "body_too_large", "Request body is too large.");
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "invalid_json", "Request body must be JSON.");
  }
}

function cleanString(value, max, field) {
  if (value == null) return "";
  if (typeof value !== "string") throw new HttpError(400, "invalid_order", field + " must be a string.");
  const v = value.trim();
  if (v.length > max) throw new HttpError(400, "invalid_order", field + " is too long.");
  return v;
}

function validateItem(raw, lang) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new HttpError(400, "invalid_order", "Each item must be an object.");
  }
  const product = MENU[raw.id];
  if (!product) throw new HttpError(400, "unknown_item", "Unknown item: " + String(raw.id || ""));
  const qty = raw.qty;
  if (!Number.isInteger(qty) || qty < 1 || qty > 99) {
    throw new HttpError(400, "invalid_order", "Item quantity must be between 1 and 99.");
  }
  const options = raw.options == null ? {} : raw.options;
  if (typeof options !== "object" || Array.isArray(options)) {
    throw new HttpError(400, "invalid_order", "Item options must be an object.");
  }
  const allowed = OPTIONS[raw.id] || {};
  const cleanOptions = {};
  for (const [key, value] of Object.entries(options)) {
    if (!allowed[key] || !allowed[key].includes(value)) {
      throw new HttpError(400, "invalid_option", "Option " + key + "=" + String(value) + " is not offered for " + raw.id + ".");
    }
    cleanOptions[key] = value;
  }
  let grind = "std";
  if (product.kind === "bag") {
    grind = raw.grind || "whole";
    if (!GRINDS.includes(grind)) throw new HttpError(400, "invalid_option", "Unknown grind: " + String(grind));
  }
  const price = round2(product.price + optionDelta(product, cleanOptions));
  if (raw.price != null && (typeof raw.price !== "number" || Math.abs(raw.price - price) > 0.02)) {
    throw new HttpError(400, "price_mismatch",
      "Price for " + raw.id + " does not match the menu. The site and server catalogues may be out of sync.");
  }
  return {
    id: raw.id,
    name: product.name[lang] || product.name.en,
    variant: cleanString(raw.variant, 200, "variant"),
    grind,
    options: cleanOptions,
    qty,
    price,
  };
}

/* Validate and normalise a guest order. The server is authoritative for
   the order number, timestamp, item names, prices and total. */
function validateOrder(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new HttpError(400, "invalid_order", "Order must be a JSON object.");
  }
  const lang = input.lang === "sk" ? "sk" : "en";

  let id = cleanString(input.id, 80, "id");
  if (id && !/^[A-Za-z0-9_-]{16,80}$/.test(id)) {
    throw new HttpError(400, "invalid_order", "Order id has an unexpected format.");
  }
  if (!id) id = "o" + crypto.randomUUID().replace(/-/g, "");

  let table = null;
  if (input.table != null) {
    if (!Number.isInteger(input.table) || input.table < 1 || input.table > TABLES) {
      throw new HttpError(400, "invalid_order", "Table must be between 1 and " + TABLES + ".");
    }
    table = input.table;
  }

  const name = cleanString(input.name, 80, "name");
  const email = cleanString(input.email, 120, "email");
  const phone = cleanString(input.phone, 32, "phone");
  const note = cleanString(input.note, 500, "note");
  const pickup = table ? null : cleanString(input.pickup, 80, "pickup") || null;
  const pickupMode = table ? "table" : cleanString(input.pickupMode, 20, "pickupMode") || "asap";
  if (!table && !["asap", "30", "60", "custom"].includes(pickupMode)) {
    throw new HttpError(400, "invalid_order", "Unknown pickup mode.");
  }

  /* Pickup orders need contact details; at a table the guest is already
     here, so they stay optional — but validated when provided. */
  if (!table && name.length < 2) throw new HttpError(400, "invalid_order", "Name is required for pickup.");
  if ((email || !table) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpError(400, "invalid_order", "A valid email is required.");
  }
  const digits = phone.replace(/\D/g, "");
  if ((phone || !table) && (digits.length < 9 || digits.length > 15 || !/^\+?[0-9\s\-()]+$/.test(phone))) {
    throw new HttpError(400, "invalid_order", "A valid phone number is required.");
  }

  /* Card orders are created by the Comgate flow after payment is verified,
     never through this public endpoint — so nobody can fake a paid order. */
  const payMethod = input.payMethod || "cod";
  if (payMethod !== "cod") {
    throw new HttpError(400, "invalid_order", "Only cash orders are accepted here; card payment goes through Comgate.");
  }

  if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > MAX_ITEMS) {
    throw new HttpError(400, "invalid_order", "Order must contain between 1 and " + MAX_ITEMS + " items.");
  }
  const items = input.items.map((raw) => validateItem(raw, lang));
  const totalQty = items.reduce((sum, it) => sum + it.qty, 0);
  if (totalQty > MAX_TOTAL_QTY) throw new HttpError(400, "invalid_order", "Order quantity is too large.");

  const subtotal = round2(items.reduce((sum, it) => sum + it.price * it.qty, 0));
  const delivery = 0; /* pickup and table service are free */
  const total = round2(subtotal + delivery);
  if (input.total != null && (typeof input.total !== "number" || Math.abs(input.total - total) > 0.02)) {
    throw new HttpError(400, "total_mismatch",
      "Order total does not match the menu. The site and server catalogues may be out of sync.");
  }

  const ts = Date.now();
  const no = "AZ-" + ts.toString(36).toUpperCase().slice(-4) +
    Math.floor(Math.random() * 1296).toString(36).toUpperCase().padStart(2, "0");

  return {
    id, no, ts, status: "new", lang, table, name, email, phone, note,
    pickup, pickupMode, items, subtotal, delivery, total,
    deliveryMethod: table ? "table" : "pickup", payMethod,
  };
}

function rowToOrder(row) {
  let items = [];
  try { items = JSON.parse(row.items_json || "[]"); } catch { items = []; }
  return {
    id: row.id, no: row.no, ts: row.ts, status: row.status, lang: row.lang,
    table: row.table_no, name: row.name, email: row.email, phone: row.phone,
    note: row.note, pickup: row.pickup, pickupMode: row.pickup_mode,
    items, subtotal: row.subtotal, delivery: row.delivery, total: row.total,
    deliveryMethod: row.delivery_method, payMethod: row.pay_method,
  };
}

async function getOrder(db, id) {
  const row = await db.prepare("SELECT * FROM orders WHERE id = ?").bind(id).first();
  return row ? rowToOrder(row) : null;
}

async function createOrder(request, env, origin) {
  const db = requireDb(env);
  const configured = keysConfigured(env);
  if (!configured.staff && !configured.admin && !configured.owner) {
    /* Fail closed: without any access key nobody could read the order
       back, so the site falls back to WhatsApp/email instead of losing it. */
    throw new HttpError(503, "server_not_configured",
      "No access-key secret (STAFF_KEY / ADMIN_KEY / OWNER_KEY) is set on the Worker.");
  }
  if (env.ORDER_RATE_LIMITER) {
    const ip = request.headers.get("CF-Connecting-IP") ||
      (request.headers.get("X-Forwarded-For") || "").split(",")[0].trim() || "unknown";
    try {
      const { success } = await env.ORDER_RATE_LIMITER.limit({ key: ip });
      if (!success) throw new HttpError(429, "rate_limited", "Too many orders from this connection. Please wait a minute.");
    } catch (err) {
      if (err instanceof HttpError) throw err;
      /* A limiter hiccup must not block real orders. */
    }
  }
  const order = validateOrder(await readJson(request));
  const result = await db.prepare(
    "INSERT INTO orders (id, no, ts, status, lang, table_no, name, email, phone, note, pickup, pickup_mode, items_json, subtotal, delivery, total, delivery_method, pay_method) " +
    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING"
  ).bind(
    order.id, order.no, order.ts, order.status, order.lang, order.table,
    order.name, order.email, order.phone, order.note, order.pickup, order.pickupMode,
    JSON.stringify(order.items), order.subtotal, order.delivery, order.total,
    order.deliveryMethod, order.payMethod
  ).run();
  const stored = await getOrder(db, order.id);
  const inserted = !!(result && result.meta && result.meta.changes);
  /* Minimal receipt only — never echo name/email/phone/note back to an
     unauthenticated caller, including on the idempotent-retry path. */
  const receipt = stored || order;
  return json({
    ok: true, duplicate: !inserted,
    order: { id: receipt.id, no: receipt.no, ts: receipt.ts, status: receipt.status, total: receipt.total },
  }, inserted ? 201 : 200, origin);
}

async function listOrders(request, env, origin) {
  const role = await requireRole(request, env, "staff");
  const db = requireDb(env);
  const url = new URL(request.url);
  let limit = Number(url.searchParams.get("limit") || 200);
  if (!Number.isInteger(limit) || limit < 1) limit = 200;
  limit = Math.min(limit, 200);
  const { results } = await db.prepare("SELECT * FROM orders ORDER BY ts DESC LIMIT ?").bind(limit).all();
  /* `role` tells the board which controls to show for this key. */
  return json({ ok: true, role, orders: (results || []).map(rowToOrder) }, 200, origin);
}

async function updateStatus(request, env, origin) {
  const role = await requireRole(request, env, "staff");
  const db = requireDb(env);
  const body = await readJson(request);
  const id = cleanString(body && body.id, 80, "id");
  const status = body && body.status;
  if (!id || !STATUSES.includes(status)) {
    throw new HttpError(400, "invalid_status", "Body must be {\"id\": ..., \"status\": one of " + STATUSES.join(", ") + "}.");
  }
  const current = await getOrder(db, id);
  if (!current) throw new HttpError(404, "order_not_found", "No such order.");
  if (current.status === status) return json({ ok: true, role, order: current }, 200, origin);
  /* What kind of move is this, and whose key may make it? */
  let needed = null;
  if (FORWARD[current.status] === status) needed = "staff";
  else if (status === "cancelled" && ACTIVE.includes(current.status)) needed = "admin";
  else if (BACK[current.status] === status) needed = "owner";
  if (!needed) {
    throw new HttpError(409, "invalid_transition",
      "Order is " + current.status + " and cannot become " + status + ".");
  }
  if (ROLE_LEVEL[role] < ROLE_LEVEL[needed]) {
    throw new HttpError(403, "insufficient_role",
      "This needs the " + needed + " key or higher.", needed);
  }
  const result = await db.prepare(
    "UPDATE orders SET status = ?, updated_at = datetime('now') WHERE id = ? AND status = ?"
  ).bind(status, id, current.status).run();
  if (!result || !result.meta || !result.meta.changes) {
    throw new HttpError(409, "invalid_transition", "Order changed in the meantime; refresh the board.");
  }
  return json({ ok: true, role, order: await getOrder(db, id) }, 200, origin);
}

async function clearFinished(request, env, origin) {
  const role = await requireRole(request, env, "admin");
  const db = requireDb(env);
  const result = await db.prepare("DELETE FROM orders WHERE status IN ('done', 'cancelled')").run();
  return json({ ok: true, role, deleted: (result && result.meta && result.meta.changes) || 0 }, 200, origin);
}

/* Owner only: remove one order outright (a test order, a duplicate).
   POST rather than DELETE-with-body so every client can send the id. */
async function deleteOrder(request, env, origin) {
  const role = await requireRole(request, env, "owner");
  const db = requireDb(env);
  const body = await readJson(request);
  const id = cleanString(body && body.id, 80, "id");
  if (!id) throw new HttpError(400, "invalid_order", "Body must be {\"id\": ...}.");
  const result = await db.prepare("DELETE FROM orders WHERE id = ?").bind(id).run();
  if (!result || !result.meta || !result.meta.changes) {
    throw new HttpError(404, "order_not_found", "No such order.");
  }
  return json({ ok: true, role, deleted: 1 }, 200, origin);
}

/* The table QR sheet: admin/owner only. The matrices are not in the
   page, so this is the only way the site can show the codes. */
async function tableQr(request, env, origin) {
  const role = await requireRole(request, env, "admin");
  return json({ ok: true, role, tables: TABLE_QR }, 200, origin);
}

async function health(env, origin) {
  const db = requireDb(env);
  await db.prepare("SELECT 1 AS ok").first();
  const configured = keysConfigured(env);
  return json({
    ok: true,
    service: "azzam-orders",
    staffKeyConfigured: configured.staff,
    keysConfigured: configured,
    time: new Date().toISOString(),
  }, 200, origin);
}

export default {
  async fetch(request, env) {
    const origin = corsOrigin(request, env);
    try {
      if (origin === false) {
        throw new HttpError(403, "origin_not_allowed", "This origin may not call the orders API.");
      }
      const url = new URL(request.url);
      const path = url.pathname.replace(/\/+$/, "") || "/";
      const method = request.method.toUpperCase();

      if (method === "OPTIONS") {
        if (!origin) throw new HttpError(403, "origin_not_allowed", "This origin may not call the orders API.");
        return preflight(origin);
      }
      if (path === "/" && method === "GET") {
        return json({ ok: true, service: "azzam-orders", endpoints: ["/health", "/orders", "/orders/status", "/orders/finished", "/orders/delete", "/admin/table-qr", "/payments/comgate"] }, 200, origin);
      }
      if (path === "/health" && method === "GET") return await health(env, origin);
      if (path === "/orders" && method === "POST") return await createOrder(request, env, origin);
      if (path === "/orders" && method === "GET") return await listOrders(request, env, origin);
      if (path === "/orders/status" && method === "POST") return await updateStatus(request, env, origin);
      if (path === "/orders/finished" && method === "DELETE") return await clearFinished(request, env, origin);
      if (path === "/orders/delete" && method === "POST") return await deleteOrder(request, env, origin);
      if (path === "/admin/table-qr" && method === "GET") return await tableQr(request, env, origin);
      if ((path === "/payments/comgate" || path === "/payments/comgate/webhook") && method === "POST") {
        /* Comgate stub: implemented once the merchant account is approved.
           It will create the order as pending payment, create the Comgate
           payment with the merchant secret (Worker secret, never in the
           page), answer {"redirectUrl": ...}, and only mark the order
           paid/new after verifying Comgate's webhook. Until then the site
           keeps PAYMENT.createPaymentEndpoint empty. */
        return json({ ok: false, error: "comgate_not_configured", message: "Card payment via Comgate is being activated." }, 501, origin);
      }
      const known = ["/", "/health", "/orders", "/orders/status", "/orders/finished", "/orders/delete", "/admin/table-qr", "/payments/comgate", "/payments/comgate/webhook"];
      if (known.includes(path)) throw new HttpError(405, "method_not_allowed", method + " is not allowed here.");
      throw new HttpError(404, "not_found", "No such endpoint.");
    } catch (err) {
      if (err instanceof HttpError) {
        const body = { ok: false, error: err.code, message: err.message };
        if (err.required) body.required = err.required;
        return json(body, err.status, origin || null);
      }
      console.error("azzam-orders error", err);
      return json({ ok: false, error: "internal_error", message: "Something went wrong on the orders server." }, 500, origin || null);
    }
  },

  /* Nightly tidy-up (cron in wrangler.toml): finished orders are kept
     30 days, anything at all 90 days — names/phones/emails included. */
  async scheduled(event, env, ctx) {
    if (!env.DB) return;
    const now = Date.now();
    const finishedBefore = now - 30 * 24 * 60 * 60 * 1000;
    const anythingBefore = now - 90 * 24 * 60 * 60 * 1000;
    ctx.waitUntil((async () => {
      await env.DB.prepare("DELETE FROM orders WHERE status IN ('done', 'cancelled') AND ts < ?")
        .bind(finishedBefore).run();
      await env.DB.prepare("DELETE FROM orders WHERE ts < ?").bind(anythingBefore).run();
    })());
  },
};
