import argparse
import sys
from datetime import date

from .lotfile import read_lots, write_lots
from .model import Lot, StockError
from .service import Stockroom
from .storage import Storage


def parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="stockroom")
    p.add_argument("--db", required=True)
    commands = p.add_subparsers(dest="command", required=True)
    today = date.today().isoformat()

    c = commands.add_parser("receive")
    c.add_argument("sku")
    c.add_argument("quantity")
    c.add_argument("--on", default=today)
    c.add_argument("--expires")

    c = commands.add_parser("issue")
    c.add_argument("sku")
    c.add_argument("quantity")
    c.add_argument("--on", default=today)

    c = commands.add_parser("lots")
    c.add_argument("sku", nargs="?")

    c = commands.add_parser("on-hand")
    c.add_argument("sku")
    c.add_argument("--on", default=today)

    c = commands.add_parser("split")
    c.add_argument("lot", type=int)
    c.add_argument("quantity")

    c = commands.add_parser("history")
    c.add_argument("sku")

    c = commands.add_parser("export")
    c.add_argument("file")

    c = commands.add_parser("import")
    c.add_argument("file")
    return p


def show(lot: Lot) -> str:
    return f"{lot.id} {lot.sku} {lot.quantity} {lot.received_on} {lot.expires_on or '-'}"


def run(args, room: Stockroom) -> None:
    if args.command == "receive":
        print(show(room.receive(args.sku, args.quantity, args.on, args.expires)))
    elif args.command == "issue":
        for m in room.issue(args.sku, args.quantity, args.on):
            print(f"lot {m.lot_id}: {m.quantity}")
    elif args.command == "lots":
        for lot in room.lots(args.sku):
            print(show(lot))
    elif args.command == "on-hand":
        print(room.on_hand(args.sku, args.on))
    elif args.command == "split":
        print(show(room.split(args.lot, args.quantity)))
    elif args.command == "history":
        for m in room.history(args.sku):
            print(f"{m.on} lot {m.lot_id}: {m.quantity}")
    elif args.command == "export":
        lots = room.lots()
        write_lots(args.file, lots)
        print(f"{len(lots)} lots written")
    elif args.command == "import":
        print(f"{room.import_lots(read_lots(args.file))} lots added")


def main(argv: list[str]) -> int:
    args = parser().parse_args(argv)
    storage = Storage(args.db)
    try:
        run(args, Stockroom(storage))
        return 0
    except StockError as e:
        print(f"error: {e}", file=sys.stderr)
        return 2
    finally:
        storage.close()
