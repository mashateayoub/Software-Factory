from .errors import InvalidParameter

DEFAULT_SORT = "due"

# What a field of the sort parameter means in SQL.
COLUMNS = {
    "supplier": "suppliers.name COLLATE NOCASE",
    "amount": "bills.amount_cents",
    "due": "bills.due_date",
}


def order_by(sort):
    """The ORDER BY terms for a sort parameter such as "supplier,amount:desc"."""
    terms = []
    for item in (sort or DEFAULT_SORT).split(","):
        field, _, direction = item.strip().partition(":")
        if field not in COLUMNS:
            raise InvalidParameter(f"sort must use the fields: {', '.join(COLUMNS)}")
        if field == "due":
            terms.append("bills.due_date IS NULL")
        terms.append(f"{COLUMNS[field]} {direction.upper() or 'ASC'}")
    terms.append("bills.id")
    return ", ".join(terms)
