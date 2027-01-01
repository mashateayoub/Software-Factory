#!/usr/bin/env python3
import sys
from pathlib import Path

from harbour import bill_month


def euros(c):
    return f"{c // 100}.{c % 100:02d}"


def run(args):
    if len(args) != 2:
        print("usage: bill.py FILE YYYY-MM")
        raise SystemExit(1)
    name, month = args
    try:
        bill_month([], month)
    except ValueError as e:
        print(e)
        raise SystemExit(1)
    try:
        text = open(name, encoding="utf-8")
    except OSError:
        print("cannot read " + name)
        raise SystemExit(2)
    with text:
        bill = bill_month(text, month)
    sys.stderr.writelines(f"line {n} skipped\n" for n in bill.skipped)
    if not bill.boats:
        print(f"no visits in {month}")
        return
    print(f"NIGHT FEES {month}")
    for b in bill.boats:
        print(f"{b.name:<20.20} {b.nights:3} {euros(b.cents):>9}")
    print(f"{'TOTAL':<20} {bill.nights:3} {euros(bill.net_cents):>9}")
    print(f"{'incl. 7% VAT':<24} {euros(bill.net_cents + bill.vat_cents):>9}")
    ledger = Path("ledger.csv")
    header = "" if ledger.exists() else "month,boats,nights,net,vat\n"
    with ledger.open("a") as f:
        f.write(f"{header}{month},{len(bill.boats)},{bill.nights},{euros(bill.net_cents)},{euros(bill.vat_cents)}\n")


run(sys.argv[1:])
