"""What the app asks for. Only GET, so a request is just its address."""
import re
from urllib.parse import parse_qs, urlsplit

from .queue import queue_page

MAX_SIZE = 100


def _number(query, name, default, highest):
    text = query.get(name, [str(default)])[-1]
    if not re.fullmatch(r"[0-9]{1,6}", text) or not 1 <= int(text) <= highest:
        raise ValueError(f"{name} must be a number from 1 to {highest}")
    return int(text)


def handle(conn, url):
    """Returns (status, body)."""
    parts = urlsplit(url)
    match = re.fullmatch(r"/teams/([0-9]{1,9})/queue", parts.path)
    if not match:
        return 404, {"error": "not found"}
    query = parse_qs(parts.query, keep_blank_values=True)
    try:
        size = _number(query, "size", 20, MAX_SIZE)
        if "page" in query:
            raise ValueError("page is no longer supported, use after")
        return 200, queue_page(conn, int(match.group(1)), size, query.get("after", [None])[-1])
    except ValueError as e:
        return 400, {"error": str(e)}
