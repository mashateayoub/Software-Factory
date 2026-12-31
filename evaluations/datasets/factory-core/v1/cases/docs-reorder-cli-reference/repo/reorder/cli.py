import argparse
import csv
import os
import sys
from datetime import date

from reorder import stock


class Parser(argparse.ArgumentParser):
    def error(self, message):
        self.exit(2, f"reorder: {message}\n")


def output_format(text):
    if text not in ("text", "csv"):
        raise argparse.ArgumentTypeError("must be text or csv")
    return text


def day(text):
    try:
        return date.fromisoformat(text)
    except ValueError:
        raise argparse.ArgumentTypeError(f"not a date: {text}") from None


def build_parser():
    parser = Parser(prog="reorder", description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)

    suggest = commands.add_parser("suggest", help="what to order")
    suggest.add_argument("file")
    suggest.add_argument("--days", type=int, help="days the stock has to last (default: 14)")
    suggest.add_argument("--supplier", help="only goods of this supplier")
    suggest.add_argument("--min-packs", type=int, help="leave out smaller orders")
    suggest.set_defaults(run=run_suggest)

    expired = commands.add_parser("expired", help="what has expired or expires soon")
    expired.add_argument("file")
    expired.add_argument("--within", type=int, help="also goods that expire in this number of days (default: 10)")
    expired.add_argument("--fail", action="store_true", help="exit code 1 when goods have expired")
    expired.set_defaults(run=run_expired)

    for command in (suggest, expired):
        command.add_argument("--format", type=output_format, help="text or csv")
        command.add_argument("--today", type=day, help="report for another day, as 2026-03-02")
    return parser


def from_environment(parser, args):
    """An option that was not given can come from the environment. An empty variable does not count."""
    for name, convert in (("days", int), ("within", int), ("format", output_format)):
        variable = f"REORDER_{name.upper()}"
        if getattr(args, name, "") is None and os.environ.get(variable):
            try:
                setattr(args, name, convert(os.environ[variable]))
            except (ValueError, argparse.ArgumentTypeError):
                parser.error(f"{variable}: not usable: {os.environ[variable]}")


def show(rows, fmt, columns, line):
    if fmt == "csv":
        writer = csv.writer(sys.stdout, lineterminator="\n")
        writer.writerow(columns)
        writer.writerows([getattr(row, c) for c in columns] for row in rows)
    else:
        for row in rows:
            print(line(row))


def run_suggest(args, goods, today):
    options = {} if args.days is None else {"days": args.days}
    orders = stock.orders(goods, today, min_packs=args.min_packs, **options)
    if args.supplier:
        orders = [o for o in orders if o.supplier == args.supplier]
    show(
        orders,
        args.format,
        ["item", "supplier", "packs", "pieces"],
        lambda o: f"{o.item:<13} {o.supplier:<11} {o.packs} {'pack' if o.packs == 1 else 'packs'} ({o.pieces})",
    )
    return 0


def run_expired(args, goods, today):
    within = stock.WARN_DAYS if args.within is None else args.within
    rows = stock.expiring(goods, today, within)
    show(rows, args.format, ["item", "expires", "state"], lambda r: f"{r.item:<13} {r.state} {r.expires}")
    return 1 if args.fail and any(r.state == "expired" for r in rows) else 0


def main(argv):
    parser = build_parser()
    args = parser.parse_args(argv)
    from_environment(parser, args)
    try:
        goods = stock.read(args.file)
    except OSError:
        print(f"reorder: cannot read {args.file}", file=sys.stderr)
        return 3
    except stock.BadLine as e:
        print(f"reorder: {args.file}: {e}", file=sys.stderr)
        return 4
    return args.run(args, goods, args.today or date.today())
