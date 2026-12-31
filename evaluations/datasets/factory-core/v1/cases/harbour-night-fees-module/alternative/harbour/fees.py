from types import SimpleNamespace


class _Month:
    def __init__(self, month):
        digits = month[:4] + month[5:]
        if len(month) != 7 or month[4] != "-" or not digits.isdigit() or int(month[5:]) not in range(1, 13):
            raise ValueError("bad month: " + month)
        self.month = month
        self.boats = {}
        self.skipped = []

    def add(self, number, line):
        if line.strip() == "" or line.startswith("#"):
            return
        p = line.strip().split(";")
        try:
            length, nights = int(p[2]), int(p[3])
        except (IndexError, ValueError):
            self.skipped.append(number)
            return
        if not p[1].startswith(self.month):
            return
        if min(length, nights) < 1:
            self.skipped.append(number)
            return
        flags = "".join(p[4:5])
        c = -(-length // 10) * 180 * (nights - nights // 7) + 350 * nights * ("E" in flags)
        if "M" in flags:
            c = int(c * 0.85)
        boat = self.boats.setdefault(p[0].strip().upper(), [p[0].strip(), 0, 0])
        boat[1] += nights
        boat[2] += c


def bill_month(lines, month):
    state = _Month(month)
    for number, line in enumerate(lines, start=1):
        state.add(number, line)
    boats = [SimpleNamespace(name=n, nights=k, cents=c) for n, k, c in state.boats.values()]
    boats.sort(key=lambda b: b.cents, reverse=True)
    net = sum(b.cents for b in boats)
    return SimpleNamespace(
        month=month,
        boats=boats,
        nights=sum(b.nights for b in boats),
        net_cents=net,
        vat_cents=int(net * 0.07 + 0.5),
        skipped=state.skipped,
    )
