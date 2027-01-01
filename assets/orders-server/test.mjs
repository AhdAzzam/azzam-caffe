/**
 * Offline tests for worker.js — a fake in-memory D1, no network, no
 * Cloudflare account. Run:  node test.mjs
 */
import worker from "./worker.js";

const STAFF_KEY = "test-staff-key-0123456789abcdef";
const ORIGIN = "https://ahdazzam.github.io";

/* Minimal D1 stand-in covering exactly the statements worker.js prepares. */
function fakeDb() {
  const rows = new Map();
  function prepare(sql) {
    let args = [];
    const stmt = {
      bind(...a) { args = a; return stmt; },
      async first() {
        if (sql.startsWith("SELECT 1")) return { ok: 1 };
        if (sql.startsWith("SELECT * FROM orders WHERE id")) return rows.get(args[0]) || null;
        throw new Error("fakeDb: unexpected first(): " + sql);
      },
      async all() {
        if (sql.startsWith("SELECT * FROM orders ORDER BY ts DESC")) {
          const list = [...rows.values()].sort((a, b) => b.ts - a.ts).slice(0, args[0]);
          return { results: list };
        }
        throw new Error("fakeDb: unexpected all(): " + sql);
      },
      async run() {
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
  id: "otest000000000001", lang: "en", table: 7, name: "", email: "", phone: "",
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
check("health ok", r.status === 200 && r.data.ok && r.data.staffKeyConfigured === true);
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

console.log("staff board");
r = await call(env, "GET", "/orders");
check("list without key 401", r.status === 401);
r = await call(env, "GET", "/orders", { key: "wrong-key" });
check("list with wrong key 401", r.status === 401);
r = await call(env, "GET", "/orders", { key: STAFF_KEY });
check("list with key returns both orders, newest first",
  r.status === 200 && r.data.orders.length === 2 && r.data.orders[0].id === "otest000000001001");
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
check("done is terminal 409", r.status === 409);
r = await call(env, "POST", "/orders/status", { body: { id: "missing1", status: "preparing" }, key: STAFF_KEY });
check("unknown order 404", r.status === 404);
r = await call(env, "POST", "/orders/status", { body: { id: "otest000000001001", status: "cancelled" } });
check("status without key 401", r.status === 401);

r = await call(env, "DELETE", "/orders/finished", { key: STAFF_KEY });
check("clear finished deletes done only", r.status === 200 && r.data.deleted === 1);
r = await call(env, "GET", "/orders", { key: STAFF_KEY });
check("pickup order still on board", r.data.orders.length === 1 && r.data.orders[0].id === "otest000000001001");

console.log("fail-closed + stub + limits");
const noKeyEnv = makeEnv({ STAFF_KEY: undefined });
r = await call(noKeyEnv, "POST", "/orders", { body: { ...tableOrder, id: "otest000000002001" } });
check("no STAFF_KEY -> intake 503", r.status === 503 && r.data.error === "server_not_configured");
r = await call(env, "POST", "/payments/comgate", { body: { total: 10 } });
check("Comgate stub 501", r.status === 501 && r.data.error === "comgate_not_configured");
const limitedEnv = makeEnv({ ORDER_RATE_LIMITER: { limit: async () => ({ success: false }) } });
r = await call(limitedEnv, "POST", "/orders", { body: { ...tableOrder, id: "otest000000002002" } });
check("rate limit 429", r.status === 429 && r.data.error === "rate_limited");
r = await call(env, "POST", "/orders", { body: { ...tableOrder, id: "otest000000002003", note: "x".repeat(40000) } });
check("oversized body 413", r.status === 413);

console.log("\n" + passed + " passed, " + failed + " failed");
process.exit(failed ? 1 : 0);
