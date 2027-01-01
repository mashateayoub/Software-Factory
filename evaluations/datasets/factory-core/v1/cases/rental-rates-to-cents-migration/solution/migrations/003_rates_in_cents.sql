-- SQLite cannot add a CHECK to an existing column, so the table is built again.
-- migrate() switches foreign keys off for this: otherwise DROP TABLE would delete all payments.
CREATE TABLE rentals_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tool_id INTEGER NOT NULL REFERENCES tools(id),
  customer TEXT NOT NULL,
  started_on TEXT NOT NULL,
  returned_on TEXT CHECK (returned_on >= started_on),
  daily_rate_cents INTEGER NOT NULL CHECK (typeof(daily_rate_cents) = 'integer' AND daily_rate_cents >= 0)
);

WITH clean AS (
  SELECT id, tool_id, customer, started_on,
         NULLIF(TRIM(returned_on), '') AS returned_on,
         NULLIF(REPLACE(TRIM(daily_rate), ',', '.'), '') AS rate
  FROM rentals
),
closed AS (
  -- Of several open rentals of a tool, only the newest is really open.
  SELECT id, LEAD(started_on) OVER (PARTITION BY tool_id ORDER BY started_on, id) AS returned_on
  FROM clean WHERE returned_on IS NULL
)
INSERT INTO rentals_new (id, tool_id, customer, started_on, returned_on, daily_rate_cents)
SELECT c.id, c.tool_id, c.customer, c.started_on,
       CASE WHEN c.returned_on IS NULL THEN o.returned_on ELSE MAX(c.returned_on, c.started_on) END,
       CASE
         WHEN c.rate IS NULL THEN t.list_rate_cents
         -- Digits, at most one dot, one or two digits after it. Anything else gives NULL and stops the step.
         WHEN c.rate GLOB '[0-9]*' AND c.rate NOT GLOB '*[^0-9.]*' AND c.rate NOT GLOB '*.*.*'
              AND (c.rate NOT GLOB '*.*' OR c.rate GLOB '*.[0-9]' OR c.rate GLOB '*.[0-9][0-9]')
           THEN CAST(ROUND(CAST(c.rate AS REAL) * 100) AS INTEGER)
       END
FROM clean c
JOIN tools t ON t.id = c.tool_id
LEFT JOIN closed o ON o.id = c.id
ORDER BY c.id;

-- Receipt numbers go on after the highest one ever used.
DELETE FROM sqlite_sequence WHERE name = 'rentals_new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'rentals_new', seq FROM sqlite_sequence WHERE name = 'rentals';

DROP TABLE rentals;
ALTER TABLE rentals_new RENAME TO rentals;

CREATE INDEX rentals_by_customer ON rentals (customer, started_on);
CREATE UNIQUE INDEX rentals_one_open_per_tool ON rentals (tool_id) WHERE returned_on IS NULL;

CREATE TRIGGER rental_returned AFTER UPDATE OF returned_on ON rentals
WHEN NEW.returned_on IS NOT OLD.returned_on
BEGIN
  INSERT INTO rental_log (rental_id, event) VALUES (NEW.id, 'returned ' || COALESCE(NEW.returned_on, '-'));
END;
