CREATE TABLE payments (
  id INTEGER PRIMARY KEY,
  rental_id INTEGER NOT NULL REFERENCES rentals(id) ON DELETE CASCADE,
  amount_cents INTEGER NOT NULL,
  paid_on TEXT NOT NULL
);

CREATE TABLE rental_log (
  id INTEGER PRIMARY KEY,
  rental_id INTEGER NOT NULL,
  event TEXT NOT NULL
);

CREATE TRIGGER rental_returned AFTER UPDATE OF returned_on ON rentals
WHEN NEW.returned_on IS NOT OLD.returned_on
BEGIN
  INSERT INTO rental_log (rental_id, event) VALUES (NEW.id, 'returned ' || COALESCE(NEW.returned_on, '-'));
END;
