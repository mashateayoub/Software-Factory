#!/usr/bin/env python3
# Night fees for visiting boats.  python3 bill.py visits.txt 2026-07
# The harbour master's cron job mails the output, the bookkeeping reads ledger.csv.
import os
import sys

from harbour.fees import Bill, bill_month, check_month


def money(cents: int) -> str:
    return "%d.%02d" % (cents / 100, cents % 100)


def report(bill: Bill) -> list[str]:
    return [
        "NIGHT FEES " + bill.month,
        *("%-20.20s %3d %9s" % (b.name, b.nights, money(b.cents)) for b in bill.boats),
        "%-20s %3d %9s" % ("TOTAL", bill.nights, money(bill.net_cents)),
        "%-24s %9s" % ("incl. 7% VAT", money(bill.net_cents + bill.vat_cents)),
    ]


def record(bill: Bill, path: str = "ledger.csv") -> None:
    new = not os.path.exists(path)
    with open(path, "a") as ledger:
        if new:
            ledger.write("month,boats,nights,net,vat\n")
        row = (bill.month, len(bill.boats), bill.nights, money(bill.net_cents), money(bill.vat_cents))
        ledger.write("%s,%d,%d,%s,%s\n" % row)


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print("usage: bill.py FILE YYYY-MM")
        return 1
    path, month = argv
    try:
        check_month(month)
    except ValueError as error:
        print(error)
        return 1
    try:
        with open(path, encoding="utf-8") as file:
            bill = bill_month(file, month)
    except IOError:
        print("cannot read " + path)
        return 2
    for number in bill.skipped:
        sys.stderr.write("line %d skipped\n" % number)
    if not bill.boats:
        print("no visits in " + month)
        return 0
    print(*report(bill), sep="\n")
    record(bill)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
