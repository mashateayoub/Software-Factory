import json
import sys
from datetime import date

from . import Catalogue, build_quote


def main(argv):
    if len(argv) != 2:
        print("usage: python3 -m hire <catalogue.json> <requests.jsonl>", file=sys.stderr)
        return 2
    catalogue = Catalogue(argv[0])
    with open(argv[1], encoding="utf-8") as requests:
        for line in filter(str.strip, requests):
            r = json.loads(line)
            start = date.fromisoformat(r["start"])
            quote = build_quote(catalogue, r["item"], start, r["days"], r.get("extras", []))
            extras = ", ".join(l.label for l in quote.lines[1:]) or "no extras"
            print(f"{r['start']}  {quote.lines[0].label}  {quote.total / 100:.2f}  ({extras})")
    return 0


sys.exit(main(sys.argv[1:]))
