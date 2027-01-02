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
 *   GET    /menu              Public menu overrides (price / availability)
 *                             published from the staff Menu dashboard.
 *   POST   /admin/menu        Publish menu overrides. Admin: price +
 *                             availability. Staff: availability only.
 *                             Owner is read-only and refused.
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
 * Menu prices: MENU below is the standard catalogue. Day-to-day price
 * and availability changes are published from the staff Menu dashboard
 * into the menu_overrides table and override MENU here and on the site
 * (GET /menu) — no redeploy needed. Adding a brand-new product still
 * means editing PRODUCTS in ../../index.html and MENU below together.
 * The nightly cron also snapshots orders + menu into the backups table
 * (last 14 kept) next to the retention tidy-up.
 */

const MAX_BODY_BYTES = 32 * 1024;
const MAX_ITEMS = 50;
const MAX_TOTAL_QTY = 200;
const TABLES = 20;
const VERSION = "2027-01-02-security-audit";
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

/* Menu overrides published from the staff dashboard. Tables are created
   lazily so deploying this Worker is enough — no separate schema step
   to forget (schema.sql carries them too for fresh installs). */
let tablesReady = false;
async function ensureTables(db) {
  if (tablesReady) return;
  await db.prepare(
    "CREATE TABLE IF NOT EXISTS menu_overrides (" +
    "product_id TEXT PRIMARY KEY, price REAL, available INTEGER NOT NULL DEFAULT 1, " +
    "updated_at TEXT NOT NULL DEFAULT (datetime('now')), updated_by TEXT NOT NULL DEFAULT '')"
  ).run();
  await db.prepare(
    "CREATE TABLE IF NOT EXISTS backups (" +
    "id INTEGER PRIMARY KEY AUTOINCREMENT, created_at INTEGER NOT NULL, " +
    "orders_count INTEGER NOT NULL DEFAULT 0, payload_json TEXT NOT NULL)"
  ).run();
  tablesReady = true;
}
async function getMenuOverrides(env) {
  const db = requireDb(env);
  await ensureTables(db);
  const { results } = await db.prepare(
    "SELECT product_id, price, available, updated_at FROM menu_overrides"
  ).all();
  const map = {};
  for (const row of results || []) {
    map[row.product_id] = {
      price: row.price == null ? null : row.price,
      available: row.available !== 0,
      updatedAt: row.updated_at,
    };
  }
  return map;
}
function publicOverrides(map) {
  return Object.keys(map).map((id) => ({
    id,
    price: map[id].price,
    available: map[id].available,
    updatedAt: map[id].updatedAt,
  }));
}
async function publicMenu(env, origin) {
  return json({ ok: true, overrides: publicOverrides(await getMenuOverrides(env)) }, 200, origin);
}
/* Publish price/availability changes. Admin may change both; staff only
   availability (a price in a staff payload is refused, never silently
   applied); owner is read-only. A row back at the standard price and
   available is deleted, so overrides only ever list real changes. */
async function updateMenu(request, env, origin) {
  const role = await requireRole(request, env, ACT_ROLES, "staff");
  const db = requireDb(env);
  await ensureTables(db);
  const body = await readJson(request);
  const items = body && body.items;
  if (!Array.isArray(items) || items.length < 1 || items.length > 100) {
    throw new HttpError(400, "invalid_menu", "Body must be {\"items\":[{id, price?, available?}, …]}.");
  }
  const current = await getMenuOverrides(env);
  for (const raw of items) {
    if (!raw || typeof raw !== "object") throw new HttpError(400, "invalid_menu", "Each item must be an object.");
    const id = raw.id;
    const product = MENU[id];
    if (!product && !SOON_IDS.includes(id)) {
      throw new HttpError(400, "unknown_item", "Unknown item: " + String(id || ""));
    }
    const existing = current[id] || { price: null, available: true };
    let price = existing.price;
    let available = existing.available;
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
    if (price == null && available) {
      await db.prepare("DELETE FROM menu_overrides WHERE product_id = ?").bind(id).run();
      delete current[id];
    } else {
      await db.prepare(
        "INSERT INTO menu_overrides (product_id, price, available, updated_at, updated_by) " +
        "VALUES (?, ?, ?, datetime('now'), ?) " +
        "ON CONFLICT(product_id) DO UPDATE SET price = excluded.price, " +
        "available = excluded.available, updated_at = excluded.updated_at, updated_by = excluded.updated_by"
      ).bind(id, price, available ? 1 : 0, role).run();
      current[id] = { price, available, updatedAt: new Date().toISOString() };
    }
  }
  return json({ ok: true, role, overrides: publicOverrides(current) }, 200, origin);
}

function validateItem(raw, lang, overrides) {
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
  const override = (overrides || {})[raw.id];
  if (override && override.available === false) {
    throw new HttpError(409, "item_unavailable",
      (product.name[lang] || product.name.en) + " is sold out right now.");
  }
  const basePrice = override && override.price != null ? override.price : product.price;
  const price = round2(basePrice + optionDelta(product, cleanOptions));
  if (raw.price != null && (typeof raw.price !== "number" || !isFinite(raw.price) || Math.abs(raw.price - price) > 0.02)) {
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

/* Validate and normalise an order. The server is authoritative for the
   order number, timestamp, item names, prices and total. `staff` is true
   only when the request carried a valid access key (the order point):
   the customer is standing at the counter or already seated, so contact
   details stay optional and payment may be card at the terminal. A guest
   order keeps every public check. */
function validateOrder(input, staff, overrides) {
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
  const items = input.items.map((raw) => validateItem(raw, lang, overrides));
  const totalQty = items.reduce((sum, it) => sum + it.qty, 0);
  if (totalQty > MAX_TOTAL_QTY) throw new HttpError(400, "invalid_order", "Order quantity is too large.");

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
  const order = validateOrder(input, !!role, await getMenuOverrides(env));
  /* Staff taking a table order at the counter need no QR token — the key
     is the proof. Guest table orders still need the signed token. */
  if (order.table && !role) await requireTableToken(request, env, order.table, input.tableToken);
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
  const result = await db.prepare(
    "UPDATE orders SET status = ?, updated_at = datetime('now') WHERE id = ? AND status = ?"
  ).bind(status, id, current.status).run();
  if (!result || !result.meta || !result.meta.changes) {
    throw new HttpError(409, "invalid_transition", "Order changed in the meantime; refresh the board.");
  }
  return json({ ok: true, role, order: await getOrder(db, id) }, 200, origin);
}

async function clearFinished(request, env, origin) {
  const role = await requireRole(request, env, ["admin"], "admin");
  const db = requireDb(env);
  const result = await db.prepare("DELETE FROM orders WHERE status IN ('done', 'cancelled')").run();
  return json({ ok: true, role, deleted: (result && result.meta && result.meta.changes) || 0 }, 200, origin);
}

/* Admin only: remove one order outright (a test order, a duplicate).
   POST rather than DELETE-with-body so every client can send the id. */
async function deleteOrder(request, env, origin) {
  const role = await requireRole(request, env, ["admin"], "admin");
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
  const dayKey = (ts) => new Date(ts).toISOString().slice(0, 10);
  const dailyMap = {};
  for (let t = from; t < to; t += 864e5) {
    const k = dayKey(t);
    if (!dailyMap[k]) dailyMap[k] = { date: k, revenue: 0, orders: 0 };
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
          name: MENU[it.id] ? MENU[it.id].name : { en: it.name, sk: it.name },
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
  return {
    type: "azzam-backup",
    version: VERSION,
    exportedAt: new Date().toISOString(),
    ordersCount: orders.length,
    orders,
    menuOverrides: publicOverrides(await getMenuOverrides(env)),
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
  return json({ ok: true, role, orders }, 201, origin);
}
async function systemInfo(request, env, origin) {
  const role = await requireRole(request, env, ["admin", "owner"], "admin");
  const db = requireDb(env);
  await ensureTables(db);
  const count = await db.prepare("SELECT COUNT(*) AS n, MAX(ts) AS last FROM orders").first();
  const overrides = await getMenuOverrides(env);
  const { results } = await db.prepare(
    "SELECT created_at, orders_count FROM backups ORDER BY created_at DESC LIMIT 14"
  ).all();
  return json({
    ok: true, role, version: VERSION,
    ordersTotal: count ? count.n : 0,
    lastOrderAt: count && count.last ? count.last : null,
    menuOverrides: Object.keys(overrides).length,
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
      const known = ["/", "/health", "/menu", "/orders", "/orders/status", "/orders/finished", "/orders/delete", "/admin/menu", "/admin/reports", "/admin/backup", "/admin/backup/run", "/admin/system", "/admin/table-qr", "/table/verify", "/payments/comgate", "/payments/comgate/webhook"];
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
    })());
  },
};
