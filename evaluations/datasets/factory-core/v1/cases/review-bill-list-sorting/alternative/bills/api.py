from .errors import InvalidParameter
from .listing import list_bills

MAX_LIMIT = 200


def _limit(text):
    if text is None:
        return 50
    if not (text.isascii() and text.isdigit() and len(text) <= 3 and 1 <= int(text) <= MAX_LIMIT):
        raise InvalidParameter(f"limit must be a number from 1 to {MAX_LIMIT}")
    return int(text)


def get_bills(connection, company_id, query):
    try:
        bills = list_bills(
            connection,
            company_id,
            status=query.get("status"),
            limit=_limit(query.get("limit")),
            sort=query.get("sort"),
        )
    except InvalidParameter as error:
        return 400, {"error": str(error)}
    return 200, {"bills": bills}
