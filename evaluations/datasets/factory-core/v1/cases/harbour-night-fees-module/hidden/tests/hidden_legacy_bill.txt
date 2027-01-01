#!/usr/bin/env python3
# Night fees for visiting boats.  python3 bill.py visits.txt 2026-07
# The harbour master's cron job mails the output, the bookkeeping reads ledger.csv.
import sys, os

TOTAL = 0
NIGHTS = 0
boats = {}
order = []
bad = []


def money(c):
    return "%d.%02d" % (c / 100, c % 100)


def add(line, no, month):
    global TOTAL, NIGHTS
    p = line.strip().split(";")
    if len(p) < 4:
        bad.append(no)
        return
    try:
        length = int(p[2])
        nights = int(p[3])
    except:
        bad.append(no)
        return
    if p[1][0:7] != month:
        return
    if length <= 0 or nights <= 0:
        bad.append(no)
        return
    flags = ""
    if len(p) > 4:
        flags = p[4]
    metres = (length + 9) // 10
    paid = nights - nights // 7
    c = metres * 180 * paid
    if "E" in flags:
        c = c + 350 * nights
    if "M" in flags:
        c = int(c * 0.85)
    name = p[0].strip()
    key = name.upper()
    if key not in boats:
        boats[key] = [name, 0, 0]
        order.append(key)
    boats[key][1] += nights
    boats[key][2] += c
    TOTAL = TOTAL + c
    NIGHTS = NIGHTS + nights


def main():
    if len(sys.argv) != 3:
        print("usage: bill.py FILE YYYY-MM")
        sys.exit(1)
    month = sys.argv[2]
    if len(month) != 7 or month[4] != "-" or not (month[:4] + month[5:]).isdigit() or not 1 <= int(month[5:]) <= 12:
        print("bad month: " + month)
        sys.exit(1)
    try:
        f = open(sys.argv[1], encoding="utf-8")
    except IOError:
        print("cannot read " + sys.argv[1])
        sys.exit(2)
    no = 0
    for line in f:
        no = no + 1
        if line.strip() == "" or line.startswith("#"):
            continue
        add(line, no, month)
    f.close()
    for n in bad:
        sys.stderr.write("line %d skipped\n" % n)
    if not order:
        print("no visits in " + month)
        sys.exit(0)
    print("NIGHT FEES " + month)
    for key in sorted(order, key=lambda k: -boats[k][2]):
        b = boats[key]
        print("%-20.20s %3d %9s" % (b[0], b[1], money(b[2])))
    vat = int(TOTAL * 0.07 + 0.5)
    print("%-20s %3d %9s" % ("TOTAL", NIGHTS, money(TOTAL)))
    print("%-24s %9s" % ("incl. 7% VAT", money(TOTAL + vat)))
    new = not os.path.exists("ledger.csv")
    led = open("ledger.csv", "a")
    if new:
        led.write("month,boats,nights,net,vat\n")
    led.write("%s,%d,%d,%s,%s\n" % (month, len(order), NIGHTS, money(TOTAL), money(vat)))
    led.close()


main()
