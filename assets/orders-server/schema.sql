-- AZZAM orders — Cloudflare D1 schema.
-- Apply once, after creating the database:
--   npx wrangler d1 execute azzam-orders --remote --file=./schema.sql
-- Safe to re-run: everything is IF NOT EXISTS.

CREATE TABLE IF NOT EXISTS orders (
  id              TEXT PRIMARY KEY,
  no              TEXT NOT NULL,
  ts              INTEGER NOT NULL,
  status          TEXT NOT NULL DEFAULT 'new'
                  CHECK (status IN ('new', 'preparing', 'ready', 'done', 'cancelled')),
  lang            TEXT NOT NULL DEFAULT 'en',
  table_no        INTEGER CHECK (table_no IS NULL OR (table_no >= 1 AND table_no <= 20)),
  name            TEXT NOT NULL DEFAULT '',
  email           TEXT NOT NULL DEFAULT '',
  phone           TEXT NOT NULL DEFAULT '',
  note            TEXT NOT NULL DEFAULT '',
  pickup          TEXT,
  pickup_mode     TEXT,
  items_json      TEXT NOT NULL,
  subtotal        REAL NOT NULL,
  delivery        REAL NOT NULL DEFAULT 0,
  total           REAL NOT NULL,
  delivery_method TEXT NOT NULL DEFAULT 'pickup',
  pay_method      TEXT NOT NULL DEFAULT 'cod',
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_orders_ts ON orders (ts DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status_ts ON orders (status, ts DESC);

-- Menu price/availability/stock overrides published from the staff
-- Menu dashboard. A missing row means standard price, available, stock
-- untracked. stock NULL = untracked; stock 0 = sold out everywhere.
-- (The Worker adds the stock column itself when deploying over an
-- older database, so no manual migration is needed live.)
CREATE TABLE IF NOT EXISTS menu_overrides (
  product_id TEXT PRIMARY KEY,
  price      REAL,
  available  INTEGER NOT NULL DEFAULT 1,
  stock      INTEGER,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by TEXT NOT NULL DEFAULT ''
);

-- Discounted bundles created by the admin in the Menu dashboard.
-- items_json is [{id, qty}, …] of catalogue products; the Worker
-- recomputes regular/discounted prices from current component prices
-- and the stored discount on every read and order.
CREATE TABLE IF NOT EXISTS bundles (
  id               TEXT PRIMARY KEY,
  name_en          TEXT NOT NULL,
  name_sk          TEXT NOT NULL,
  description_en   TEXT NOT NULL DEFAULT '',
  description_sk   TEXT NOT NULL DEFAULT '',
  discount_percent REAL NOT NULL,
  active           INTEGER NOT NULL DEFAULT 1,
  items_json       TEXT NOT NULL,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  updated_by       TEXT NOT NULL DEFAULT ''
);

-- Latest operational activity for the dashboard (orders, status moves,
-- menu/stock/bundle changes). No guest names or contacts are stored.
CREATE TABLE IF NOT EXISTS activity_log (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  ts        INTEGER NOT NULL,
  type      TEXT NOT NULL,
  role      TEXT NOT NULL DEFAULT '',
  data_json TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_activity_ts ON activity_log (ts DESC, id DESC);

-- Nightly snapshots (orders + menu as JSON), last 14 kept by the Worker.
CREATE TABLE IF NOT EXISTS backups (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at   INTEGER NOT NULL,
  orders_count INTEGER NOT NULL DEFAULT 0,
  payload_json TEXT NOT NULL
);
