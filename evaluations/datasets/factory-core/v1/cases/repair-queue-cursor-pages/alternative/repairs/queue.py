"""The queue of a team, page by page."""
import re

QUERY = """
SELECT r.id, r.title, r.state, r.urgency, r.due_on, t.name AS tenant, r.place
FROM requests r LEFT JOIN tenants t ON t.id = r.tenant_id
WHERE r.team_id = ? AND r.state IN ('new', 'planned') AND r.place > ?
ORDER BY r.place
LIMIT ?
"""


def queue_page(conn, team_id, size=20, after=None):
    """A page is {"requests": [...], "next": cursor or None}. A cursor is the place of the last request."""
    if after is not None and not re.fullmatch(r"[0-2]\.(~|[0-9-]+)\.[0-9]{18}", after):
        raise ValueError("unknown cursor")
    rows = [dict(r) for r in conn.execute(QUERY, (team_id, after or "", size + 1))]
    places = [r.pop("place") for r in rows]
    return {"requests": rows[:size], "next": places[size - 1] if len(rows) > size else None}
