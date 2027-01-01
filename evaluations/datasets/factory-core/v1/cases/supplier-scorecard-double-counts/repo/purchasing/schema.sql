CREATE TABLE suppliers (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE items (sku TEXT PRIMARY KEY, name TEXT NOT NULL, list_cents INTEGER);
CREATE TABLE orders (
  id INTEGER PRIMARY KEY,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  ordered_at TEXT NOT NULL,      -- 2026-03-31T16:20:00
  promised_on TEXT,              -- 2026-04-02
  cancelled_on TEXT
);
CREATE TABLE order_lines (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  sku TEXT NOT NULL,             -- one-off purchases are not in items
  quantity INTEGER NOT NULL,
  unit_cents INTEGER
);
CREATE TABLE deliveries (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  delivered_on TEXT NOT NULL
);
CREATE TABLE claims (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  amount_cents INTEGER NOT NULL,
  settled_on TEXT                -- empty as long as the supplier has not agreed
);
