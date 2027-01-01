"""ISO dates as text, the way SQLite keeps them."""
from datetime import date, timedelta


def add_days(day, days):
    return (date.fromisoformat(day) + timedelta(days=days)).isoformat()


def days_between(start, end):
    return (date.fromisoformat(end) - date.fromisoformat(start)).days


def add_working_days(db, day, days):
    """Skips weekends and the holidays, which are the same in all towns."""
    holidays = {row["day"] for row in db.execute("select day from holidays")}
    while days > 0:
        day = add_days(day, 1)
        if date.fromisoformat(day).weekday() < 5 and day not in holidays:
            days -= 1
    return day
