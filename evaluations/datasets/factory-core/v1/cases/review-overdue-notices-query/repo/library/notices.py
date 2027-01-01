"""Who has to be reminded of which books."""


def overdue_notices(conn, today, member_ids=None):
    """One notice for each member with overdue loans.

    `member_ids` is an iterable of ints; the notices come in its order. Without it all members are looked at,
    by name. Ids that no member has are skipped. Each notice is
    {"member_id", "name", "email", "loans": [{"title", "due_on"}]}, the loan that is due first at the top.
    """
    if member_ids is None:
        member_ids = [row[0] for row in conn.execute("SELECT id FROM members ORDER BY name, id")]
    notices = []
    for member_id in member_ids:
        member = conn.execute("SELECT name, email FROM members WHERE id = ?", (member_id,)).fetchone()
        if member is None:
            continue
        loans = conn.execute(
            "SELECT title, due_on FROM loans"
            " WHERE member_id = ? AND returned_on IS NULL AND due_on < ? ORDER BY due_on, id",
            (member_id, today),
        ).fetchall()
        if loans:
            notices.append(
                {
                    "member_id": member_id,
                    "name": member[0],
                    "email": member[1],
                    "loans": [{"title": title, "due_on": due_on} for title, due_on in loans],
                }
            )
    return notices
