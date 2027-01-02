/**
 * AZZAM orders server — a single Cloudflare Worker backed by D1.
 *
 * What it does
 *   POST   /orders            Guest places an order (public, rate-limited,
 *                             validated, prices checked against the menu
 *                             catalogue below). Idempotent on the order id,
 *                             so a retry never creates a duplicate. With a
 *                             valid access key it is instead a staff order
 *                             from the order point (counter / table taken
 *                             by staff): no table token, no guest contact
 *                             details, cash or card-at-the-terminal.
 *   GET    /orders            Order list, newest first (any access key;
 *                             the response names the key's role).
 *   POST   /orders/status     Move an order along. Forward moves need the
 *                             staff or admin key; cancelling, moving back
 *                             and reopening need the admin key.
 *   DELETE /orders/finished   Clear finished orders (admin key).
 *   POST   /orders/delete     Delete one order outright (admin key).
 *   GET    /admin/table-qr    The 20 table QR codes (admin or owner key)
 *                             — never shipped in the page.
 *   GET    /table/verify      Check a table link's signed token before
 *                             the site enters table mode.
 *   GET    /menu              Public menu overrides (price / availability /
 *                             low stock) and active discounted bundles.
 *   POST   /admin/menu        Publish menu overrides. Admin: price +
 *                             availability + stock. Staff: availability
 *                             only. Owner is read-only and refused.
 *   GET    /admin/catalog     Exact stock + every bundle, including
 *                             inactive ones (staff/admin/owner read).
 *   POST   /admin/bundles     Create/update a discounted bundle (admin).
 *   POST   /admin/bundles/delete
 *                             Delete a bundle (admin).
 *   GET    /admin/activity    Latest operational activity for the
 *                             dashboard (staff/admin/owner, no guest PII).
 *   GET    /admin/reports     Sales aggregate for a period (admin/owner):
 *                             daily revenue, totals, top products,
 *                             by source and payment. No guest names.
 *   GET    /admin/backup      Full JSON backup: orders + menu (admin/owner).
 *   POST   /admin/backup/run  Create a server snapshot now (admin).
 *   GET    /admin/system      Counts, last order, snapshots (admin/owner).
 *   GET    /health            Liveness + database check only. Version
 *                             and key configuration are admin/owner
 *                             data (GET /admin/system), never public.
 *   POST   /payments/comgate  Stub for now: answers 501 until the Comgate
 *                             merchant account exists. See README.md.
 *
 * Secrets (set with `wrangler secret put`, never commit them) — three
 * access keys, each a long random value typed once into the #/orders
 * page, sent as `Authorization: Bearer <key>` and kept by the page in
 * sessionStorage only:
 *   STAFF_KEY   Day-to-day board: see orders, move them forward, take
 *               orders at the order point.
 *   ADMIN_KEY   Full access to everything: staff work, plus cancel
 *               orders, clear finished ones, move an order back /
 *               reopen it, delete an order outright, and see/print the
 *               table QR sheet.
 *   OWNER_KEY   Read-only: sees everything (orders, table QR sheet) but
 *               cannot change anything — every write is refused.
 *   TABLE_TOKEN_SECRET
 *               Signs each table QR link (?table=N&t=<token>). Without
 *               a valid token the server refuses table orders, so the
 *               codes cannot be recreated from public code or guessed
 *               from the table number. Rotating it invalidates every
 *               printed card — reprint the sheet after a rotation.
 *
 * Vars (wrangler.toml):
 *   ALLOWED_ORIGINS  Comma-separated site origins allowed to call this API,
 *                    e.g. "https://ahdazzam.github.io".
 *
 * Menu prices: MENU below is the standard catalogue. Day-to-day price,
 * availability and stock changes are published from the staff Menu
 * dashboard into menu_overrides and override MENU here and on the site
 * (GET /menu) — no redeploy needed. Discounted bundles are created by
 * the admin in the same dashboard and stored in the bundles table; the
 * server recomputes every bundle price from its components and discount
 * on each order, reserves tracked stock, and refuses overselling.
 * Adding a brand-new product still means editing PRODUCTS in
 * ../../index.html and MENU below together. The nightly cron also
 * snapshots orders + catalogue into the backups table (last 14 kept)
 * next to the retention tidy-up.
 */

const MAX_BODY_BYTES = 32 * 1024;
const MAX_ITEMS = 50;
const MAX_TOTAL_QTY = 200;
const TABLES = 20;
const VERSION = "2027-01-02-bundles-stock-activity";
const LOW_STOCK = 5;
const PUBLIC_STOCK_CAP = 10;
/* The coming-soon item can be switched on/off from the dashboard but has
   no price until it launches and joins MENU. */
const SOON_IDS = ["soon-coldbrew"];
const STATUSES = ["new", "preparing", "ready", "done", "cancelled"];
/* Forward = the normal flow (staff or admin). Cancelling, back =
   undoing a tap / reopening a finished order: admin only. The owner
   key is read-only and may make none of these moves. */
const FORWARD = { new: "preparing", preparing: "ready", ready: "done" };
const BACK = { preparing: "new", ready: "preparing", done: "ready", cancelled: "new" };
const ACTIVE = ["new", "preparing", "ready"];

/* Who may do what. Admin has full access; staff run the day; owner
   sees everything and changes nothing, so owner appears only in the
   read lists. If two secrets were ever set to the same value, the
   first match in ROLE_SECRETS wins (admin before owner before staff). */
const ROLE_SECRETS = [["admin", "ADMIN_KEY"], ["owner", "OWNER_KEY"], ["staff", "STAFF_KEY"]];
const READ_ROLES = ["staff", "admin", "owner"];
const ACT_ROLES = ["staff", "admin"];

/* Table QR codes are generated here, on the server — the matrices are
   not stored in this file, the page, or the repository, and
   GET /admin/table-qr only answers an admin/owner key. Each code
   carries an unguessable token signed with TABLE_TOKEN_SECRET
   (?table=N&t=<token>); the server verifies it before accepting a
   table order, so knowing the table number or this code is not
   enough to recreate a working card. Byte mode, version 5 (37x37),
   error correction M, mask chosen by the standard penalty rules;
   output is the packed-bits base64 the sheet renders. If the site
   address ever changes, change TABLE_QR_BASE and redeploy. */
const TABLE_QR_BASE = "https://ahdazzam.github.io/azzam-caffe/?table=";
const GF_EXP = new Array(512), GF_LOG = new Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  GF_EXP[i] = x; GF_LOG[x] = i;
  x <<= 1; if (x & 0x100) x ^= 0x11d;
}
for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
const gfMul = (a, b) => (a === 0 || b === 0) ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
function rsEcc(data, eccLen) {
  let gen = [1];
  for (let i = 0; i < eccLen; i++) {
    const next = new Array(gen.length + 1).fill(0);
    gen.forEach((c, j) => { next[j] ^= c; next[j + 1] ^= gfMul(c, GF_EXP[i]); });
    gen = next;
  }
  const res = new Array(eccLen).fill(0);
  for (const b of data) {
    const factor = b ^ res.shift(); res.push(0);
    for (let i = 0; i < eccLen; i++) res[i] ^= gfMul(gen[i + 1], factor);
  }
  return res;
}
function tableQrMatrix(n, token) {
  const bytes = new TextEncoder().encode(TABLE_QR_BASE + n + "&t=" + token + "#/shop");
  let bits = "0100" + bytes.length.toString(2).padStart(8, "0");
  for (const b of bytes) bits += b.toString(2).padStart(8, "0");
  const cap = 86 * 8; /* version 5-M: 86 data codewords, 2 blocks, 24 ECC each */
  bits += "0".repeat(Math.min(4, cap - bits.length));
  while (bits.length % 8) bits += "0";
  if (bits.length + 8 <= cap) bits += "00000000"; /* matches the printed cards */
  for (let i = 0; bits.length < cap; i++) bits += i % 2 ? "00010001" : "11101100";
  const cw = [];
  for (let i = 0; i < cap; i += 8) cw.push(parseInt(bits.slice(i, i + 8), 2));
  const blocks = [cw.slice(0, 43), cw.slice(43)];
  const eccs = blocks.map((b) => rsEcc(b, 24));
  const final = [];
  for (let i = 0; i < 43; i++) final.push(blocks[0][i], blocks[1][i]);
  for (let i = 0; i < 24; i++) final.push(eccs[0][i], eccs[1][i]);
  const fbits = final.map((b) => b.toString(2).padStart(8, "0")).join("") + "0000000";
  const N = 37;
  const maskFlip = [
    (r, c) => (r + c) % 2 === 0,
    (r) => r % 2 === 0,
    (r, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2 + (r * c) % 3) === 0,
    (r, c) => (((r * c) % 2 + (r * c) % 3) % 2) === 0,
    (r, c) => (((r + c) % 2 + (r * c) % 3) % 2) === 0,
  ];
  function build(mask) {
    const m = Array.from({ length: N }, () => new Array(N).fill(null));
    const finder = (r0, c0) => {
      for (let dr = -1; dr < 8; dr++) for (let dc = -1; dc < 8; dc++) {
        const r = r0 + dr, c = c0 + dc;
        if (r < 0 || r >= N || c < 0 || c >= N) continue;
        m[r][c] = ((dr >= 0 && dr <= 6 && (dc === 0 || dc === 6)) ||
                   (dc >= 0 && dc <= 6 && (dr === 0 || dr === 6)) ||
                   (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4)) ? 1 : 0;
      }
    };
    finder(0, 0); finder(0, N - 7); finder(N - 7, 0);
    for (let i = 8; i < N - 8; i++) { m[6][i] = i % 2 ? 0 : 1; m[i][6] = i % 2 ? 0 : 1; }
    for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++)
      m[30 + dr][30 + dc] = Math.max(Math.abs(dr), Math.abs(dc)) === 1 ? 0 : 1;
    for (let i = 0; i < 9; i++) {
      if (m[8][i] === null) m[8][i] = 0;
      if (m[i][8] === null) m[i][8] = 0;
    }
    for (let i = 0; i < 8; i++) { m[8][N - 1 - i] = 0; m[N - 1 - i][8] = 0; }
    let idx = 0, upward = true;
    for (let col = N - 1; col > 0; col -= 2) {
      if (col === 6) col -= 1;
      for (let k = 0; k < N; k++) {
        const r = upward ? N - 1 - k : k;
        for (const c of [col, col - 1]) {
          if (m[r][c] !== null) continue;
          const bit = idx < fbits.length ? fbits.charCodeAt(idx) - 48 : 0;
          idx++;
          m[r][c] = bit ^ (maskFlip[mask](r, c) ? 1 : 0);
        }
      }
      upward = !upward;
    }
    /* Format information: ECC level M (00) + mask. */
    const fmt = mask;
    let rem = fmt;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ (((rem >> 9) & 1) * 0x537);
    const fb = (((fmt << 10) | rem) ^ 0x5412).toString(2).padStart(15, "0");
    const pos1 = [[8,0],[8,1],[8,2],[8,3],[8,4],[8,5],[8,7],[8,8],[7,8],[5,8],[4,8],[3,8],[2,8],[1,8],[0,8]];
    const pos2 = [[N-1,8],[N-2,8],[N-3,8],[N-4,8],[N-5,8],[N-6,8],[N-7,8],[8,N-8],[8,N-7],[8,N-6],[8,N-5],[8,N-4],[8,N-3],[8,N-2],[8,N-1]];
    pos1.forEach(([r, c], i) => { m[r][c] = fb.charCodeAt(i) - 48; });
    pos2.forEach(([r, c], i) => { m[r][c] = fb.charCodeAt(i) - 48; });
    m[N - 8][8] = 1; /* dark module */
    return m;
  }
  /* Standard mask penalty evaluation; the lowest score wins, as on the
     printed cards. */
  function penalty(m) {
    let score = 0;
    const lines = [];
    for (let r = 0; r < N; r++) lines.push(m[r]);
    for (let c = 0; c < N; c++) lines.push(m.map((row) => row[c]));
    for (const line of lines) {
      let run = 1;
      for (let i = 1; i <= N; i++) {
        if (i < N && line[i] === line[i - 1]) run++;
        else { if (run >= 5) score += 3 + (run - 5); run = 1; }
      }
      const s = line.join("");
      for (let i = 0; i + 11 <= N; i++) {
        const w = s.slice(i, i + 11);
        if (w === "10111010000" || w === "00001011101") score += 40;
      }
    }
    for (let r = 0; r < N - 1; r++) for (let c = 0; c < N - 1; c++)
      if (m[r][c] === m[r][c + 1] && m[r][c] === m[r + 1][c] && m[r][c] === m[r + 1][c + 1]) score += 3;
    let dark = 0;
    for (const row of m) for (const v of row) dark += v;
    const k = Math.ceil(Math.abs(dark * 20 - N * N * 10) / (N * N)) - 1;
    if (k > 0) score += k * 10;
    return score;
  }
  let best = null, bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const m = build(mask), s = penalty(m);
    if (s < bestScore) { bestScore = s; best = m; }
  }
  let packed = "";
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) packed += best[r][c];
  while (packed.length % 8) packed += "0";
  let bin = "";
  for (let i = 0; i < packed.length; i += 8)
    bin += String.fromCharCode(parseInt(packed.slice(i, i + 8), 2));
  return btoa(bin);
}
/* Signed table tokens: HMAC-SHA256 over the table number, truncated
   to 16 base64url characters (96 bits — unguessable, and verification
   is constant-time). The secret lives only in Worker secret storage. */
async function signTableToken(env, n) {
  const key = await crypto.subtle.importKey("raw",
    new TextEncoder().encode(env.TABLE_TOKEN_SECRET),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key,
    new TextEncoder().encode("azzam-table:" + n));
  let bin = "";
  new Uint8Array(sig).forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "").slice(0, 16);
}
function requireTableSecret(env) {
  if (!env.TABLE_TOKEN_SECRET) {
    throw new HttpError(503, "server_not_configured",
      "Table ordering is not configured on the server yet.");
  }
}
async function requireTableToken(request, env, n, token) {
  requireTableSecret(env);
  const expected = await signTableToken(env, n);
  const given = typeof token === "string" ? token : "";
  let diff = given.length ^ expected.length;
  for (let i = 0; i < expected.length; i++)
    diff |= (given.charCodeAt(i) || 0) ^ expected.charCodeAt(i);
  if (diff !== 0) {
    await limitFailedAuth(request, env);
    throw new HttpError(403, "invalid_table_link",
      "This table link is not valid. Scan the card on the table, or order for pickup.");
  }
}
let tableQrCache = null;
async function tableQrCodes(env) {
  requireTableSecret(env);
  if (!tableQrCache) {
    tableQrCache = {};
    for (let n = 1; n <= TABLES; n++)
      tableQrCache[n] = tableQrMatrix(n, await signTableToken(env, n));
  }
  return tableQrCache;
}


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
  /* Explicit origins only — never a wildcard: order data and the QR
     sheet must not be readable from arbitrary websites. */
  return allowed.includes(origin) ? origin : false;
}

function json(data, status, origin, extraHeaders) {
  const headers = Object.assign({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    /* This API only ever answers JSON: nothing may render, frame or
       sniff it as a page, and browsers must stay on HTTPS. */
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Vary": "Origin",
  }, extraHeaders || {});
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
      "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
      "X-Content-Type-Options": "nosniff",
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
    tableToken: !!env.TABLE_TOKEN_SECRET,
  };
}

/* Which role does the presented key belong to? Constant-time comparison
   against every configured secret. Returns null for a missing or wrong
   key. */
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

/* Require one of `allowed` roles (`required` names the key that would
   work, for the error). Fails closed when no key secret is set at all;
   a valid key that may not do this — staff cancelling, or the read-only
   owner trying to change anything — gets 403 insufficient_role, never a
   misleading "wrong key". */
/* Failed sign-in attempts are rate-limited per connection (the
   AUTH_RATE_LIMITER binding in wrangler.toml), so access keys and
   table tokens cannot be guessed at speed. Only failures count:
   the board polling with a valid key is never throttled. A limiter
   hiccup never blocks a real sign-in. */
async function limitFailedAuth(request, env) {
  if (!env.AUTH_RATE_LIMITER) return;
  const ip = request.headers.get("CF-Connecting-IP") ||
    (request.headers.get("X-Forwarded-For") || "").split(",")[0].trim() || "unknown";
  try {
    const { success } = await env.AUTH_RATE_LIMITER.limit({ key: ip });
    if (!success) {
      throw new HttpError(429, "rate_limited",
        "Too many failed attempts from this connection. Please wait a minute.");
    }
  } catch (err) {
    if (err instanceof HttpError) throw err;
  }
}

async function requireRole(request, env, allowed, required) {
  const configured = keysConfigured(env);
  if (!configured.staff && !configured.admin && !configured.owner) {
    throw new HttpError(503, "server_not_configured",
      "The orders server is not configured yet.");
  }
  const role = await accessRole(request, env);
  if (!role) {
    await limitFailedAuth(request, env);
    throw new HttpError(401, "access_key_required", "A valid staff, admin or owner key is required.");
  }
  if (!allowed.includes(role)) {
    throw new HttpError(403, "insufficient_role",
      role === "owner"
        ? "The owner key is read-only — this needs the " + required + " key."
        : "This needs the " + required + " key.", required);
  }
  return role;
}

function requireDb(env) {
  if (!env.DB) throw new HttpError(503, "server_not_configured", "The orders server is not configured yet.");
  return env.DB;
}

async function readJson(request) {
  /* JSON only: a cross-site form post (text/plain, no preflight)
     must never reach the order/status/menu handlers. The future
     Comgate webhook is the one exception — it will parse Comgate's
     own format and verify its signature, never this helper. */
  const contentType = (request.headers.get("Content-Type") || "").toLowerCase();
  if (!contentType.startsWith("application/json")) {
    throw new HttpError(415, "unsupported_media_type", "Request body must be JSON.");
  }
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
  /* Control characters never belong in a name, note or variant:
     they break receipts, invoices and logs, and can smuggle terminal
     escapes into staff screens. Newlines/tabs in notes stay. */
  const v = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
  if (v.length > max) throw new HttpError(400, "invalid_order", field + " is too long.");
  return v;
}

/* Catalogue tables published from the staff dashboard. Tables are
   created lazily so deploying this Worker is enough — no separate
   schema step to forget (schema.sql carries them too for fresh
   installs). Existing menu_overrides rows gain a nullable stock column:
   NULL means stock is not tracked for that item yet, so switching this
   feature on never invents a quantity or suddenly sells anything out. */
let tablesReady = false;
async function ensureTables(db) {
  if (tablesReady) return;
  await db.prepare(
    "CREATE TABLE IF NOT EXISTS menu_overrides (" +
    "product_id TEXT PRIMARY KEY, price REAL, available INTEGER NOT NULL DEFAULT 1, " +
    "stock INTEGER, updated_at TEXT NOT NULL DEFAULT (datetime('now')), " +
    "updated_by TEXT NOT NULL DEFAULT '')"
  ).run();
  const columns = await db.prepare("PRAGMA table_info(menu_overrides)").all();
  const names = (columns.results || []).map((c) => c.name);
  if (names.length && !names.includes("stock")) {
    await db.prepare("ALTER TABLE menu_overrides ADD COLUMN stock INTEGER").run();
  }
  await db.prepare(
    "CREATE TABLE IF NOT EXISTS bundles (" +
    "id TEXT PRIMARY KEY, name_en TEXT NOT NULL, name_sk TEXT NOT NULL, " +
    "description_en TEXT NOT NULL DEFAULT '', description_sk TEXT NOT NULL DEFAULT '', " +
    "discount_percent REAL NOT NULL, active INTEGER NOT NULL DEFAULT 1, " +
    "items_json TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, " +
    "updated_by TEXT NOT NULL DEFAULT '')"
  ).run();
  await db.prepare(
    "CREATE TABLE IF NOT EXISTS activity_log (" +
    "id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, type TEXT NOT NULL, " +
    "role TEXT NOT NULL DEFAULT '', data_json TEXT NOT NULL DEFAULT '{}')"
  ).run();
  await db.prepare(
    "CREATE INDEX IF NOT EXISTS idx_activity_ts ON activity_log (ts DESC, id DESC)"
  ).run();
  await db.prepare(
    "CREATE TABLE IF NOT EXISTS backups (" +
    "id INTEGER PRIMARY KEY AUTOINCREMENT, created_at INTEGER NOT NULL, " +
    "orders_count INTEGER NOT NULL DEFAULT 0, payload_json TEXT NOT NULL)"
  ).run();
  tablesReady = true;
}

/* Latest-activity feed for the dashboard. Operational facts only —
   order numbers, sources, totals, catalogue changes — never guest
   names, emails, phones or notes. Logging must never break the action
   it describes, so failures here are swallowed after the real write. */
async function logActivity(env, type, role, data) {
  try {
    const db = requireDb(env);
    await ensureTables(db);
    await db.prepare(
      "INSERT INTO activity_log (ts, type, role, data_json) VALUES (?, ?, ?, ?)"
    ).bind(Date.now(), type, role || "", JSON.stringify(data || {})).run();
  } catch (err) {
    console.error("azzam activity log failed", err);
  }
}
async function getActivity(env, limit) {
  const db = requireDb(env);
  await ensureTables(db);
  const { results } = await db.prepare(
    "SELECT id, ts, type, role, data_json FROM activity_log ORDER BY ts DESC, id DESC LIMIT ?"
  ).bind(limit || 30).all();
  return (results || []).map((row) => {
    let data = {};
    try { data = JSON.parse(row.data_json || "{}"); } catch { data = {}; }
    return { id: row.id, ts: row.ts, type: row.type, role: row.role, data };
  });
}
async function listActivity(request, env, origin) {
  const role = await requireRole(request, env, READ_ROLES, "staff");
  const url = new URL(request.url);
  let limit = Number(url.searchParams.get("limit") || 30);
  if (!Number.isInteger(limit) || limit < 1) limit = 30;
  limit = Math.min(limit, 100);
  return json({ ok: true, role, activity: await getActivity(env, limit) }, 200, origin);
}
async function getMenuOverrides(env) {
  const db = requireDb(env);
  await ensureTables(db);
  const { results } = await db.prepare(
    "SELECT product_id, price, available, stock, updated_at FROM menu_overrides"
  ).all();
  const map = {};
  for (const row of results || []) {
    map[row.product_id] = {
      price: row.price == null ? null : row.price,
      available: row.available !== 0,
      stock: row.stock == null ? null : Number(row.stock),
      updatedAt: row.updated_at,
    };
  }
  return map;
}
function effectiveAvailable(override) {
  return !(override && (override.available === false || override.stock === 0));
}
function publicOverrides(map, exactStock) {
  return Object.keys(map).map((id) => {
    const o = map[id];
    const tracked = o.stock != null;
    return {
      id,
      price: o.price,
      /* `available` is what a guest can actually order right now:
         switched off by staff, or tracked stock has reached zero. */
      available: effectiveAvailable(o),
      manualAvailable: o.available !== false,
      /* Exact warehouse counts are dashboard data. Guests only need a
         low-stock count they can act on, capped so a healthy stock
         level is not published to the whole internet. */
      stock: tracked && (exactStock || o.stock <= PUBLIC_STOCK_CAP) ? o.stock : null,
      stockTracked: tracked,
      lowStock: tracked && o.stock > 0 && o.stock <= LOW_STOCK,
      updatedAt: o.updatedAt,
    };
  });
}

function rowToBundle(row) {
  let items = [];
  try { items = JSON.parse(row.items_json || "[]"); } catch { items = []; }
  return {
    id: row.id,
    name: { en: row.name_en, sk: row.name_sk },
    description: { en: row.description_en || "", sk: row.description_sk || "" },
    discountPercent: Number(row.discount_percent),
    active: row.active !== 0,
    items: Array.isArray(items) ? items : [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    updatedBy: row.updated_by || "",
  };
}
async function getBundles(env, includeInactive) {
  const db = requireDb(env);
  await ensureTables(db);
  const sql = "SELECT * FROM bundles" + (includeInactive ? "" : " WHERE active != 0") +
    " ORDER BY created_at ASC, id ASC";
  const { results } = await db.prepare(sql).all();
  return (results || []).map(rowToBundle);
}
function bundlePricing(bundle, overrides) {
  const components = [];
  let regularPrice = 0;
  let available = !!bundle.active;
  let maxQty = null;
  for (const item of bundle.items || []) {
    const product = MENU[item.id];
    if (!product) { available = false; continue; }
    const override = (overrides || {})[item.id];
    const unitPrice = override && override.price != null ? override.price : product.price;
    const componentRegular = round2(unitPrice * item.qty);
    regularPrice = round2(regularPrice + componentRegular);
    if (!effectiveAvailable(override)) available = false;
    if (override && override.stock != null) {
      const possible = Math.floor(override.stock / item.qty);
      maxQty = maxQty == null ? possible : Math.min(maxQty, possible);
    }
    components.push({
      id: item.id,
      name: product.name,
      qty: item.qty,
      unitPrice: round2(unitPrice),
      regularPrice: componentRegular,
      stock: override && override.stock != null ? override.stock : null,
      stockTracked: !!(override && override.stock != null),
      available: effectiveAvailable(override),
    });
  }
  if (!components.length || regularPrice <= 0) available = false;
  if (maxQty === 0) available = false;
  const price = round2(regularPrice * (1 - bundle.discountPercent / 100));
  return {
    components,
    regularPrice,
    price,
    savings: round2(regularPrice - price),
    available,
    maxQty,
  };
}
function publicBundle(bundle, overrides, exactStock) {
  const priced = bundlePricing(bundle, overrides);
  return {
    id: bundle.id,
    sellableId: "bundle:" + bundle.id,
    name: bundle.name,
    description: bundle.description,
    discountPercent: bundle.discountPercent,
    active: bundle.active,
    available: priced.available,
    regularPrice: priced.regularPrice,
    price: priced.price,
    savings: priced.savings,
    maxQty: priced.maxQty == null || exactStock || priced.maxQty <= PUBLIC_STOCK_CAP
      ? priced.maxQty : null,
    stockTracked: priced.maxQty != null,
    lowStock: priced.maxQty != null && priced.maxQty > 0 && priced.maxQty <= LOW_STOCK,
    items: priced.components.map((c) => ({
      id: c.id,
      name: c.name,
      qty: c.qty,
      unitPrice: c.unitPrice,
      regularPrice: c.regularPrice,
      stock: c.stockTracked && (exactStock || c.stock <= PUBLIC_STOCK_CAP) ? c.stock : null,
      stockTracked: c.stockTracked,
      available: c.available,
    })),
    createdAt: bundle.createdAt,
    updatedAt: bundle.updatedAt,
  };
}
async function getCatalogState(env) {
  const overrides = await getMenuOverrides(env);
  const bundles = await getBundles(env, true);
  const bundlesById = {};
  for (const bundle of bundles) bundlesById[bundle.id] = bundle;
  return { overrides, bundles, bundlesById };
}
async function publicMenu(env, origin) {
  const catalog = await getCatalogState(env);
  return json({
    ok: true,
    overrides: publicOverrides(catalog.overrides, false),
    bundles: catalog.bundles.filter((b) => b.active)
      .map((b) => publicBundle(b, catalog.overrides, false)),
  }, 200, origin);
}
async function adminCatalog(request, env, origin) {
  const role = await requireRole(request, env, READ_ROLES, "staff");
  const catalog = await getCatalogState(env);
  return json({
    ok: true,
    role,
    overrides: publicOverrides(catalog.overrides, true),
    bundles: catalog.bundles.map((b) => publicBundle(b, catalog.overrides, true)),
  }, 200, origin);
}
/* Publish price/availability/stock changes. Admin may change all
   three; staff only availability (a price or stock value in a staff
   payload is refused, never silently applied); owner is read-only.
   Stock is nullable: null = not tracked. A row back at the standard
   price, available and untracked is deleted, so overrides only ever
   list real changes. */
async function updateMenu(request, env, origin) {
  const role = await requireRole(request, env, ACT_ROLES, "staff");
  const db = requireDb(env);
  await ensureTables(db);
  const body = await readJson(request);
  const items = body && body.items;
  if (!Array.isArray(items) || items.length < 1 || items.length > 100) {
    throw new HttpError(400, "invalid_menu", "Body must be {\"items\":[{id, price?, available?, stock?}, …]}.");
  }
  const current = await getMenuOverrides(env);
  const changes = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") throw new HttpError(400, "invalid_menu", "Each item must be an object.");
    const id = raw.id;
    const product = MENU[id];
    if (!product && !SOON_IDS.includes(id)) {
      throw new HttpError(400, "unknown_item", "Unknown item: " + String(id || ""));
    }
    const existing = current[id] || { price: null, available: true, stock: null };
    let price = existing.price;
    let available = existing.available;
    let stock = existing.stock == null ? null : existing.stock;
    if (raw.price !== undefined) {
      if (role !== "admin") {
        throw new HttpError(403, "insufficient_role", "Price changes need the admin key.", "admin");
      }
      if (!product) throw new HttpError(400, "invalid_menu", id + " has no price until it launches.");
      if (typeof raw.price !== "number" || !isFinite(raw.price) || raw.price < 0 || raw.price > 999) {
        throw new HttpError(400, "invalid_menu", "Price for " + id + " must be between 0 and 999.");
      }
      price = round2(raw.price);
      if (price === product.price) price = null;
    }
    if (raw.available !== undefined) {
      if (typeof raw.available !== "boolean") {
        throw new HttpError(400, "invalid_menu", "available for " + id + " must be true or false.");
      }
      available = raw.available;
    }
    if (raw.stock !== undefined) {
      if (role !== "admin") {
        throw new HttpError(403, "insufficient_role", "Stock changes need the admin key.", "admin");
      }
      if (!product) throw new HttpError(400, "invalid_menu", id + " has no stock until it launches.");
      if (raw.stock !== null &&
          (!Number.isInteger(raw.stock) || raw.stock < 0 || raw.stock > 100000)) {
        throw new HttpError(400, "invalid_menu",
          "Stock for " + id + " must be a whole number from 0 to 100000, or null when untracked.");
      }
      stock = raw.stock;
    }
    const change = { id, name: product ? product.name : { en: id, sk: id } };
    if (price !== existing.price) change.price = price == null ? product.price : price;
    if (available !== existing.available) change.available = available;
    if (stock !== (existing.stock == null ? null : existing.stock)) change.stock = stock;
    if (Object.keys(change).length > 2) changes.push(change);
    if (price == null && available && stock == null) {
      await db.prepare("DELETE FROM menu_overrides WHERE product_id = ?").bind(id).run();
      delete current[id];
    } else {
      await db.prepare(
        "INSERT INTO menu_overrides (product_id, price, available, stock, updated_at, updated_by) " +
        "VALUES (?, ?, ?, ?, datetime('now'), ?) " +
        "ON CONFLICT(product_id) DO UPDATE SET price = excluded.price, " +
        "available = excluded.available, stock = excluded.stock, " +
        "updated_at = excluded.updated_at, updated_by = excluded.updated_by"
      ).bind(id, price, available ? 1 : 0, stock, role).run();
      current[id] = { price, available, stock, updatedAt: new Date().toISOString() };
    }
  }
  if (changes.length) {
    const stockOnly = changes.every((c) =>
      c.stock !== undefined && c.price === undefined && c.available === undefined);
    await logActivity(env, stockOnly ? "stock_updated" : "menu_updated", role, { changes });
  }
  const bundles = await getBundles(env, true);
  return json({
    ok: true,
    role,
    overrides: publicOverrides(current, true),
    bundles: bundles.map((b) => publicBundle(b, current, true)),
  }, 200, origin);
}

/* Discounted bundles, created by the admin in the Menu dashboard.
   Components are ordinary catalogue products in standard serve (bags:
   whole bean, Arabic cardamom: cezve-fine — the same defaults the shop
   uses); customisations stay on individual items. The stored discount
   is a percentage; every price a guest sees or pays is recomputed
   here from current component prices, never trusted from the page. */
function cleanBundleText(value, max, field) {
  const text = cleanString(value, max, field);
  return text;
}
function validateBundleInput(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new HttpError(400, "invalid_bundle", "Bundle must be a JSON object.");
  }
  let id = cleanString(body.id, 64, "id");
  if (id && !/^[a-z0-9][a-z0-9-]{2,63}$/.test(id)) {
    throw new HttpError(400, "invalid_bundle", "Bundle id has an unexpected format.");
  }
  const nameEn = cleanBundleText(body.name && body.name.en, 80, "name.en");
  const nameSk = cleanBundleText(body.name && body.name.sk, 80, "name.sk");
  if (nameEn.length < 2 || nameSk.length < 2) {
    throw new HttpError(400, "invalid_bundle", "Bundle name is required in English and Slovak.");
  }
  const descriptionEn = cleanBundleText(
    body.description && body.description.en, 240, "description.en");
  const descriptionSk = cleanBundleText(
    body.description && body.description.sk, 240, "description.sk");
  const discount = body.discountPercent;
  if (typeof discount !== "number" || !isFinite(discount) || discount < 1 || discount > 90) {
    throw new HttpError(400, "invalid_bundle", "Discount must be between 1% and 90%.");
  }
  const discountPercent = Math.round(discount * 10) / 10;
  const active = body.active === undefined ? true : body.active;
  if (typeof active !== "boolean") {
    throw new HttpError(400, "invalid_bundle", "active must be true or false.");
  }
  if (!Array.isArray(body.items) || body.items.length < 2 || body.items.length > 12) {
    throw new HttpError(400, "invalid_bundle", "A bundle needs 2 to 12 different items.");
  }
  const seen = new Set();
  let totalQty = 0;
  const items = body.items.map((raw) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new HttpError(400, "invalid_bundle", "Each bundle item must be an object.");
    }
    if (!MENU[raw.id]) {
      throw new HttpError(400, "unknown_item", "Unknown item: " + String(raw.id || ""));
    }
    if (seen.has(raw.id)) {
      throw new HttpError(400, "invalid_bundle", "Bundle item " + raw.id + " is listed twice.");
    }
    seen.add(raw.id);
    if (!Number.isInteger(raw.qty) || raw.qty < 1 || raw.qty > 20) {
      throw new HttpError(400, "invalid_bundle", "Bundle item quantity must be between 1 and 20.");
    }
    totalQty += raw.qty;
    return { id: raw.id, qty: raw.qty };
  });
  if (totalQty < 2) {
    throw new HttpError(400, "invalid_bundle", "A bundle needs at least two items in total.");
  }
  if (!id) {
    const slug = nameEn.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 42) || "bundle";
    id = slug + "-" + crypto.randomUUID().replace(/-/g, "").slice(0, 6);
  }
  return {
    id,
    name: { en: nameEn, sk: nameSk },
    description: { en: descriptionEn, sk: descriptionSk },
    discountPercent,
    active,
    items,
  };
}
async function saveBundle(request, env, origin) {
  const role = await requireRole(request, env, ["admin"], "admin");
  const db = requireDb(env);
  await ensureTables(db);
  const bundle = validateBundleInput(await readJson(request));
  const existing = (await getBundles(env, true)).find((b) => b.id === bundle.id);
  const now = Date.now();
  await db.prepare(
    "INSERT INTO bundles (id, name_en, name_sk, description_en, description_sk, " +
    "discount_percent, active, items_json, created_at, updated_at, updated_by) " +
    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) " +
    "ON CONFLICT(id) DO UPDATE SET name_en = excluded.name_en, name_sk = excluded.name_sk, " +
    "description_en = excluded.description_en, description_sk = excluded.description_sk, " +
    "discount_percent = excluded.discount_percent, active = excluded.active, " +
    "items_json = excluded.items_json, updated_at = excluded.updated_at, " +
    "updated_by = excluded.updated_by"
  ).bind(
    bundle.id, bundle.name.en, bundle.name.sk,
    bundle.description.en, bundle.description.sk,
    bundle.discountPercent, bundle.active ? 1 : 0,
    JSON.stringify(bundle.items), existing ? existing.createdAt : now, now, role
  ).run();
  await logActivity(env, existing ? "bundle_updated" : "bundle_created", role, {
    bundleId: bundle.id,
    name: bundle.name,
    discountPercent: bundle.discountPercent,
    active: bundle.active,
    items: bundle.items,
  });
  const catalog = await getCatalogState(env);
  const saved = catalog.bundlesById[bundle.id];
  return json({
    ok: true,
    role,
    bundle: publicBundle(saved, catalog.overrides, true),
    bundles: catalog.bundles.map((b) => publicBundle(b, catalog.overrides, true)),
  }, existing ? 200 : 201, origin);
}
async function deleteBundle(request, env, origin) {
  const role = await requireRole(request, env, ["admin"], "admin");
  const db = requireDb(env);
  await ensureTables(db);
  const body = await readJson(request);
  const id = cleanString(body && body.id, 64, "id");
  const existing = (await getBundles(env, true)).find((b) => b.id === id);
  if (!existing) throw new HttpError(404, "bundle_not_found", "No such bundle.");
  const result = await db.prepare("DELETE FROM bundles WHERE id = ?").bind(id).run();
  if (!result || !result.meta || !result.meta.changes) {
    throw new HttpError(404, "bundle_not_found", "No such bundle.");
  }
  await logActivity(env, "bundle_deleted", role, {
    bundleId: id, name: existing.name, discountPercent: existing.discountPercent,
  });
  const catalog = await getCatalogState(env);
  return json({
    ok: true,
    role,
    deleted: 1,
    bundles: catalog.bundles.map((b) => publicBundle(b, catalog.overrides, true)),
  }, 200, origin);
}

function validateBundleItem(raw, lang, catalog) {
  const bundleId = typeof raw.bundleId === "string" && raw.bundleId
    ? raw.bundleId
    : String(raw.id || "").replace(/^bundle:/, "");
  const bundle = catalog && catalog.bundlesById ? catalog.bundlesById[bundleId] : null;
  if (!bundle) {
    throw new HttpError(400, "unknown_item", "Unknown bundle: " + String(raw.id || bundleId || ""));
  }
  const qty = raw.qty;
  if (!Number.isInteger(qty) || qty < 1 || qty > 99) {
    throw new HttpError(400, "invalid_order", "Item quantity must be between 1 and 99.");
  }
  const options = raw.options == null ? {} : raw.options;
  if (typeof options !== "object" || Array.isArray(options) || Object.keys(options).length) {
    throw new HttpError(400, "invalid_option", "Bundles are served as composed; options belong on individual items.");
  }
  if (raw.grind && raw.grind !== "std") {
    throw new HttpError(400, "invalid_option", "Bundles use the standard grind for each bag.");
  }
  const priced = bundlePricing(bundle, catalog.overrides);
  const bundleName = bundle.name[lang] || bundle.name.en;
  if (!bundle.active || !priced.available) {
    const stockBlocked = priced.maxQty != null && priced.maxQty < qty;
    throw new HttpError(409, stockBlocked ? "insufficient_stock" : "item_unavailable",
      stockBlocked
        ? "Only " + priced.maxQty + " × " + bundleName + " left in stock."
        : bundleName + " is sold out right now.");
  }
  if (priced.maxQty != null && qty > priced.maxQty) {
    throw new HttpError(409, "insufficient_stock",
      "Only " + priced.maxQty + " × " + bundleName + " left in stock.");
  }
  if (raw.price != null &&
      (typeof raw.price !== "number" || !isFinite(raw.price) ||
       Math.abs(raw.price - priced.price) > 0.02)) {
    throw new HttpError(400, "price_mismatch",
      "Price for bundle " + bundle.id + " does not match the menu. The site and server catalogues may be out of sync.");
  }
  /* Allocate the discounted bundle price across components in
     proportion to their regular prices, adjusting the last component
     by the rounding remainder. Invoices can then show each component
     at its correct VAT rate while the lines still sum to the bundle
     price the guest paid, to the cent. */
  let allocatedSoFar = 0;
  const components = priced.components.map((component, index) => {
    const product = MENU[component.id];
    const allocatedPrice = index === priced.components.length - 1
      ? round2(priced.price - allocatedSoFar)
      : round2(priced.price * component.regularPrice / priced.regularPrice);
    allocatedSoFar = round2(allocatedSoFar + allocatedPrice);
    return {
      id: component.id,
      name: component.name[lang] || component.name.en,
      nameEn: component.name.en,
      nameSk: component.name.sk,
      qty: component.qty,
      totalQty: component.qty * qty,
      grind: product.kind === "bag" ? (component.id === "arabic" ? "cezve" : "whole") : "std",
      options: {},
      regularPrice: component.regularPrice,
      allocatedPrice,
      stockReserved: component.stockTracked ? component.qty : 0,
    };
  });
  return {
    id: "bundle:" + bundle.id,
    type: "bundle",
    bundleId: bundle.id,
    name: bundleName,
    nameEn: bundle.name.en,
    nameSk: bundle.name.sk,
    variant: components.map((c) => c.qty + " × " + c.name).join(" + ") +
      " · −" + bundle.discountPercent + "%",
    grind: "std",
    options: {},
    qty,
    price: priced.price,
    regularPrice: priced.regularPrice,
    discountPercent: bundle.discountPercent,
    components,
  };
}

function validateItem(raw, lang, catalog) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new HttpError(400, "invalid_order", "Each item must be an object.");
  }
  const overrides = catalog && catalog.overrides ? catalog.overrides : catalog;
  if ((typeof raw.id === "string" && raw.id.startsWith("bundle:")) || raw.bundleId) {
    return validateBundleItem(raw, lang, catalog);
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
  const override = (overrides || {})[raw.id];
  const productName = product.name[lang] || product.name.en;
  if (override && override.available === false) {
    throw new HttpError(409, "item_unavailable", productName + " is sold out right now.");
  }
  if (override && override.stock != null && qty > override.stock) {
    throw new HttpError(409, "insufficient_stock",
      override.stock > 0
        ? "Only " + override.stock + " × " + productName + " left in stock."
        : productName + " is sold out right now.");
  }
  const basePrice = override && override.price != null ? override.price : product.price;
  const price = round2(basePrice + optionDelta(product, cleanOptions));
  if (raw.price != null && (typeof raw.price !== "number" || !isFinite(raw.price) || Math.abs(raw.price - price) > 0.02)) {
    throw new HttpError(400, "price_mismatch",
      "Price for " + raw.id + " does not match the menu. The site and server catalogues may be out of sync.");
  }
  return {
    id: raw.id,
    name: productName,
    variant: cleanString(raw.variant, 200, "variant"),
    grind,
    options: cleanOptions,
    qty,
    price,
    stockReserved: override && override.stock != null ? qty : 0,
  };
}

/* Tracked stock an order holds: regular lines reserve their own
   quantity, bundle lines reserve each component. Untracked items
   reserve nothing, so turning tracking on later never rewrites what
   an older order held. */
function stockRequirements(items) {
  const required = {};
  for (const item of items || []) {
    if (item.type === "bundle" && Array.isArray(item.components)) {
      for (const component of item.components) {
        const qty = (component.stockReserved || 0) * (item.qty || 0);
        if (qty > 0) required[component.id] = (required[component.id] || 0) + qty;
      }
    } else if (item.stockReserved) {
      required[item.id] = (required[item.id] || 0) + item.stockReserved;
    }
  }
  return required;
}
async function releaseStock(db, required) {
  for (const [id, qty] of Object.entries(required || {})) {
    if (!qty) continue;
    await db.prepare(
      "UPDATE menu_overrides SET stock = stock + ? WHERE product_id = ? AND stock IS NOT NULL"
    ).bind(qty, id).run();
  }
}
/* Conditional decrement per product: the UPDATE only lands while
   enough tracked stock remains, so two guests racing for the last
   bag cannot both succeed. A failure midway rolls back the products
   already decremented for this order. */
async function reserveStock(db, required, lang) {
  const done = {};
  try {
    for (const [id, qty] of Object.entries(required || {})) {
      if (!qty) continue;
      const result = await db.prepare(
        "UPDATE menu_overrides SET stock = stock - ? " +
        "WHERE product_id = ? AND stock IS NOT NULL AND stock >= ?"
      ).bind(qty, id, qty).run();
      if (!result || !result.meta || !result.meta.changes) {
        const product = MENU[id];
        const name = product ? (product.name[lang] || product.name.en) : id;
        throw new HttpError(409, "insufficient_stock",
          name + " does not have enough stock left for this order.");
      }
      done[id] = qty;
    }
  } catch (err) {
    await releaseStock(db, done);
    throw err;
  }
}

/* Validate and normalise an order. The server is authoritative for the
   order number, timestamp, item names, prices and total. `staff` is true
   only when the request carried a valid access key (the order point):
   the customer is standing at the counter or already seated, so contact
   details stay optional and payment may be card at the terminal. A guest
   order keeps every public check. */
function validateOrder(input, staff, catalog) {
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
  /* "counter" is the order point: taken by staff, handed over at the
     counter. Only a keyed request may use it. */
  const pickupModes = staff ? ["asap", "30", "60", "custom", "counter"]
    : ["asap", "30", "60", "custom"];
  if (!table && !pickupModes.includes(pickupMode)) {
    throw new HttpError(400, "invalid_order", "Unknown pickup mode.");
  }

  /* Guest pickup orders need contact details; at a table, and for every
     staff order, the customer is already here, so they stay optional —
     but validated when provided. */
  const contactOptional = !!table || !!staff;
  if (!contactOptional && name.length < 2) throw new HttpError(400, "invalid_order", "Name is required for pickup.");
  if ((email || !contactOptional) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpError(400, "invalid_order", "A valid email is required.");
  }
  const digits = phone.replace(/\D/g, "");
  if ((phone || !contactOptional) && (digits.length < 9 || digits.length > 15 || !/^\+?[0-9\s\-()]+$/.test(phone))) {
    throw new HttpError(400, "invalid_order", "A valid phone number is required.");
  }

  /* Online card orders are created by the Comgate flow after payment is
     verified, never through this public endpoint — so nobody can fake a
     paid order. Staff may record "card" for a payment taken on the
     counter terminal; "comgate" is refused for everyone here. */
  const payMethod = input.payMethod || "cod";
  if (payMethod !== "cod" && !(staff && payMethod === "card")) {
    throw new HttpError(400, "invalid_order", "Only cash orders are accepted here; card payment goes through Comgate.");
  }

  if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > MAX_ITEMS) {
    throw new HttpError(400, "invalid_order", "Order must contain between 1 and " + MAX_ITEMS + " items.");
  }
  const items = input.items.map((raw) => validateItem(raw, lang, catalog));
  const totalQty = items.reduce((sum, it) => sum + it.qty, 0);
  if (totalQty > MAX_TOTAL_QTY) throw new HttpError(400, "invalid_order", "Order quantity is too large.");
  /* The same product can appear on several lines (options, grind, or
     inside a bundle): stock is checked against the combined hold,
     not line by line. The conditional decrement at insert time is
     the final guard against a race. */
  const required = stockRequirements(items);
  const overrides = catalog && catalog.overrides ? catalog.overrides : {};
  for (const [id, qty] of Object.entries(required)) {
    const override = overrides[id];
    if (override && override.stock != null && qty > override.stock) {
      const product = MENU[id];
      const name = product ? (product.name[lang] || product.name.en) : id;
      throw new HttpError(409, "insufficient_stock",
        override.stock > 0
          ? "Only " + override.stock + " × " + name + " left in stock."
          : name + " is sold out right now.");
    }
  }

  const subtotal = round2(items.reduce((sum, it) => sum + it.price * it.qty, 0));
  const delivery = 0; /* pickup and table service are free */
  const total = round2(subtotal + delivery);
  if (input.total != null && (typeof input.total !== "number" || !isFinite(input.total) || Math.abs(input.total - total) > 0.02)) {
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
      "The orders server is not configured yet.");
  }
  /* A valid access key makes this a staff order from the order point.
     An order that claims to come from there (source "pos") without one
     is refused outright, never quietly treated as a guest order. */
  const role = await accessRole(request, env);
  /* The owner key is read-only: it cannot take orders at the order
     point (or anywhere). Refuse outright rather than quietly treating
     it as a guest order. */
  if (role === "owner") {
    throw new HttpError(403, "insufficient_role",
      "The owner key is read-only — orders are taken with the staff or admin key.", "staff");
  }
  if (env.ORDER_RATE_LIMITER && !role) {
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
  const input = await readJson(request);
  if (input && input.source === "pos" && !role) {
    await limitFailedAuth(request, env);
    throw new HttpError(401, "access_key_required",
      "Orders from the order point need a valid staff or admin key.");
  }
  /* Idempotent retry first: an order id the server already holds
     returns its receipt without revalidating against today's prices
     and, crucially, without reserving its stock a second time. The
     id is unguessable and the receipt carries no personal data. */
  const claimedId = input && typeof input.id === "string" ? input.id.trim() : "";
  if (/^[A-Za-z0-9_-]{16,80}$/.test(claimedId)) {
    const existing = await getOrder(db, claimedId);
    if (existing) {
      return json({
        ok: true, duplicate: true,
        order: { id: existing.id, no: existing.no, ts: existing.ts,
                 status: existing.status, total: existing.total },
      }, 200, origin);
    }
  }
  const order = validateOrder(input, !!role, await getCatalogState(env));
  /* Staff taking a table order at the counter need no QR token — the key
     is the proof. Guest table orders still need the signed token, and
     it is checked before any stock is held. */
  if (order.table && !role) await requireTableToken(request, env, order.table, input.tableToken);
  const required = stockRequirements(order.items);
  await reserveStock(db, required, order.lang);
  let result;
  try {
    result = await db.prepare(
      "INSERT INTO orders (id, no, ts, status, lang, table_no, name, email, phone, note, pickup, pickup_mode, items_json, subtotal, delivery, total, delivery_method, pay_method) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING"
    ).bind(
      order.id, order.no, order.ts, order.status, order.lang, order.table,
      order.name, order.email, order.phone, order.note, order.pickup, order.pickupMode,
      JSON.stringify(order.items), order.subtotal, order.delivery, order.total,
      order.deliveryMethod, order.payMethod
    ).run();
  } catch (err) {
    await releaseStock(db, required);
    throw err;
  }
  const stored = await getOrder(db, order.id);
  const inserted = !!(result && result.meta && result.meta.changes);
  if (!inserted) {
    /* Lost an idempotency race: the other copy holds the stock. */
    await releaseStock(db, required);
  } else {
    await logActivity(env, "order_created", role || "guest", {
      orderNo: order.no,
      source: order.table ? "table" : order.pickupMode === "counter" ? "counter" : "pickup",
      table: order.table,
      total: order.total,
      items: order.items.reduce((sum, it) => sum + it.qty, 0),
      bundles: order.items.filter((it) => it.type === "bundle").length,
    });
  }
  /* Minimal receipt only — never echo name/email/phone/note back to an
     unauthenticated caller, including on the idempotent-retry path. */
  const receipt = stored || order;
  return json({
    ok: true, duplicate: !inserted,
    order: { id: receipt.id, no: receipt.no, ts: receipt.ts, status: receipt.status, total: receipt.total },
  }, inserted ? 201 : 200, origin);
}

async function listOrders(request, env, origin) {
  const role = await requireRole(request, env, READ_ROLES, "staff");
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
  const role = await requireRole(request, env, ACT_ROLES, "staff");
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
  else if (BACK[current.status] === status) needed = "admin";
  if (!needed) {
    throw new HttpError(409, "invalid_transition",
      "Order is " + current.status + " and cannot become " + status + ".");
  }
  if (needed === "admin" && role !== "admin") {
    throw new HttpError(403, "insufficient_role",
      "This needs the admin key.", needed);
  }
  /* Stock follows the order's life: cancelling an active order gives
     its tracked stock back; reopening a cancelled order holds it
     again (and is refused if it has since sold out). Done orders keep
     their stock consumed — the goods left the shelf. */
  const required = stockRequirements(current.items);
  const reopening = current.status === "cancelled" && status === "new";
  if (reopening) await reserveStock(db, required, current.lang || "en");
  let result;
  try {
    result = await db.prepare(
      "UPDATE orders SET status = ?, updated_at = datetime('now') WHERE id = ? AND status = ?"
    ).bind(status, id, current.status).run();
  } catch (err) {
    if (reopening) await releaseStock(db, required);
    throw err;
  }
  if (!result || !result.meta || !result.meta.changes) {
    if (reopening) await releaseStock(db, required);
    throw new HttpError(409, "invalid_transition", "Order changed in the meantime; refresh the board.");
  }
  if (status === "cancelled" && ACTIVE.includes(current.status)) {
    await releaseStock(db, required);
  }
  await logActivity(env, "order_status", role, {
    orderNo: current.no,
    from: current.status,
    to: status,
    source: current.table ? "table" : current.pickupMode === "counter" ? "counter" : "pickup",
    table: current.table,
    total: current.total,
  });
  return json({ ok: true, role, order: await getOrder(db, id) }, 200, origin);
}

async function clearFinished(request, env, origin) {
  const role = await requireRole(request, env, ["admin"], "admin");
  const db = requireDb(env);
  const result = await db.prepare("DELETE FROM orders WHERE status IN ('done', 'cancelled')").run();
  const deleted = (result && result.meta && result.meta.changes) || 0;
  if (deleted) await logActivity(env, "orders_cleared", role, { deleted });
  return json({ ok: true, role, deleted }, 200, origin);
}

/* Admin only: remove one order outright (a test order, a duplicate).
   POST rather than DELETE-with-body so every client can send the id. */
async function deleteOrder(request, env, origin) {
  const role = await requireRole(request, env, ["admin"], "admin");
  const db = requireDb(env);
  const body = await readJson(request);
  const id = cleanString(body && body.id, 80, "id");
  if (!id) throw new HttpError(400, "invalid_order", "Body must be {\"id\": ...}.");
  const current = await getOrder(db, id);
  if (!current) throw new HttpError(404, "order_not_found", "No such order.");
  const result = await db.prepare("DELETE FROM orders WHERE id = ?").bind(id).run();
  if (!result || !result.meta || !result.meta.changes) {
    throw new HttpError(404, "order_not_found", "No such order.");
  }
  /* Deleting an order that never left the shelf returns its tracked
     stock. Done orders consumed theirs; cancelled orders already
     gave theirs back when they were cancelled. */
  if (ACTIVE.includes(current.status)) {
    await releaseStock(db, stockRequirements(current.items));
  }
  await logActivity(env, "order_deleted", role, {
    orderNo: current.no, status: current.status, total: current.total,
    table: current.table,
  });
  return json({ ok: true, role, deleted: 1 }, 200, origin);
}

/* The table QR sheet: admin and the read-only owner may view it; the
   staff key may not. The codes are generated on
   the server and are not in the page or the repository, so this is
   the only way the site can show them. */
async function tableQr(request, env, origin) {
  const role = await requireRole(request, env, ["admin", "owner"], "admin");
  return json({ ok: true, role, size: 37, tables: await tableQrCodes(env) }, 200, origin);
}

/* Public check the site runs when a table link is opened, so table
   mode only starts for a genuinely signed card. */
async function verifyTable(request, env, origin) {
  const url = new URL(request.url);
  const n = Number(url.searchParams.get("table"));
  if (!Number.isInteger(n) || n < 1 || n > TABLES) {
    throw new HttpError(400, "invalid_order", "Table must be between 1 and " + TABLES + ".");
  }
  await requireTableToken(request, env, n, url.searchParams.get("t") || "");
  return json({ ok: true, table: n }, 200, origin);
}

/* Sales aggregate for the Reports tab. Completed sales = done orders;
   cancelled never counts as revenue. Admin/owner only, and the answer
   carries no guest names or contacts — accounting does not need them. */
async function salesReport(request, env, origin) {
  const role = await requireRole(request, env, ["admin", "owner"], "admin");
  const db = requireDb(env);
  const url = new URL(request.url);
  const now = Date.now();
  let from = Number(url.searchParams.get("from"));
  let to = Number(url.searchParams.get("to"));
  if (!isFinite(from) || from <= 0) from = now - 30 * 864e5;
  if (!isFinite(to) || to <= from) to = now;
  if (to - from > 400 * 864e5) {
    throw new HttpError(400, "invalid_range", "Report range is limited to 400 days.");
  }
  const { results } = await db.prepare(
    "SELECT ts, status, table_no, pickup_mode, pay_method, total, items_json " +
    "FROM orders WHERE ts >= ? AND ts < ? ORDER BY ts ASC LIMIT 20000"
  ).bind(from, to).all();
  /* Sales days are café days in Bratislava, not UTC days: an order at
     00:30 local belongs to the new local day in the weekly/monthly
     chart, exactly as the dashboard's local ranges intend. */
  const dayFormatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Bratislava",
    year: "numeric", month: "2-digit", day: "2-digit",
  });
  const dayKey = (ts) => dayFormatter.format(new Date(ts));
  const dailyMap = {};
  {
    const first = dayKey(from).split("-").map(Number);
    const last = dayKey(Math.max(from, to - 1)).split("-").map(Number);
    let cursor = Date.UTC(first[0], first[1] - 1, first[2]);
    const end = Date.UTC(last[0], last[1] - 1, last[2]);
    while (cursor <= end) {
      const k = new Date(cursor).toISOString().slice(0, 10);
      dailyMap[k] = { date: k, revenue: 0, orders: 0 };
      cursor += 864e5;
    }
  }
  const totals = { revenue: 0, orders: 0, placed: 0, placedOrders: 0, cancelled: 0, cancelledValue: 0 };
  const topMap = {}, bySource = {}, byPay = {};
  for (const row of results || []) {
    if (row.status === "cancelled") {
      totals.cancelled++; totals.cancelledValue += row.total || 0; continue;
    }
    totals.placed += row.total || 0; totals.placedOrders++;
    if (row.status !== "done") continue;
    totals.revenue += row.total || 0; totals.orders++;
    const dk = dayKey(row.ts);
    if (!dailyMap[dk]) dailyMap[dk] = { date: dk, revenue: 0, orders: 0 };
    dailyMap[dk].revenue += row.total || 0; dailyMap[dk].orders++;
    const src = row.table_no ? "table" : row.pickup_mode === "counter" ? "counter" : "pickup";
    bySource[src] = bySource[src] || { orders: 0, revenue: 0 };
    bySource[src].orders++; bySource[src].revenue += row.total || 0;
    const pay = row.pay_method || "cod";
    byPay[pay] = byPay[pay] || { orders: 0, revenue: 0 };
    byPay[pay].orders++; byPay[pay].revenue += row.total || 0;
    let items = [];
    try { items = JSON.parse(row.items_json || "[]"); } catch { items = []; }
    for (const it of items) {
      const key = it.id || it.name;
      if (!topMap[key]) {
        topMap[key] = {
          id: it.id || null,
          name: MENU[it.id] ? MENU[it.id].name
            : { en: it.nameEn || it.name, sk: it.nameSk || it.name },
          qty: 0, amount: 0,
        };
      }
      topMap[key].qty += it.qty || 0;
      topMap[key].amount += (it.price || 0) * (it.qty || 0);
    }
  }
  for (const k of Object.keys(totals)) totals[k] = round2(totals[k]);
  totals.avg = totals.orders ? round2(totals.revenue / totals.orders) : 0;
  const daily = Object.keys(dailyMap).sort().map((k) => {
    dailyMap[k].revenue = round2(dailyMap[k].revenue);
    return dailyMap[k];
  });
  const top = Object.values(topMap)
    .map((x) => { x.amount = round2(x.amount); return x; })
    .sort((a, b) => b.amount - a.amount).slice(0, 12);
  for (const map of [bySource, byPay]) {
    for (const k of Object.keys(map)) map[k].revenue = round2(map[k].revenue);
  }
  return json({ ok: true, role, from, to, daily, totals, top, bySource, byPay }, 200, origin);
}

async function backupPayload(env) {
  const db = requireDb(env);
  await ensureTables(db);
  const { results } = await db.prepare(
    "SELECT * FROM orders ORDER BY ts DESC LIMIT 5000"
  ).all();
  const orders = (results || []).map(rowToOrder);
  const catalog = await getCatalogState(env);
  return {
    type: "azzam-backup",
    version: VERSION,
    exportedAt: new Date().toISOString(),
    ordersCount: orders.length,
    orders,
    /* Exact stock and every bundle (active or not) belong in the
       backup: restoring prices without them would reopen the shop
       with the wrong shelves. */
    menuOverrides: publicOverrides(catalog.overrides, true),
    bundles: catalog.bundles.map((b) => publicBundle(b, catalog.overrides, true)),
    activity: await getActivity(env, 500),
  };
}
async function downloadBackup(request, env, origin) {
  await requireRole(request, env, ["admin", "owner"], "admin");
  const payload = await backupPayload(env);
  return json(payload, 200, origin, {
    "Content-Disposition": "attachment; filename=\"azzam-backup.json\"",
  });
}
async function createSnapshot(env) {
  const db = requireDb(env);
  await ensureTables(db);
  const payload = await backupPayload(env);
  await db.prepare(
    "INSERT INTO backups (created_at, orders_count, payload_json) VALUES (?, ?, ?)"
  ).bind(Date.now(), payload.ordersCount, JSON.stringify(payload)).run();
  /* Keep the last 14 snapshots — a fortnight of nightly cover. */
  await db.prepare(
    "DELETE FROM backups WHERE id NOT IN (SELECT id FROM backups ORDER BY created_at DESC LIMIT 14)"
  ).run();
  return payload.ordersCount;
}
async function runBackup(request, env, origin) {
  const role = await requireRole(request, env, ["admin"], "admin");
  const orders = await createSnapshot(env);
  await logActivity(env, "backup_created", role, { orders });
  return json({ ok: true, role, orders }, 201, origin);
}
async function systemInfo(request, env, origin) {
  const role = await requireRole(request, env, ["admin", "owner"], "admin");
  const db = requireDb(env);
  await ensureTables(db);
  const count = await db.prepare("SELECT COUNT(*) AS n, MAX(ts) AS last FROM orders").first();
  const catalog = await getCatalogState(env);
  const overrides = catalog.overrides;
  const stockValues = Object.values(overrides)
    .filter((o) => o.stock != null).map((o) => o.stock);
  const { results } = await db.prepare(
    "SELECT created_at, orders_count FROM backups ORDER BY created_at DESC LIMIT 14"
  ).all();
  return json({
    ok: true, role, version: VERSION,
    ordersTotal: count ? count.n : 0,
    lastOrderAt: count && count.last ? count.last : null,
    menuOverrides: Object.keys(overrides).length,
    bundlesTotal: catalog.bundles.length,
    bundlesActive: catalog.bundles.filter((b) => b.active).length,
    stockTracked: stockValues.length,
    stockLow: stockValues.filter((n) => n > 0 && n <= LOW_STOCK).length,
    stockOut: stockValues.filter((n) => n === 0).length,
    keysConfigured: keysConfigured(env),
    backups: (results || []).map((b) => ({ createdAt: b.created_at, orders: b.orders_count })),
  }, 200, origin);
}

async function health(env, origin) {
  const db = requireDb(env);
  await db.prepare("SELECT 1 AS ok").first();
  /* Public liveness only. The version and which keys are configured
     are operational detail for admin/owner (GET /admin/system) —
     an unauthenticated caller learns nothing worth probing with. */
  return json({
    ok: true,
    service: "azzam-orders",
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
        return json({ ok: true, service: "azzam-orders" }, 200, origin);
      }
      if (path === "/health" && method === "GET") return await health(env, origin);
      if (path === "/menu" && method === "GET") return await publicMenu(env, origin);
      if (path === "/admin/menu" && method === "POST") return await updateMenu(request, env, origin);
      if (path === "/admin/catalog" && method === "GET") return await adminCatalog(request, env, origin);
      if (path === "/admin/bundles" && method === "POST") return await saveBundle(request, env, origin);
      if (path === "/admin/bundles/delete" && method === "POST") return await deleteBundle(request, env, origin);
      if (path === "/admin/activity" && method === "GET") return await listActivity(request, env, origin);
      if (path === "/admin/reports" && method === "GET") return await salesReport(request, env, origin);
      if (path === "/admin/backup" && method === "GET") return await downloadBackup(request, env, origin);
      if (path === "/admin/backup/run" && method === "POST") return await runBackup(request, env, origin);
      if (path === "/admin/system" && method === "GET") return await systemInfo(request, env, origin);
      if (path === "/orders" && method === "POST") return await createOrder(request, env, origin);
      if (path === "/orders" && method === "GET") return await listOrders(request, env, origin);
      if (path === "/orders/status" && method === "POST") return await updateStatus(request, env, origin);
      if (path === "/orders/finished" && method === "DELETE") return await clearFinished(request, env, origin);
      if (path === "/orders/delete" && method === "POST") return await deleteOrder(request, env, origin);
      if (path === "/admin/table-qr" && method === "GET") return await tableQr(request, env, origin);
      if (path === "/table/verify" && method === "GET") return await verifyTable(request, env, origin);
      if ((path === "/payments/comgate" || path === "/payments/comgate/webhook") && method === "POST") {
        /* Comgate stub: implemented once the merchant account is approved.
           It will create the order as pending payment, create the Comgate
           payment with the merchant secret (Worker secret, never in the
           page), answer {"redirectUrl": ...}, and only mark the order
           paid/new only after verifying Comgate's webhook signature
           with the merchant secret, matching the paid amount and
           currency against the stored order, and treating a repeated
           webhook as a no-op (idempotent). A webhook that fails any
           of those checks changes nothing. Until then the site
           keeps PAYMENT.createPaymentEndpoint empty. */
        return json({ ok: false, error: "comgate_not_configured", message: "Card payment via Comgate is being activated." }, 501, origin);
      }
      const known = ["/", "/health", "/menu", "/orders", "/orders/status", "/orders/finished", "/orders/delete", "/admin/menu", "/admin/catalog", "/admin/bundles", "/admin/bundles/delete", "/admin/activity", "/admin/reports", "/admin/backup", "/admin/backup/run", "/admin/system", "/admin/table-qr", "/table/verify", "/payments/comgate", "/payments/comgate/webhook"];
      if (known.includes(path)) throw new HttpError(405, "method_not_allowed", method + " is not allowed here.");
      throw new HttpError(404, "not_found", "No such endpoint.");
    } catch (err) {
      if (err instanceof HttpError) {
        const body = { ok: false, error: err.code, message: err.message };
        if (err.required) body.required = err.required;
        return json(body, err.status, origin || null,
          err.status === 429 ? { "Retry-After": "60" } : null);
      }
      console.error("azzam-orders error", err);
      return json({ ok: false, error: "internal_error", message: "Something went wrong on the orders server." }, 500, origin || null);
    }
  },

  /* Nightly (cron in wrangler.toml): snapshot orders + menu into the
     backups table (last 14 kept), then tidy up — finished orders are
     kept 30 days, anything at all 90 days, names/phones/emails included.
     The snapshot lives in the same database, so it covers accidental
     deletion, not loss of the database itself: download a full backup
     from System regularly and keep it somewhere private and separate. */
  async scheduled(event, env, ctx) {
    if (!env.DB) return;
    const now = Date.now();
    const finishedBefore = now - 30 * 24 * 60 * 60 * 1000;
    const anythingBefore = now - 90 * 24 * 60 * 60 * 1000;
    ctx.waitUntil((async () => {
      try { await createSnapshot(env); } catch (err) { console.error("azzam backup snapshot failed", err); }
      await env.DB.prepare("DELETE FROM orders WHERE status IN ('done', 'cancelled') AND ts < ?")
        .bind(finishedBefore).run();
      await env.DB.prepare("DELETE FROM orders WHERE ts < ?").bind(anythingBefore).run();
      await ensureTables(env.DB);
      await env.DB.prepare("DELETE FROM activity_log WHERE ts < ?").bind(anythingBefore).run();
    })());
  },
};
