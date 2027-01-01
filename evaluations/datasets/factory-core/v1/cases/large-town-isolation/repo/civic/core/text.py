def like(text):
    """A pattern for `like ... escape '!'` that finds the text anywhere."""
    for char in "!%_":
        text = text.replace(char, "!" + char)
    return f"%{text}%"


def euros(cents):
    return f"{cents // 100}.{cents % 100:02d} EUR"


def table(header, rows):
    """Columns next to each other, for the terminal."""
    lines = [[str("" if c is None else c) for c in row] for row in (header, *rows)]
    widths = [max(len(line[i]) for line in lines) for i in range(len(header))]
    return "\n".join("  ".join(c.ljust(n) for c, n in zip(line, widths)).rstrip() for line in lines)
