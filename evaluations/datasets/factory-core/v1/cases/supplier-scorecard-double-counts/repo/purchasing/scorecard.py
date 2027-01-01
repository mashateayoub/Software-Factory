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

QUERY = """
SELECT ROW_NUMBER() OVER (ORDER BY SUM(l.quantity * l.unit_cents) DESC) AS rank,
       s.name AS supplier,
       COUNT(o.id) AS orders,
       SUM(l.quantity * l.unit_cents) AS spend_cents,
       SUM(l.unit_cents IS NULL) AS unpriced_lines,
       SUM(c.amount_cents) AS credit_cents,
       SUM(d.delivered_on > o.promised_on) AS late_orders,
       ROUND(100.0 * SUM(d.delivered_on <= o.promised_on) / COUNT(*), 1) AS on_time_pct
FROM suppliers s
JOIN orders o ON o.supplier_id = s.id
JOIN order_lines l ON l.order_id = o.id
JOIN deliveries d ON d.order_id = o.id
LEFT JOIN claims c ON c.order_id = o.id
WHERE o.ordered_at BETWEEN :first_day AND :last_day
  AND o.cancelled_on IS NULL
GROUP BY s.id
ORDER BY rank, s.name
"""


def scorecard(conn, first_day, last_day, as_of):
    rows = conn.execute(QUERY, {"first_day": first_day, "last_day": last_day, "as_of": as_of})
    return [dict(zip(COLUMNS, row)) for row in rows]
