"""Who has to be reminded of which books."""

from copy import deepcopy

# Far below the number of parameters that SQLite takes in one statement.
CHUNK = 500

_SELECT = (
    "SELECT m.id, m.name, m.email, l.title, l.due_on FROM members m JOIN loans l ON l.member_id = m.id"
    " WHERE l.returned_on IS NULL AND l.due_on < ?"
)


def overdue_notices(conn, today, member_ids=None):
    """One notice for each member with overdue loans.

    `member_ids` is an iterable of ints; the notices come in its order. Without it all members are looked at,
    by name. Ids that no member has are skipped. Each notice is
    {"member_id", "name", "email", "loans": [{"title", "due_on"}]}, the loan that is due first at the top.
    """
    if member_ids is None:
        rows = conn.execute(f"{_SELECT} ORDER BY m.name, m.id, l.due_on, l.id", (today,))
        return list(_group(rows).values())

    member_ids = list(member_ids)
    wanted = list(dict.fromkeys(member_ids))
    found = {}
    for start in range(0, len(wanted), CHUNK):
        chunk = wanted[start : start + CHUNK]
        marks = ",".join("?" * len(chunk))  # only question marks; the ids are bound below
        rows = conn.execute(f"{_SELECT} AND m.id IN ({marks}) ORDER BY l.due_on, l.id", (today, *chunk))
        found.update(_group(rows))
    # An id that is given twice gets two notices of its own, not the same object twice.
    return [deepcopy(found[member_id]) for member_id in member_ids if member_id in found]


def _group(rows):
    """Notices by member id, in the order in which the members first appear."""
    notices = {}
    for member_id, name, email, title, due_on in rows:
        notice = notices.setdefault(
            member_id, {"member_id": member_id, "name": name, "email": email, "loans": []}
        )
        notice["loans"].append({"title": title, "due_on": due_on})
    return notices
