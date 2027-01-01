"""What the desk program calls."""
from datetime import date
from decimal import ROUND_HALF_EVEN, Decimal


class ToolNotAvailable(Exception):
    """The tool is out: it has a rental that is still open."""


def _money(cents):
    return str((Decimal(cents) / 100).quantize(Decimal("0.01")))


def _cents(text):
    return int((Decimal(text) * 100).to_integral_value(ROUND_HALF_EVEN))


def add_tool(conn, name, list_rate_cents):
    with conn:
        return conn.execute(
            "INSERT INTO tools (name, list_rate_cents) VALUES (?, ?)", (name, list_rate_cents)
        ).lastrowid


def start_rental(conn, tool_id, customer, started_on, daily_rate=None):
    """`daily_rate` is a text such as "12.50"; without it the tool's list rate counts. Returns the rental's id."""
    out = conn.execute(
        "SELECT 1 FROM rentals WHERE tool_id = ? AND returned_on IS NULL", (tool_id,)
    ).fetchone()
    if out:
        raise ToolNotAvailable(tool_id)
    if daily_rate is not None:
        cents = _cents(daily_rate)
    else:
        cents = conn.execute("SELECT list_rate_cents FROM tools WHERE id = ?", (tool_id,)).fetchone()[0]
    with conn:
        return conn.execute(
            "INSERT INTO rentals (tool_id, customer, started_on, daily_rate_cents) VALUES (?, ?, ?, ?)",
            (tool_id, customer, started_on, cents),
        ).lastrowid


def return_tool(conn, rental_id, returned_on):
    with conn:
        conn.execute("UPDATE rentals SET returned_on = ? WHERE id = ?", (returned_on, rental_id))


def get_rental(conn, rental_id):
    row = conn.execute(
        "SELECT r.*, t.name AS tool FROM rentals r JOIN tools t ON t.id = r.tool_id WHERE r.id = ?", (rental_id,)
    ).fetchone()
    if row is None:
        return None
    return {
        "id": row["id"],
        "tool": row["tool"],
        "customer": row["customer"],
        "started_on": row["started_on"],
        "returned_on": row["returned_on"],
        "daily_rate": _money(row["daily_rate_cents"]),
    }


def amount_due(conn, rental_id):
    """What is still to pay for a returned rental, as text. The first and the last day both count."""
    rental = get_rental(conn, rental_id)
    days = (date.fromisoformat(rental["returned_on"]) - date.fromisoformat(rental["started_on"])).days + 1
    paid = conn.execute(
        "SELECT COALESCE(SUM(amount_cents), 0) FROM payments WHERE rental_id = ?", (rental_id,)
    ).fetchone()[0]
    return _money(_cents(rental["daily_rate"]) * days - paid)
