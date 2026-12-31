from .errors import InvalidParameter
from .sorting import order_by

STATUSES = ("open", "paid")


def list_bills(connection, company_id, status=None, limit=50, sort=None):
    """The bills of one company, in the order asked for; without one, those due first at the top."""
    conditions = ["bills.company_id = ?"]
    values = [company_id]
    if status is not None:
        if status not in STATUSES:
            raise InvalidParameter(f"status must be one of: {', '.join(STATUSES)}")
        conditions.append("bills.status = ?")
        values.append(status)
    rows = connection.execute(
        f"""
        SELECT bills.id, suppliers.name AS supplier, bills.amount_cents, bills.due_date, bills.status
        FROM bills JOIN suppliers ON suppliers.id = bills.supplier_id
        WHERE {' AND '.join(conditions)}
        ORDER BY {order_by(sort)}
        LIMIT ?
        """,
        [*values, limit],
    )
    return [dict(row) for row in rows]
