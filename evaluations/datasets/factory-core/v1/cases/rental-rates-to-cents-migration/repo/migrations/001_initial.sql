CREATE TABLE tools (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  list_rate_cents INTEGER NOT NULL
);

CREATE TABLE rentals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tool_id INTEGER NOT NULL REFERENCES tools(id),
  customer TEXT NOT NULL,
  started_on TEXT NOT NULL,
  returned_on TEXT,
  daily_rate TEXT
);

CREATE INDEX rentals_by_customer ON rentals (customer, started_on);
