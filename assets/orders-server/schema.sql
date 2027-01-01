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
