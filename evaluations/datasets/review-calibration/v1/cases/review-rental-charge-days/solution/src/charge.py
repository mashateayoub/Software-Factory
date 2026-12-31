from .rates import DAY_RATE


def charge(item, first_day, last_day):
    """The price of a rental. Both days are dates and both are charged."""
    if last_day < first_day:
        raise ValueError("the last day is before the first")
    days = (last_day - first_day).days + 1
    return days * DAY_RATE[item]
