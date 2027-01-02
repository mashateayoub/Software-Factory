from datetime import datetime


def load_events(rows):
    """Events from (title, ISO start) rows."""
    return [{"title": title, "start": datetime.fromisoformat(start)} for title, start in rows]
