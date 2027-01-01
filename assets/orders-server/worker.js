/**
 * AZZAM orders server — a single Cloudflare Worker backed by D1.
 *
 * What it does
 *   POST   /orders            Guest places an order (public, rate-limited,
 *                             validated, prices checked against the menu
 *                             catalogue below). Idempotent on the order id,
 *                             so a retry never creates a duplicate.
 *   GET    /orders            Staff list, newest first (staff key required).
 *   POST   /orders/status     Staff move an order along (staff key required).
 *   DELETE /orders/finished   Staff clear finished orders (staff key).
 *   GET    /health            Liveness + database check.
 *   POST   /payments/comgate  Stub for now: answers 501 until the Comgate
 *                             merchant account exists. See README.md.
 *
 * Secrets (set with `wrangler secret put`, never commit them):
 *   STAFF_KEY   Long random key the shop types once into the #/orders page.
 *               It is sent as `Authorization: Bearer <key>` and kept by the
 *               page in sessionStorage only.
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
const TRANSITIONS = {
  new: ["preparing", "cancelled"],
  preparing: ["ready", "cancelled"],
  ready: ["done", "cancelled"],
  done: [],
  cancelled: [],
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
  constructor(status, code, message) {
    super(message || code);
    this.status = status;
    this.code = code;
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

/* Constant-time staff-key check. Fails closed when STAFF_KEY is unset. */
async function isStaff(request, env) {
  if (!env.STAFF_KEY) return false;
  const match = /^Bearer\s+(.+)$/i.exec(request.headers.get("Authorization") || "");
  if (!match) return false;
  const [given, expected] = await Promise.all([sha256(match[1].trim()), sha256(env.STAFF_KEY)]);
  let diff = 0;
  for (let i = 0; i < given.length; i++) diff |= given[i] ^ expected[i];
  return diff === 0;
}

async function requireStaff(request, env) {
  if (!env.STAFF_KEY) {
    throw new HttpError(503, "server_not_configured", "STAFF_KEY secret is not set on the Worker.");
  }
  if (!(await isStaff(request, env))) {
    throw new HttpError(401, "staff_key_required", "A valid staff key is required.");
  }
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
  if (!env.STAFF_KEY) {
    /* Fail closed: without a staff key nobody could read the order back,
       so the site falls back to WhatsApp/email instead of losing it. */
    throw new HttpError(503, "server_not_configured", "STAFF_KEY secret is not set on the Worker.");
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
  await requireStaff(request, env);
  const db = requireDb(env);
  const url = new URL(request.url);
  let limit = Number(url.searchParams.get("limit") || 200);
  if (!Number.isInteger(limit) || limit < 1) limit = 200;
  limit = Math.min(limit, 200);
  const { results } = await db.prepare("SELECT * FROM orders ORDER BY ts DESC LIMIT ?").bind(limit).all();
  return json({ ok: true, orders: (results || []).map(rowToOrder) }, 200, origin);
}

async function updateStatus(request, env, origin) {
  await requireStaff(request, env);
  const db = requireDb(env);
  const body = await readJson(request);
  const id = cleanString(body && body.id, 80, "id");
  const status = body && body.status;
  if (!id || !STATUSES.includes(status)) {
    throw new HttpError(400, "invalid_status", "Body must be {\"id\": ..., \"status\": one of " + STATUSES.join(", ") + "}.");
  }
  const current = await getOrder(db, id);
  if (!current) throw new HttpError(404, "order_not_found", "No such order.");
  if (current.status === status) return json({ ok: true, order: current }, 200, origin);
  if (!TRANSITIONS[current.status].includes(status)) {
    throw new HttpError(409, "invalid_transition",
      "Order is " + current.status + " and cannot become " + status + ".");
  }
  const result = await db.prepare(
    "UPDATE orders SET status = ?, updated_at = datetime('now') WHERE id = ? AND status = ?"
  ).bind(status, id, current.status).run();
  if (!result || !result.meta || !result.meta.changes) {
    throw new HttpError(409, "invalid_transition", "Order changed in the meantime; refresh the board.");
  }
  return json({ ok: true, order: await getOrder(db, id) }, 200, origin);
}

async function clearFinished(request, env, origin) {
  await requireStaff(request, env);
  const db = requireDb(env);
  const result = await db.prepare("DELETE FROM orders WHERE status IN ('done', 'cancelled')").run();
  return json({ ok: true, deleted: (result && result.meta && result.meta.changes) || 0 }, 200, origin);
}

async function health(env, origin) {
  const db = requireDb(env);
  await db.prepare("SELECT 1 AS ok").first();
  return json({
    ok: true,
    service: "azzam-orders",
    staffKeyConfigured: !!env.STAFF_KEY,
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
        return json({ ok: true, service: "azzam-orders", endpoints: ["/health", "/orders", "/orders/status", "/orders/finished", "/payments/comgate"] }, 200, origin);
      }
      if (path === "/health" && method === "GET") return await health(env, origin);
      if (path === "/orders" && method === "POST") return await createOrder(request, env, origin);
      if (path === "/orders" && method === "GET") return await listOrders(request, env, origin);
      if (path === "/orders/status" && method === "POST") return await updateStatus(request, env, origin);
      if (path === "/orders/finished" && method === "DELETE") return await clearFinished(request, env, origin);
      if ((path === "/payments/comgate" || path === "/payments/comgate/webhook") && method === "POST") {
        /* Comgate stub: implemented once the merchant account is approved.
           It will create the order as pending payment, create the Comgate
           payment with the merchant secret (Worker secret, never in the
           page), answer {"redirectUrl": ...}, and only mark the order
           paid/new after verifying Comgate's webhook. Until then the site
           keeps PAYMENT.createPaymentEndpoint empty. */
        return json({ ok: false, error: "comgate_not_configured", message: "Card payment via Comgate is being activated." }, 501, origin);
      }
      const known = ["/", "/health", "/orders", "/orders/status", "/orders/finished", "/payments/comgate", "/payments/comgate/webhook"];
      if (known.includes(path)) throw new HttpError(405, "method_not_allowed", method + " is not allowed here.");
      throw new HttpError(404, "not_found", "No such endpoint.");
    } catch (err) {
      if (err instanceof HttpError) {
        return json({ ok: false, error: err.code, message: err.message }, err.status, origin || null);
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
