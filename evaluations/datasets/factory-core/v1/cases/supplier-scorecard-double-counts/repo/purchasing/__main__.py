import argparse
import csv
import sqlite3
import sys

from .scorecard import COLUMNS, scorecard


def main():
    parser = argparse.ArgumentParser(prog="purchasing", description="Print the supplier scorecard as CSV.")
    parser.add_argument("database")
    parser.add_argument("first_day")
    parser.add_argument("last_day")
    parser.add_argument("--as-of", required=True)
    args = parser.parse_args()
    conn = sqlite3.connect(args.database)
    out = csv.DictWriter(sys.stdout, COLUMNS, lineterminator="\n")
    out.writeheader()
    out.writerows(scorecard(conn, args.first_day, args.last_day, args.as_of))


if __name__ == "__main__":
    main()
