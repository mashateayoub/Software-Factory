"""The queue of a team, page by page."""
import base64
import json

# The conditions and the order match the index requests_queue, so SQLite reads a page straight from it.
QUERY = """
SELECT r.id, r.title, r.state, r.urgency, r.due_on, t.name AS tenant
FROM requests r LEFT JOIN tenants t ON t.id = r.tenant_id
WHERE r.team_id = ? AND r.state IN ('new', 'planned') {after}
ORDER BY {order}
LIMIT ?
"""

ORDER = ("r.urgency DESC", "IFNULL(r.due_on, '~')", "r.id")

# What comes after a place in the queue, nearest first: how many columns of the order are the same as there, and the
# condition. A query for each part can start at the right entry of the index and stop at the limit; a single query with
# OR would read the queue from its start. Columns that are the same are left out of ORDER BY, or SQLite sorts again.
PARTS = (
    (2, "AND r.urgency = ? AND IFNULL(r.due_on, '~') = ? AND r.id > ?"),
    (1, "AND r.urgency = ? AND IFNULL(r.due_on, '~') > ?"),
    (0, "AND r.urgency < ?"),
)


def _write_cursor(request):
    place = [request["urgency"], request["due_on"] or "~", request["id"]]
    return base64.urlsafe_b64encode(json.dumps(place).encode()).decode().rstrip("=")


def _read_cursor(text):
    try:
        place = json.loads(base64.b64decode(text + "=" * (-len(text) % 4), altchars=b"-_", validate=True))
    except ValueError:
        place = None
    if (not isinstance(place, list) or [type(v) for v in place] != [int, str, int]
            or not all(-2**63 <= v < 2**63 for v in (place[0], place[2]))):
        raise ValueError("after is not a place in the queue")
    return place


def _rows(conn, after, same, values, limit):
    rows = conn.execute(QUERY.format(after=after, order=", ".join(ORDER[same:])), (*values, limit))
    names = [column[0] for column in rows.description]
    return [dict(zip(names, row)) for row in rows]


def queue_page(conn, team_id, size=20, after=None):
    """Returns {"requests": [...], "next": ...}. Give `next` as `after` to get the next page; it is None on the last."""
    # One more than asked for shows whether there is a next page.
    if after is None:
        found = _rows(conn, "", 0, (team_id,), size + 1)
    else:
        place, found = _read_cursor(after), []
        for same, condition in PARTS:
            if len(found) <= size:
                found += _rows(conn, condition, same, (team_id, *place[: same + 1]), size + 1 - len(found))
    page = found[:size]
    return {"requests": page, "next": _write_cursor(page[-1]) if len(found) > size else None}
