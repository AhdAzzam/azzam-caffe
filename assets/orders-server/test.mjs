/**
 * Offline tests for worker.js — a fake in-memory D1, no network, no
 * Cloudflare account. Run:  node test.mjs
 */
import worker from "./worker.js";

const STAFF_KEY = "test-staff-key-0123456789abcdef";
const ADMIN_KEY = "test-admin-key-0123456789abcdef";
const OWNER_KEY = "test-owner-key-0123456789abcdef";
const TABLE_TOKEN_SECRET = "test-table-token-secret-0123456789";
/* Same signing the Worker uses, so tests can mint a genuine table link. */
async function tableToken(n, secret) {
  const key = await crypto.subtle.importKey("raw",
    new TextEncoder().encode(secret || TABLE_TOKEN_SECRET),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key,
    new TextEncoder().encode("azzam-table:" + n));
  return Buffer.from(sig).toString("base64url").slice(0, 16);
}
const ORIGIN = "https://ahdazzam.github.io";

/* Minimal D1 stand-in covering exactly the statements worker.js prepares. */
function fakeDb() {
  const rows = new Map();
  const menuRows = new Map();
  const bundleRows = new Map();
  const activityRows = [];
  const backupRows = [];
  function prepare(sql) {
    let args = [];
    const stmt = {
      bind(...a) { args = a; return stmt; },
      async first() {
        if (sql.startsWith("SELECT 1")) return { ok: 1 };
        if (sql.startsWith("SELECT COUNT(*)")) {
          const list = [...rows.values()];
          return { n: list.length, last: list.length ? Math.max(...list.map((o) => o.ts)) : null };
        }
        if (sql.startsWith("SELECT * FROM orders WHERE id")) return rows.get(args[0]) || null;
        throw new Error("fakeDb: unexpected first(): " + sql);
      },
      async all() {
        if (sql.startsWith("PRAGMA table_info(menu_overrides)")) {
          return { results: ["product_id", "price", "available", "updated_at", "updated_by"]
            .map((name) => ({ name })) };
        }
        if (sql.startsWith("SELECT * FROM bundles")) {
          const list = [...bundleRows.values()]
            .filter((b) => !sql.includes("WHERE active") || b.active !== 0)
            .sort((a, b) => a.created_at - b.created_at);
          return { results: list };
        }
        if (sql.startsWith("SELECT id, ts, type, role, data_json FROM activity_log")) {
          return { results: activityRows.slice()
            .sort((a, b) => b.ts - a.ts || b.id - a.id).slice(0, args[0]) };
        }
        if (sql.startsWith("SELECT product_id, price, available")) {
          return { results: [...menuRows.values()] };
        }
        if (sql.startsWith("SELECT created_at, orders_count FROM backups")) {
          return { results: backupRows.slice().sort((a, b) => b.created_at - a.created_at).slice(0, 14) };
        }
        if (sql.startsWith("SELECT ts, status")) {
          const list = [...rows.values()]
            .filter((o) => o.ts >= args[0] && o.ts < args[1])
            .sort((a, b) => a.ts - b.ts);
          return { results: list };
        }
        if (sql.startsWith("SELECT * FROM orders ORDER BY ts DESC")) {
          const list = [...rows.values()].sort((a, b) => b.ts - a.ts).slice(0, args[0]);
          return { results: list };
        }
        throw new Error("fakeDb: unexpected all(): " + sql);
      },
      async run() {
        if (sql.startsWith("CREATE TABLE") || sql.startsWith("CREATE INDEX") ||
            sql.startsWith("ALTER TABLE")) return { meta: { changes: 0 } };
        if (sql.startsWith("INSERT INTO bundles")) {
          const [id, name_en, name_sk, description_en, description_sk,
            discount_percent, active, items_json, created_at, updated_at, updated_by] = args;
          const existing = bundleRows.get(id);
          bundleRows.set(id, { id, name_en, name_sk, description_en, description_sk,
            discount_percent, active, items_json,
            created_at: existing ? existing.created_at : created_at,
            updated_at, updated_by });
          return { meta: { changes: 1 } };
        }
        if (sql.startsWith("DELETE FROM bundles")) {
          return { meta: { changes: bundleRows.delete(args[0]) ? 1 : 0 } };
        }
        if (sql.startsWith("INSERT INTO activity_log")) {
          activityRows.push({ id: activityRows.length + 1, ts: args[0],
            type: args[1], role: args[2], data_json: args[3] });
          return { meta: { changes: 1 } };
        }
        if (sql.startsWith("DELETE FROM activity_log")) {
          const before = activityRows.length;
          for (let i = activityRows.length - 1; i >= 0; i--) {
            if (activityRows[i].ts < args[0]) activityRows.splice(i, 1);
          }
          return { meta: { changes: before - activityRows.length } };
        }
        if (sql.startsWith("UPDATE menu_overrides SET stock = stock -")) {
          const [qty, product_id, needed] = args;
          const row = menuRows.get(product_id);
          if (!row || row.stock == null || row.stock < needed) return { meta: { changes: 0 } };
          row.stock -= qty;
          return { meta: { changes: 1 } };
        }
        if (sql.startsWith("UPDATE menu_overrides SET stock = stock +")) {
          const [qty, product_id] = args;
          const row = menuRows.get(product_id);
          if (!row || row.stock == null) return { meta: { changes: 0 } };
          row.stock += qty;
          return { meta: { changes: 1 } };
        }
        if (sql.startsWith("INSERT INTO menu_overrides")) {
          const [product_id, price, available, stock, updated_by] = args;
          menuRows.set(product_id, { product_id, price, available, stock, updated_by,
            updated_at: new Date().toISOString() });
          return { meta: { changes: 1 } };
        }
        if (sql.startsWith("DELETE FROM menu_overrides")) {
          return { meta: { changes: menuRows.delete(args[0]) ? 1 : 0 } };
        }
        if (sql.startsWith("INSERT INTO backups")) {
          backupRows.push({ id: backupRows.length + 1, created_at: args[0],
            orders_count: args[1], payload_json: args[2] });
          return { meta: { changes: 1 } };
        }
        if (sql.startsWith("DELETE FROM backups")) {
          backupRows.sort((a, b) => b.created_at - a.created_at);
          backupRows.length = Math.min(backupRows.length, 14);
          return { meta: { changes: 0 } };
        }
        if (sql.startsWith("INSERT INTO orders")) {
          const [id, no, ts, status, lang, table_no, name, email, phone, note,
            pickup, pickup_mode, items_json, subtotal, delivery, total,
            delivery_method, pay_method] = args;
          if (rows.has(id)) return { meta: { changes: 0 } };
          rows.set(id, { id, no, ts, status, lang, table_no, name, email, phone,
            note, pickup, pickup_mode, items_json, subtotal, delivery, total,
            delivery_method, pay_method });
          return { meta: { changes: 1 } };
        }
        if (sql.startsWith("UPDATE orders SET status")) {
          const [status, id, from] = args;
          const row = rows.get(id);
          if (!row || row.status !== from) return { meta: { changes: 0 } };
          row.status = status;
          return { meta: { changes: 1 } };
        }
        if (sql.startsWith("DELETE FROM orders WHERE status IN")) {
          let changes = 0;
          for (const [id, row] of rows) {
            if ((row.status === "done" || row.status === "cancelled") &&
                (args.length === 0 || row.ts < args[0])) { rows.delete(id); changes++; }
          }
          return { meta: { changes } };
        }
        if (sql.startsWith("DELETE FROM orders WHERE id")) {
          const had = rows.delete(args[0]);
          return { meta: { changes: had ? 1 : 0 } };
        }
        if (sql.startsWith("DELETE FROM orders WHERE ts")) {
          let changes = 0;
          for (const [id, row] of rows) if (row.ts < args[0]) { rows.delete(id); changes++; }
          return { meta: { changes } };
        }
        throw new Error("fakeDb: unexpected run(): " + sql);
      },
    };
    return stmt;
  }
  return { prepare, rows };
}

function makeEnv(overrides) {
  return Object.assign({
    DB: fakeDb(),
    STAFF_KEY,
    ADMIN_KEY,
    OWNER_KEY,
    TABLE_TOKEN_SECRET,
    ALLOWED_ORIGINS: ORIGIN,
  }, overrides || {});
}

async function call(env, method, path, { body, key, origin } = {}) {
  const headers = {};
  if (origin !== null) headers.Origin = origin || ORIGIN;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (key) headers.Authorization = "Bearer " + key;
  const res = await worker.fetch(new Request("https://azzam-orders.example.workers.dev" + path, {
    method, headers, body: body !== undefined ? JSON.stringify(body) : undefined,
  }), env);
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* 204 etc. */ }
  return { status: res.status, data, headers: res.headers };
}

let passed = 0, failed = 0;
function check(name, cond, extra) {
  if (cond) { passed++; console.log("  ok  " + name); }
  else { failed++; console.log("FAIL  " + name + (extra ? " — " + extra : "")); }
}

const tableOrder = {
  id: "otest000000000001", lang: "en", table: 7, tableToken: await tableToken(7), name: "", email: "", phone: "",
  note: "Less sugar please", pickup: null, pickupMode: "table",
  items: [
    { id: "d-arabic", name: "Arabic Coffee", variant: "Less sugar", grind: "std",
      options: { sugar: "sugarLess", cardamom: "yes" }, qty: 2, price: 3.80 },
    { id: "x-baklava", name: "Pistachio Baklava", variant: "2 pieces", grind: "std",
      options: {}, qty: 1, price: 4.50 },
  ],
  subtotal: 12.10, delivery: 0, total: 12.10,
  deliveryMethod: "table", payMethod: "cod",
};

const env = makeEnv();

console.log("health + routing");
let r = await call(env, "GET", "/health");
check("health ok", r.status === 200 && r.data.ok === true);
check("health is minimal: no version, no key configuration, no values",
  !("version" in r.data) && !("keysConfigured" in r.data) &&
  !("staffKeyConfigured" in r.data) && !JSON.stringify(r.data).includes(STAFF_KEY));
check("security headers on API answers",
  r.headers.get("Content-Security-Policy") === "default-src 'none'; sandbox" &&
  (r.headers.get("Strict-Transport-Security") || "").includes("max-age=31536000") &&
  r.headers.get("X-Content-Type-Options") === "nosniff" &&
  r.headers.get("X-Frame-Options") === "DENY" &&
  r.headers.get("Cache-Control") === "no-store");
r = await call(env, "GET", "/");
check("root lists no endpoints", r.status === 200 && !("endpoints" in r.data) && !("version" in r.data));
r = await call(env, "GET", "/nope");
check("unknown route 404", r.status === 404 && r.data.error === "not_found");
r = await call(env, "PUT", "/orders");
check("wrong method 405", r.status === 405);
r = await call(env, "OPTIONS", "/orders");
check("preflight 204 + CORS", r.status === 204 &&
  r.headers.get("Access-Control-Allow-Origin") === ORIGIN);
r = await call(env, "GET", "/orders", { key: STAFF_KEY, origin: "https://evil.example" });
check("foreign origin blocked", r.status === 403 && r.data.error === "origin_not_allowed");

console.log("guest order intake");
r = await call(env, "POST", "/orders", { body: tableOrder });
check("table order created", r.status === 201 &&
  r.data.order.status === "new" && /^AZ-/.test(r.data.order.no), JSON.stringify(r.data));
check("server total authoritative", r.data.order.total === 12.10);
check("receipt leaks no personal data", !("name" in r.data.order) &&
  !("email" in r.data.order) && !("phone" in r.data.order) && !("note" in r.data.order));
const orderId = r.data.order.id, orderNo = r.data.order.no;

r = await call(env, "POST", "/orders", { body: tableOrder });
check("retry is idempotent", r.status === 200 && r.data.duplicate === true &&
  r.data.order.no === orderNo);
check("duplicate receipt leaks no personal data", !("name" in r.data.order) &&
  !("email" in r.data.order) && !("phone" in r.data.order) && !("items" in r.data.order));

r = await call(env, "POST", "/orders", { body: { ...tableOrder, id: "otest000000000002", total: 0.01 } });
check("tampered total rejected", r.status === 400 && r.data.error === "total_mismatch");
r = await call(env, "POST", "/orders", { body: { ...tableOrder, id: "otest000000000003",
  items: [{ id: "d-latte", qty: 1, price: 0.10, options: {} }], total: 0.10 } });
check("tampered item price rejected", r.status === 400 && r.data.error === "price_mismatch");
r = await call(env, "POST", "/orders", { body: { ...tableOrder, id: "otest000000000004",
  items: [{ id: "soon-coldbrew", qty: 1, price: 0, options: {} }], total: 0 } });
check("coming-soon item rejected", r.status === 400 && r.data.error === "unknown_item");
r = await call(env, "POST", "/orders", { body: { ...tableOrder, id: "otest000000000005",
  items: [{ id: "d-espresso", qty: 1, price: 3.00, options: { milk: "oat" } }], total: 3.00 } });
check("unoffered option rejected", r.status === 400 && r.data.error === "invalid_option");
r = await call(env, "POST", "/orders", { body: { ...tableOrder, id: "otest000000000006", table: 21 } });
check("table out of range rejected", r.status === 400);
r = await call(env, "POST", "/orders", { body: { ...tableOrder, id: "otest000000000007", payMethod: "comgate" } });
check("fake card order rejected", r.status === 400);
r = await call(env, "POST", "/orders", { body: { ...tableOrder, id: "otest000000000008", items: [] } });
check("empty order rejected", r.status === 400);

console.log("pickup validation");
const pickupOrder = {
  id: "otest000000001001", lang: "sk", table: null, name: "Ahd Azzam",
  email: "ahd@example.com", phone: "+421 900 123 456", note: "",
  pickup: "Pripravené okolo 10:30", pickupMode: "30",
  items: [{ id: "arabic", name: "Arabská s kardamónom", variant: "250 g, Jemné na džezvu",
    grind: "cezve", options: {}, qty: 1, price: 13.90 }],
  subtotal: 13.90, delivery: 0, total: 13.90, deliveryMethod: "pickup", payMethod: "cod",
};
r = await call(env, "POST", "/orders", { body: pickupOrder });
check("pickup order created", r.status === 201 && r.data.order.total === 13.90);
r = await call(env, "POST", "/orders", { body: { ...pickupOrder, id: "otest000000001002", phone: "" } });
check("pickup without phone rejected", r.status === 400);
r = await call(env, "POST", "/orders", { body: { ...pickupOrder, id: "otest000000001003", email: "not-an-email" } });
check("pickup with bad email rejected", r.status === 400);

console.log("staff board + access-key roles");
r = await call(env, "GET", "/orders");
check("list without key 401", r.status === 401 && r.data.error === "access_key_required");
r = await call(env, "GET", "/orders", { key: "wrong-key" });
check("list with wrong key 401", r.status === 401);
r = await call(env, "GET", "/orders", { key: STAFF_KEY });
check("list with staff key returns both orders, newest first, role named",
  r.status === 200 && r.data.role === "staff" &&
  r.data.orders.length === 2 && r.data.orders[0].id === "otest000000001001");
r = await call(env, "GET", "/orders", { key: ADMIN_KEY });
check("admin key lists as admin", r.status === 200 && r.data.role === "admin");
r = await call(env, "GET", "/orders", { key: OWNER_KEY });
check("owner key lists as owner", r.status === 200 && r.data.role === "owner");
check("stored item names/prices come from the catalogue",
  r.data.orders[0].items[0].name === "Arabská s kardamónom" &&
  r.data.orders[1].table === 7 &&
  r.data.orders[1].items[0].name === "Arabic Coffee" &&
  r.data.orders[1].items[0].price === 3.80);

r = await call(env, "POST", "/orders/status", { body: { id: orderId, status: "ready" }, key: STAFF_KEY });
check("skipping a step 409", r.status === 409 && r.data.error === "invalid_transition");
for (const status of ["preparing", "ready", "done"]) {
  r = await call(env, "POST", "/orders/status", { body: { id: orderId, status }, key: STAFF_KEY });
  check("advance to " + status, r.status === 200 && r.data.order.status === status);
}
r = await call(env, "POST", "/orders/status", { body: { id: orderId, status: "preparing" }, key: STAFF_KEY });
check("done cannot jump back two steps 409", r.status === 409);
r = await call(env, "POST", "/orders/status", { body: { id: "missing1", status: "preparing" }, key: STAFF_KEY });
check("unknown order 404", r.status === 404);
r = await call(env, "POST", "/orders/status", { body: { id: "otest000000001001", status: "cancelled" } });
check("status without key 401", r.status === 401);

console.log("admin full access + owner read-only");
r = await call(env, "POST", "/orders/status", { body: { id: "otest000000001001", status: "cancelled" }, key: STAFF_KEY });
check("staff cannot cancel (403, needs admin)",
  r.status === 403 && r.data.error === "insufficient_role" && r.data.required === "admin");
r = await call(env, "POST", "/orders/status", { body: { id: orderId, status: "ready" }, key: STAFF_KEY });
check("staff cannot move an order back (403, needs admin)",
  r.status === 403 && r.data.error === "insufficient_role" && r.data.required === "admin");
r = await call(env, "POST", "/orders/status", { body: { id: orderId, status: "ready" }, key: OWNER_KEY });
check("owner cannot move an order back (403, read-only)",
  r.status === 403 && r.data.error === "insufficient_role");
r = await call(env, "POST", "/orders/status", { body: { id: orderId, status: "ready" }, key: ADMIN_KEY });
check("admin moves done back to ready", r.status === 200 && r.data.order.status === "ready" && r.data.role === "admin");
r = await call(env, "POST", "/orders/status", { body: { id: orderId, status: "done" }, key: STAFF_KEY });
check("staff moves it forward again", r.status === 200 && r.data.order.status === "done");
r = await call(env, "POST", "/orders/status", { body: { id: "otest000000001001", status: "cancelled" }, key: ADMIN_KEY });
check("admin cancels an active order", r.status === 200 && r.data.order.status === "cancelled");
r = await call(env, "POST", "/orders/status", { body: { id: "otest000000001001", status: "new" }, key: OWNER_KEY });
check("owner cannot reopen (403, read-only)", r.status === 403 && r.data.error === "insufficient_role");
r = await call(env, "POST", "/orders/status", { body: { id: "otest000000001001", status: "new" }, key: ADMIN_KEY });
check("admin reopens a cancelled order", r.status === 200 && r.data.order.status === "new");

r = await call(env, "DELETE", "/orders/finished", { key: STAFF_KEY });
check("staff cannot clear finished (403, needs admin)",
  r.status === 403 && r.data.error === "insufficient_role" && r.data.required === "admin");
r = await call(env, "DELETE", "/orders/finished", { key: ADMIN_KEY });
check("admin clear finished deletes done only", r.status === 200 && r.data.deleted === 1);
r = await call(env, "GET", "/orders", { key: STAFF_KEY });
check("pickup order still on board", r.data.orders.length === 1 && r.data.orders[0].id === "otest000000001001");

r = await call(env, "POST", "/orders/delete", { body: { id: "otest000000001001" }, key: STAFF_KEY });
check("staff cannot delete an order (403, needs admin)",
  r.status === 403 && r.data.error === "insufficient_role" && r.data.required === "admin");
r = await call(env, "POST", "/orders/delete", { body: { id: "otest000000001001" }, key: OWNER_KEY });
check("owner cannot delete an order (403, read-only)",
  r.status === 403 && r.data.error === "insufficient_role" && r.data.required === "admin");
r = await call(env, "DELETE", "/orders/finished", { key: OWNER_KEY });
check("owner cannot clear finished (403, read-only)",
  r.status === 403 && r.data.error === "insufficient_role" && r.data.required === "admin");
r = await call(env, "POST", "/orders/delete", { body: { id: "otest000000001001" }, key: ADMIN_KEY });
check("admin deletes an order outright", r.status === 200 && r.data.deleted === 1);
r = await call(env, "POST", "/orders/delete", { body: { id: "otest000000001001" }, key: ADMIN_KEY });
check("deleting a missing order 404", r.status === 404);
r = await call(env, "GET", "/orders", { key: OWNER_KEY });
check("owner still sees the (empty) board after admin delete", r.status === 200 && r.data.orders.length === 0);

console.log("table QR sheet (admin only)");
r = await call(env, "GET", "/admin/table-qr");
check("QR sheet without key 401", r.status === 401 && r.data.error === "access_key_required");
r = await call(env, "GET", "/admin/table-qr", { key: STAFF_KEY });
check("staff cannot see QR sheet (403, needs admin)",
  r.status === 403 && r.data.error === "insufficient_role" && r.data.required === "admin" &&
  !("tables" in r.data));
r = await call(env, "GET", "/admin/table-qr", { key: ADMIN_KEY });
check("admin gets all 20 table codes", r.status === 200 && r.data.role === "admin" &&
  Object.keys(r.data.tables).length === 20 &&
  typeof r.data.tables["1"] === "string" && typeof r.data.tables["20"] === "string");
r = await call(env, "GET", "/admin/table-qr", { key: OWNER_KEY });
check("owner gets the QR sheet too", r.status === 200 && r.data.role === "owner");
check("generated codes are 37x37 packed matrices, distinct per table", (() => {
  const seen = new Set();
  for (let n = 1; n <= 20; n++) {
    const raw = Buffer.from(r.data.tables[String(n)], "base64");
    if (raw.length !== 172) return false; /* 37*37 bits, padded */
    const bits = [...raw].map((b) => b.toString(2).padStart(8, "0")).join("");
    if (!bits.startsWith("11111110")) return false; /* finder pattern row */
    if (seen.has(bits)) return false;
    seen.add(bits);
  }
  return seen.size === 20;
})());

console.log("signed table links");
const goodToken = await tableToken(7);
r = await call(env, "GET", "/table/verify?table=7&t=" + goodToken);
check("genuine table link verifies", r.status === 200 && r.data.table === 7);
r = await call(env, "GET", "/table/verify?table=7&t=guessed-token-0000");
check("guessed token refused", r.status === 403 && r.data.error === "invalid_table_link");
r = await call(env, "GET", "/table/verify?table=8&t=" + goodToken);
check("token for another table refused", r.status === 403 && r.data.error === "invalid_table_link");
r = await call(env, "POST", "/orders", { body: { ...tableOrder, id: "otest000000003001", tableToken: undefined } });
check("table order without token refused", r.status === 403 && r.data.error === "invalid_table_link");
r = await call(env, "POST", "/orders", { body: { ...tableOrder, id: "otest000000003002", tableToken: "guessed-token-0000" } });
check("table order with guessed token refused", r.status === 403 && r.data.error === "invalid_table_link");
const noTokenSecretEnv = makeEnv({ TABLE_TOKEN_SECRET: undefined });
r = await call(noTokenSecretEnv, "GET", "/admin/table-qr", { key: ADMIN_KEY });
check("QR sheet without token secret fails closed 503",
  r.status === 503 && r.data.error === "server_not_configured");
r = await call(noTokenSecretEnv, "POST", "/orders", { body: { ...tableOrder, id: "otest000000003003" } });
check("table order without token secret fails closed 503", r.status === 503);

console.log("order point (staff orders)");
const posCounter = {
  id: "otest000000004001", lang: "en", source: "pos", table: null, name: "Martin",
  email: "", phone: "", note: "", pickup: null, pickupMode: "counter",
  items: [{ id: "d-cappuccino", name: "Cappuccino", variant: "180 ml", grind: "std",
    options: { milk: "oat", sugar: "sugarNone", shot: "no" }, qty: 2, price: 3.90 }],
  subtotal: 7.80, delivery: 0, total: 7.80, deliveryMethod: "pickup", payMethod: "card",
};
r = await call(env, "POST", "/orders", { body: posCounter, key: STAFF_KEY });
check("staff counter order, no contact details, card at terminal",
  r.status === 201 && r.data.order.total === 7.80, JSON.stringify(r.data));
r = await call(env, "POST", "/orders", { body: { ...posCounter, id: "otest000000004002",
  table: 5, pickupMode: "table", payMethod: "cod" }, key: STAFF_KEY });
check("staff table order needs no QR token", r.status === 201, JSON.stringify(r.data));
r = await call(env, "POST", "/orders", { body: { ...posCounter, id: "otest000000004003" } });
check("order-point order without key 401", r.status === 401 && r.data.error === "access_key_required");
r = await call(env, "POST", "/orders", { body: { ...posCounter, id: "otest000000004004" }, key: "wrong-key" });
check("order-point order with wrong key 401", r.status === 401);
r = await call(env, "POST", "/orders", { body: { ...pickupOrder, id: "otest000000004005",
  payMethod: "card" } });
check("guest cannot fake a card order", r.status === 400);
r = await call(env, "POST", "/orders", { body: { ...posCounter, id: "otest000000004006",
  payMethod: "comgate" }, key: STAFF_KEY });
check("staff cannot fake a Comgate order either", r.status === 400);
r = await call(env, "POST", "/orders", { body: { ...pickupOrder, id: "otest000000004007",
  pickupMode: "counter" } });
check("guest cannot use counter mode", r.status === 400);
r = await call(env, "GET", "/orders", { key: STAFF_KEY });
check("counter order reads back as counter + card",
  r.data.orders.some((o) => o.id === "otest000000004001" &&
    o.pickupMode === "counter" && o.payMethod === "card" && o.table === null));

console.log("fail-closed + stub + limits");
const noKeyEnv = makeEnv({ STAFF_KEY: undefined, ADMIN_KEY: undefined, OWNER_KEY: undefined });
r = await call(noKeyEnv, "POST", "/orders", { body: { ...tableOrder, id: "otest000000002001" } });
check("no access key at all -> intake 503", r.status === 503 && r.data.error === "server_not_configured");
const ownerOnlyEnv = makeEnv({ STAFF_KEY: undefined, ADMIN_KEY: undefined });
r = await call(ownerOnlyEnv, "POST", "/orders", { body: { ...tableOrder, id: "otest000000002004" } });
check("guest orders still land with only the owner key set", r.status === 201);
r = await call(ownerOnlyEnv, "GET", "/orders", { key: OWNER_KEY });
check("owner key alone reads the board", r.status === 200 && r.data.role === "owner");
r = await call(env, "POST", "/orders", { body: { ...tableOrder, id: "otest000000002005", source: "pos" }, key: OWNER_KEY });
check("owner cannot take an order-point order (403, read-only)",
  r.status === 403 && r.data.error === "insufficient_role");
r = await call(env, "POST", "/orders/status", { body: { id: "otest000000002004", status: "preparing" }, key: OWNER_KEY });
check("owner cannot move an order forward either (403, read-only)",
  r.status === 403 && r.data.error === "insufficient_role");
r = await call(env, "POST", "/payments/comgate", { body: { total: 10 } });
check("Comgate stub 501", r.status === 501 && r.data.error === "comgate_not_configured");
const limitedEnv = makeEnv({ ORDER_RATE_LIMITER: { limit: async () => ({ success: false }) } });
r = await call(limitedEnv, "POST", "/orders", { body: { ...tableOrder, id: "otest000000002002" } });
check("rate limit 429", r.status === 429 && r.data.error === "rate_limited");
r = await call(env, "POST", "/orders", { body: { ...tableOrder, id: "otest000000002003", note: "x".repeat(40000) } });
check("oversized body 413", r.status === 413);

console.log("menu dashboard (prices + availability)");
r = await call(env, "GET", "/menu");
check("public menu starts with no overrides", r.status === 200 && r.data.overrides.length === 0);
r = await call(env, "POST", "/admin/menu", { body: { items: [{ id: "d-espresso", price: 2.50 }] }, key: STAFF_KEY });
check("staff cannot change prices (403)", r.status === 403 && r.data.error === "insufficient_role");
r = await call(env, "POST", "/admin/menu", { body: { items: [{ id: "d-espresso", available: false }] }, key: OWNER_KEY });
check("owner cannot change the menu (403 read-only)", r.status === 403);
r = await call(env, "POST", "/admin/menu", { body: { items: [{ id: "d-espresso", price: 2.50 }] }, key: ADMIN_KEY });
check("admin publishes a new price", r.status === 200 &&
  r.data.overrides.some((o) => o.id === "d-espresso" && o.price === 2.50), JSON.stringify(r.data));
r = await call(env, "GET", "/menu");
check("guests see the published price", r.data.overrides.some((o) => o.id === "d-espresso" && o.price === 2.50));
const espressoOrder = (id, price) => ({
  id, lang: "en", table: null, name: "Guest", email: "g@example.com", phone: "+421900000000",
  note: "", pickup: null, pickupMode: "asap",
  items: [{ id: "d-espresso", name: "Espresso", variant: "60 ml", grind: "std", options: {}, qty: 1, price }],
  subtotal: price, delivery: 0, total: price, deliveryMethod: "pickup", payMethod: "cod",
});
r = await call(env, "POST", "/orders", { body: espressoOrder("otest000000005001", 2.20) });
check("old price rejected after publish", r.status === 400 && r.data.error === "price_mismatch");
r = await call(env, "POST", "/orders", { body: espressoOrder("otest000000005002", 2.50) });
check("new price accepted and charged", r.status === 201 && r.data.order.total === 2.50);
r = await call(env, "POST", "/admin/menu", { body: { items: [{ id: "d-espresso", available: false }] }, key: STAFF_KEY });
check("staff switches an item off", r.status === 200 &&
  r.data.overrides.some((o) => o.id === "d-espresso" && o.available === false && o.price === 2.50));
r = await call(env, "POST", "/orders", { body: espressoOrder("otest000000005003", 2.50) });
check("sold-out item refused by the server (409)", r.status === 409 && r.data.error === "item_unavailable");
r = await call(env, "POST", "/admin/menu", { body: { items: [{ id: "d-espresso", price: 2.20, available: true }] }, key: ADMIN_KEY });
check("back to standard removes the override", r.status === 200 && r.data.overrides.length === 0);
r = await call(env, "POST", "/admin/menu", { body: { items: [{ id: "nope", available: false }] }, key: ADMIN_KEY });
check("unknown menu item rejected", r.status === 400 && r.data.error === "unknown_item");

console.log("bundles + stock + latest activity");
const shopEnv = makeEnv();
const bundleBody = {
  name: { en: "Arabic & Baklava", sk: "Arabská a baklava" },
  description: { en: "Coffee and something sweet.", sk: "Káva a niečo sladké." },
  discountPercent: 20,
  active: true,
  items: [{ id: "d-arabic", qty: 1 }, { id: "x-baklava", qty: 1 }],
};
r = await call(shopEnv, "POST", "/admin/bundles", { body: bundleBody, key: STAFF_KEY });
check("staff cannot create bundles (403, admin only)",
  r.status === 403 && r.data.error === "insufficient_role" && r.data.required === "admin");
r = await call(shopEnv, "POST", "/admin/bundles", { body: bundleBody, key: OWNER_KEY });
check("owner cannot create bundles (403 read-only)", r.status === 403);
r = await call(shopEnv, "POST", "/admin/bundles", { body: bundleBody, key: ADMIN_KEY });
check("admin creates a discounted bundle, priced by the server",
  r.status === 201 && r.data.bundle.regularPrice === 8.00 &&
  r.data.bundle.price === 6.40 && r.data.bundle.savings === 1.60,
  JSON.stringify(r.data));
const bundleId = r.data.bundle.id;
r = await call(shopEnv, "GET", "/menu");
check("active bundle appears in the public menu",
  r.data.bundles.length === 1 && r.data.bundles[0].sellableId === "bundle:" + bundleId &&
  r.data.bundles[0].price === 6.40 && r.data.bundles[0].available === true);
const guestOrder = (id, items, total) => ({
  id, lang: "en", table: null, name: "Guest", email: "g@example.com",
  phone: "+421900000000", note: "", pickup: null, pickupMode: "asap",
  items, subtotal: total, delivery: 0, total,
  deliveryMethod: "pickup", payMethod: "cod",
});
r = await call(shopEnv, "POST", "/orders", { body: guestOrder("otest000000007001",
  [{ id: "bundle:" + bundleId, qty: 1, price: 1.00, options: {} }], 1.00) });
check("tampered bundle discount price rejected",
  r.status === 400 && r.data.error === "price_mismatch");
r = await call(shopEnv, "POST", "/orders", { body: guestOrder("otest000000007002",
  [{ id: "bundle:" + bundleId, qty: 1, price: 6.40, options: {} }], 6.40) });
check("bundle is orderable at the server discount", r.status === 201 && r.data.order.total === 6.40);
r = await call(shopEnv, "GET", "/orders", { key: STAFF_KEY });
check("board sees bundle components for preparation",
  r.data.orders[0].items[0].type === "bundle" &&
  r.data.orders[0].items[0].components.length === 2 &&
  Math.abs(r.data.orders[0].items[0].components
    .reduce((sum, c) => sum + c.allocatedPrice, 0) - 6.40) < 0.001);

r = await call(shopEnv, "POST", "/admin/menu",
  { body: { items: [{ id: "d-espresso", stock: 2 }] }, key: STAFF_KEY });
check("staff cannot change stock (403, admin only)",
  r.status === 403 && r.data.error === "insufficient_role" && r.data.required === "admin");
r = await call(shopEnv, "POST", "/admin/menu",
  { body: { items: [{ id: "d-espresso", stock: 2 }] }, key: OWNER_KEY });
check("owner cannot change stock (403 read-only)", r.status === 403);
r = await call(shopEnv, "POST", "/admin/menu",
  { body: { items: [{ id: "d-espresso", stock: 2 }] }, key: ADMIN_KEY });
check("admin sets tracked stock", r.status === 200 &&
  r.data.overrides.some((o) => o.id === "d-espresso" && o.stock === 2 && o.lowStock === true));
r = await call(shopEnv, "POST", "/orders", { body: guestOrder("otest000000007003",
  [{ id: "d-espresso", qty: 3, price: 2.20, options: {} }], 6.60) });
check("ordering more than stock is refused",
  r.status === 409 && r.data.error === "insufficient_stock");
r = await call(shopEnv, "POST", "/orders", { body: guestOrder("otest000000007004",
  [{ id: "d-espresso", qty: 2, price: 2.20, options: {} }], 4.40) });
check("ordering the last stock succeeds", r.status === 201);
r = await call(shopEnv, "GET", "/menu");
check("stock zero makes the item unavailable to guests",
  r.data.overrides.some((o) => o.id === "d-espresso" && o.stock === 0 && o.available === false));
r = await call(shopEnv, "POST", "/orders", { body: guestOrder("otest000000007005",
  [{ id: "d-espresso", qty: 1, price: 2.20, options: {} }], 2.20) });
check("sold-out-by-stock item is refused", r.status === 409);
r = await call(shopEnv, "POST", "/orders/status",
  { body: { id: "otest000000007004", status: "cancelled" }, key: ADMIN_KEY });
check("admin cancels the stock-holding order", r.status === 200);
r = await call(shopEnv, "GET", "/admin/catalog", { key: OWNER_KEY });
check("cancelling returns tracked stock (owner reads exact counts)",
  r.status === 200 && r.data.role === "owner" &&
  r.data.overrides.some((o) => o.id === "d-espresso" && o.stock === 2));
r = await call(shopEnv, "POST", "/orders/status",
  { body: { id: "otest000000007004", status: "new" }, key: ADMIN_KEY });
check("reopening reserves the stock again", r.status === 200);
r = await call(shopEnv, "GET", "/admin/catalog", { key: ADMIN_KEY });
check("reopened order holds stock again",
  r.data.overrides.some((o) => o.id === "d-espresso" && o.stock === 0));
r = await call(shopEnv, "POST", "/orders/delete",
  { body: { id: "otest000000007004" }, key: ADMIN_KEY });
check("admin deletes the active order", r.status === 200);
r = await call(shopEnv, "GET", "/admin/catalog", { key: ADMIN_KEY });
check("deleting an active order returns its stock",
  r.data.overrides.some((o) => o.id === "d-espresso" && o.stock === 2));

r = await call(shopEnv, "POST", "/admin/menu", { body: { items: [
  { id: "d-arabic", stock: 1 }, { id: "x-baklava", stock: 5 },
  { id: "d-espresso", stock: 25 },
] }, key: ADMIN_KEY });
check("admin sets component stock", r.status === 200);
r = await call(shopEnv, "GET", "/menu");
check("bundle availability follows component stock; healthy counts stay private",
  r.data.bundles[0].maxQty === 1 && r.data.bundles[0].available === true &&
  r.data.overrides.some((o) => o.id === "d-espresso" && o.stock === null && o.stockTracked === true));
r = await call(shopEnv, "GET", "/admin/catalog", { key: STAFF_KEY });
check("dashboard catalog carries exact stock for every role that can read",
  r.data.overrides.some((o) => o.id === "d-espresso" && o.stock === 25));
r = await call(shopEnv, "POST", "/orders", { body: guestOrder("otest000000007006",
  [{ id: "bundle:" + bundleId, qty: 2, price: 6.40, options: {} }], 12.80) });
check("bundle quantity beyond component stock is refused",
  r.status === 409 && r.data.error === "insufficient_stock");
r = await call(shopEnv, "POST", "/orders", { body: guestOrder("otest000000007007",
  [{ id: "bundle:" + bundleId, qty: 1, price: 6.40, options: {} }], 6.40) });
check("last bundle sells", r.status === 201);
r = await call(shopEnv, "GET", "/menu");
check("bundle sells out when a component runs out",
  r.data.bundles[0].available === false && r.data.bundles[0].maxQty === 0);
r = await call(shopEnv, "POST", "/orders/status",
  { body: { id: "otest000000007007", status: "cancelled" }, key: ADMIN_KEY });
check("cancelling a bundle order succeeds", r.status === 200);
r = await call(shopEnv, "GET", "/admin/catalog", { key: ADMIN_KEY });
check("cancelling a bundle returns every component",
  r.data.overrides.some((o) => o.id === "d-arabic" && o.stock === 1) &&
  r.data.overrides.some((o) => o.id === "x-baklava" && o.stock === 5) &&
  r.data.bundles[0].available === true);

r = await call(shopEnv, "POST", "/admin/bundles",
  { body: { ...bundleBody, id: bundleId, active: false }, key: ADMIN_KEY });
check("admin can switch a bundle off", r.status === 200 && r.data.bundle.active === false);
r = await call(shopEnv, "GET", "/menu");
check("inactive bundle leaves the public menu", r.data.bundles.length === 0);
r = await call(shopEnv, "POST", "/orders", { body: guestOrder("otest000000007008",
  [{ id: "bundle:" + bundleId, qty: 1, price: 6.40, options: {} }], 6.40) });
check("inactive bundle cannot be ordered", r.status === 409);
r = await call(shopEnv, "POST", "/admin/bundles/delete",
  { body: { id: bundleId }, key: STAFF_KEY });
check("staff cannot delete bundles (403)", r.status === 403);
r = await call(shopEnv, "POST", "/admin/bundles/delete",
  { body: { id: bundleId }, key: ADMIN_KEY });
check("admin deletes a bundle", r.status === 200 && r.data.bundles.length === 0);

r = await call(shopEnv, "GET", "/admin/activity?limit=50", { key: STAFF_KEY });
check("latest activity is readable on the dashboard",
  r.status === 200 && r.data.role === "staff" && Array.isArray(r.data.activity) &&
  r.data.activity.some((a) => a.type === "bundle_created") &&
  r.data.activity.some((a) => a.type === "stock_updated") &&
  r.data.activity.some((a) => a.type === "order_created") &&
  r.data.activity.some((a) => a.type === "order_status"));
check("activity carries no guest personal data",
  !JSON.stringify(r.data).includes("g@example.com") &&
  !JSON.stringify(r.data).includes("+421900000000"));
r = await call(shopEnv, "GET", "/admin/activity");
check("activity without a key is refused", r.status === 401);
r = await call(shopEnv, "GET", "/admin/backup", { key: OWNER_KEY });
check("backup carries exact stock, bundles and activity",
  r.status === 200 && Array.isArray(r.data.bundles) && Array.isArray(r.data.activity) &&
  r.data.menuOverrides.some((o) => o.id === "d-espresso" && o.stock === 25));

console.log("reports + backup + system");
r = await call(env, "GET", "/admin/reports?from=0&to=" + (Date.now() + 864e5), { key: STAFF_KEY });
check("staff cannot read sales reports (403)", r.status === 403);
r = await call(env, "GET", "/admin/reports?from=0&to=" + (Date.now() + 864e5), { key: OWNER_KEY });
check("owner reads the sales report", r.status === 200 && r.data.totals &&
  Array.isArray(r.data.daily) && Array.isArray(r.data.top), JSON.stringify(r.data).slice(0, 200));
check("report carries no guest names", !JSON.stringify(r.data).includes("Martin"));
r = await call(env, "GET", "/admin/backup", { key: STAFF_KEY });
check("staff cannot download the backup (403)", r.status === 403);
r = await call(env, "GET", "/admin/backup", { key: ADMIN_KEY });
check("admin downloads the full backup", r.status === 200 && r.data.type === "azzam-backup" &&
  Array.isArray(r.data.orders) && r.data.ordersCount === r.data.orders.length);
r = await call(env, "POST", "/admin/backup/run", { body: {}, key: OWNER_KEY });
check("owner cannot create a snapshot (403 read-only)", r.status === 403);
r = await call(env, "POST", "/admin/backup/run", { body: {}, key: ADMIN_KEY });
check("admin creates a snapshot", r.status === 201 && typeof r.data.orders === "number");
r = await call(env, "GET", "/admin/system", { key: OWNER_KEY });
check("system info lists the snapshot", r.status === 200 && r.data.backups.length >= 1 &&
  typeof r.data.ordersTotal === "number" && !!r.data.version);
r = await call(env, "GET", "/admin/system", { key: OWNER_KEY });
check("system info (admin/owner) reports version + configured keys",
  r.status === 200 && !!r.data.version &&
  r.data.keysConfigured.staff === true && r.data.keysConfigured.admin === true &&
  r.data.keysConfigured.owner === true && r.data.keysConfigured.tableToken === true);

console.log("security audit (2027-01-02)");
const authLimitedEnv = makeEnv({ AUTH_RATE_LIMITER: { limit: async () => ({ success: false }) } });
r = await call(authLimitedEnv, "GET", "/orders", { key: "wrong-key" });
check("failed sign-ins rate-limited 429 + Retry-After",
  r.status === 429 && r.data.error === "rate_limited" && r.headers.get("Retry-After") === "60");
r = await call(authLimitedEnv, "GET", "/orders", { key: STAFF_KEY });
check("valid key never throttled by the failure limiter", r.status === 200);
r = await call(authLimitedEnv, "GET", "/table/verify?table=7&t=guessed-token-0000");
check("guessed table tokens rate-limited too", r.status === 429);
r = await call(env, "POST", "/orders", { body: { ...tableOrder, id: "otest000000006001", total: "12.10" } });
check("non-numeric total rejected, not waved through", r.status === 400 && r.data.error === "total_mismatch");
r = await call(env, "POST", "/orders", { body: { ...tableOrder, id: "otest000000006002",
  note: "bell\u0007and\u001b[31mred" } });
check("control characters stripped from guest text", r.status === 201);
r = await call(env, "GET", "/orders", { key: STAFF_KEY });
check("stored note carries no control characters",
  r.data.orders.some((o) => o.id === "otest000000006002" && o.note === "belland[31mred"));
{
  const res = await worker.fetch(new Request(
    "https://azzam-orders.example.workers.dev/orders", {
      method: "POST",
      headers: { Origin: ORIGIN, "Content-Type": "text/plain" },
      body: JSON.stringify(tableOrder),
    }), env);
  const data = await res.json();
  check("non-JSON body refused 415", res.status === 415 && data.error === "unsupported_media_type");
}
r = await call(noKeyEnv, "GET", "/orders", { key: "whatever" });
check("config errors name no secrets or bindings",
  r.status === 503 && !/STAFF_KEY|ADMIN_KEY|OWNER_KEY|TABLE_TOKEN|D1/.test(r.data.message));

console.log("\n" + passed + " passed, " + failed + " failed");
process.exit(failed ? 1 : 0);
