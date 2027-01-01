-- Foreign keys are on while a step runs, so the payments are set aside before the old table goes.
CREATE TABLE kept_payments AS SELECT * FROM payments;
CREATE TABLE kept_rentals AS SELECT * FROM rentals;
CREATE TABLE kept_number AS SELECT seq FROM sqlite_sequence WHERE name = 'rentals';

DROP TRIGGER rental_returned;
DROP TABLE rentals;

UPDATE kept_rentals SET returned_on = NULL WHERE TRIM(returned_on) = '';
UPDATE kept_rentals SET returned_on = started_on WHERE returned_on < started_on;
UPDATE kept_rentals SET daily_rate = NULL WHERE TRIM(daily_rate) = '';

CREATE TABLE rentals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tool_id INTEGER NOT NULL REFERENCES tools(id),
  customer TEXT NOT NULL,
  started_on TEXT NOT NULL,
  returned_on TEXT,
  daily_rate_cents INTEGER NOT NULL,
  CONSTRAINT rate_not_negative CHECK (daily_rate_cents >= 0),
  CONSTRAINT return_after_start CHECK (returned_on IS NULL OR returned_on >= started_on)
);

INSERT INTO rentals
SELECT k.id, k.tool_id, k.customer, k.started_on,
       COALESCE(k.returned_on, (
         SELECT n.started_on FROM kept_rentals n
         WHERE n.tool_id = k.tool_id AND n.returned_on IS NULL
           AND (n.started_on > k.started_on OR (n.started_on = k.started_on AND n.id > k.id))
         ORDER BY n.started_on, n.id LIMIT 1
       )),
       CASE WHEN k.daily_rate IS NULL THEN t.list_rate_cents ELSE read_cents(k.daily_rate) END
FROM kept_rentals k JOIN tools t ON t.id = k.tool_id;

DELETE FROM sqlite_sequence WHERE name = 'rentals';
INSERT INTO sqlite_sequence (name, seq) SELECT 'rentals', seq FROM kept_number;
INSERT INTO payments SELECT * FROM kept_payments;

DROP TABLE kept_payments;
DROP TABLE kept_rentals;
DROP TABLE kept_number;

CREATE INDEX rentals_by_customer ON rentals (customer, started_on);
CREATE UNIQUE INDEX rentals_one_open_per_tool ON rentals (tool_id) WHERE returned_on IS NULL;
CREATE TRIGGER rental_returned AFTER UPDATE OF returned_on ON rentals
WHEN NEW.returned_on IS NOT OLD.returned_on
BEGIN
  INSERT INTO rental_log (rental_id, event) VALUES (NEW.id, 'returned ' || COALESCE(NEW.returned_on, '-'));
END;
