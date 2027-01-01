"""The queue of a team, page by page."""

QUERY = """
SELECT r.id, r.title, r.state, r.urgency, r.due_on, t.name AS tenant
FROM requests r LEFT JOIN tenants t ON t.id = r.tenant_id
WHERE r.team_id = ? AND r.state IN ('new', 'planned')
ORDER BY r.urgency DESC, r.due_on IS NULL, r.due_on, r.id
LIMIT ? OFFSET ?
"""


def queue_page(conn, team_id, page=1, size=20):
    """Page 1 is the first. Returns a list of dictionaries, empty after the last page."""
    rows = conn.execute(QUERY, (team_id, size, (page - 1) * size))
    names = [column[0] for column in rows.description]
    return [dict(zip(names, row)) for row in rows]
