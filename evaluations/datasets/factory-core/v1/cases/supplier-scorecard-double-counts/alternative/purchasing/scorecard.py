"""The supplier scorecard. See docs/scorecard.md for what each column means."""
from decimal import ROUND_HALF_UP, Decimal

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


def _group(rows):
    out = {}
    for key, *rest in rows:
        out.setdefault(key, []).append(rest)
    return out


def _is_late(promised, deliveries, as_of):
    """True, False, or None for an order that is not judged."""
    if promised is None:
        return None
    if deliveries:
        return max(deliveries) > promised
    return True if promised < as_of else None


def scorecard(conn, first_day, last_day, as_of):
    list_price = dict(conn.execute("SELECT sku, list_cents FROM items"))
    lines = _group(conn.execute("SELECT order_id, sku, quantity, unit_cents FROM order_lines"))
    deliveries = _group(conn.execute("SELECT order_id, delivered_on FROM deliveries"))
    claims = _group(conn.execute("SELECT order_id, amount_cents, settled_on FROM claims"))
    orders = _group(conn.execute("SELECT supplier_id, id, ordered_at, promised_on, cancelled_on FROM orders"))

    cards = []
    for supplier_id, name in conn.execute("SELECT id, name FROM suppliers ORDER BY name, id"):
        card = dict.fromkeys(COLUMNS, 0)
        card.update(rank=None, supplier=name, on_time_pct=None)
        judged = 0
        for order_id, ordered_at, promised, cancelled in orders.get(supplier_id, []):
            if not first_day <= ordered_at[:10] <= last_day or (cancelled is not None and cancelled <= as_of):
                continue
            card["orders"] += 1
            for sku, quantity, unit in lines.get(order_id, []):
                price = unit if unit is not None else list_price.get(sku)
                card["unpriced_lines"] += price is None
                card["spend_cents"] += quantity * (price or 0)
            card["credit_cents"] += sum(a for a, day in claims.get(order_id, []) if day is not None and day <= as_of)
            late = _is_late(promised, [d for (d,) in deliveries.get(order_id, []) if d <= as_of], as_of)
            if late is not None:
                judged += 1
                card["late_orders"] += late
        if judged:
            share = Decimal(100 * (judged - card["late_orders"])) / judged
            card["on_time_pct"] = float(share.quantize(Decimal("0.1"), ROUND_HALF_UP))
        cards.append(card)

    ranked = sorted((c for c in cards if c["orders"]), key=lambda c: -c["spend_cents"])
    for i, card in enumerate(ranked):
        same = i and ranked[i - 1]["spend_cents"] == card["spend_cents"]
        card["rank"] = ranked[i - 1]["rank"] if same else i + 1
    return ranked + [c for c in cards if not c["orders"]]
