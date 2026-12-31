"""The supplier scorecard. See docs/scorecard.md for what each column means."""

COLUMNS = (
    "rank",
    "supplier",
    "orders",
    "spend_cents",
    "unpriced_lines",
    "credit_cents",
    "late_orders",
    "on_time_pct",
)

# One row per order first: joining lines, deliveries and claims directly would count each of them several times.
QUERY = """
WITH placed AS (
  SELECT o.id, o.supplier_id, o.promised_on,
         (SELECT MAX(d.delivered_on) FROM deliveries d
           WHERE d.order_id = o.id AND d.delivered_on <= :as_of) AS last_delivery,
         (SELECT SUM(c.amount_cents) FROM claims c
           WHERE c.order_id = o.id AND c.settled_on <= :as_of) AS credit_cents
  FROM orders o
  WHERE o.ordered_at >= :first_day AND o.ordered_at < DATE(:last_day, '+1 day')
    AND (o.cancelled_on IS NULL OR o.cancelled_on > :as_of)
),
lines AS (
  SELECT l.order_id,
         SUM(l.quantity * COALESCE(l.unit_cents, i.list_cents, 0)) AS spend_cents,
         SUM(l.unit_cents IS NULL AND i.list_cents IS NULL) AS unpriced_lines
  FROM order_lines l LEFT JOIN items i ON i.sku = l.sku
  GROUP BY l.order_id
),
judged AS (
  -- late is NULL for an order that is not judged
  SELECT p.*, COALESCE(l.spend_cents, 0) AS spend_cents, COALESCE(l.unpriced_lines, 0) AS unpriced_lines,
         CASE WHEN p.last_delivery IS NOT NULL THEN p.last_delivery > p.promised_on
              WHEN p.promised_on < :as_of THEN 1 END AS late
  FROM placed p LEFT JOIN lines l ON l.order_id = p.id
),
totals AS (
  SELECT s.id, s.name, COUNT(j.id) AS orders,
         COALESCE(SUM(j.spend_cents), 0) AS spend_cents,
         COALESCE(SUM(j.unpriced_lines), 0) AS unpriced_lines,
         COALESCE(SUM(j.credit_cents), 0) AS credit_cents,
         COALESCE(SUM(j.late), 0) AS late_orders,
         COUNT(j.late) AS judged_orders
  FROM suppliers s LEFT JOIN judged j ON j.supplier_id = s.id
  GROUP BY s.id
)
SELECT CASE WHEN orders > 0 THEN RANK() OVER (PARTITION BY orders > 0 ORDER BY spend_cents DESC) END AS place,
       name, orders, spend_cents, unpriced_lines, credit_cents, late_orders,
       -- Tenths of a percent in whole numbers, so that a half is always rounded up.
       CASE WHEN judged_orders > 0
         THEN (2000 * (judged_orders - late_orders) + judged_orders) / (2 * judged_orders) / 10.0 END
FROM totals
ORDER BY place IS NULL, place, name, id
"""


def scorecard(conn, first_day, last_day, as_of):
    rows = conn.execute(QUERY, {"first_day": first_day, "last_day": last_day, "as_of": as_of})
    return [dict(zip(COLUMNS, row)) for row in rows]
