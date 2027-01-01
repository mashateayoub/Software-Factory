import re

from .errors import InvalidParameter

ITEM = re.compile(r"\s*(supplier|amount|due)(?::(asc|desc))?\s*", re.IGNORECASE)

TERMS = {
    ("supplier", False): "suppliers.name COLLATE NOCASE",
    ("supplier", True): "suppliers.name COLLATE NOCASE DESC",
    ("amount", False): "bills.amount_cents",
    ("amount", True): "bills.amount_cents DESC",
    ("due", False): "bills.due_date IS NULL, bills.due_date",
    ("due", True): "bills.due_date IS NULL, bills.due_date DESC",
}


def order_by(sort):
    """The ORDER BY terms for a sort parameter such as "supplier,amount:desc"."""
    terms = []
    for item in (sort or "due").split(","):
        match = ITEM.fullmatch(item)
        if not match:
            raise InvalidParameter("sort must use the fields supplier, amount, due, and the directions: asc, desc")
        field, direction = match.groups(default="asc")
        terms.append(TERMS[field.lower(), direction.lower() == "desc"])
    return ", ".join([*terms, "bills.id"])
