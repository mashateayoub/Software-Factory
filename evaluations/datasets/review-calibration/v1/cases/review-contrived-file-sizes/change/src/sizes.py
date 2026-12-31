UNITS = ("B", "KB", "MB", "GB")


def format_size(n):
    """A file size for people: n is a non-negative number of bytes, as os.stat gives it."""
    unit = 0
    value = n
    while value >= 1024 and unit < len(UNITS) - 1:
        value /= 1024
        unit += 1
    return f"{n} B" if unit == 0 else f"{value:.1f} {UNITS[unit]}"
