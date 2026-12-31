import argparse
import json
import os
import sys
from datetime import datetime

from coldstore.report import build_report, parse_readings


def main(argv):
    parser = argparse.ArgumentParser(prog="coldstore")
    parser.add_argument("readings")
    parser.add_argument("--limits", required=True)
    parser.add_argument("--state")
    parser.add_argument("--now", type=datetime.fromisoformat)
    args = parser.parse_args(argv)

    try:
        with open(args.limits, encoding="utf-8") as f:
            limits = json.load(f)
        with open(args.readings, encoding="utf-8") as f:
            readings, bad_lines = parse_readings(f)
    except OSError as e:
        print(f"cannot read {e.filename}", file=sys.stderr)
        return 2

    for number in bad_lines:
        print(f"line {number}: ignored", file=sys.stderr)
    if not readings:
        print("no readings", file=sys.stderr)
        return 2

    now = args.now or datetime.now()
    known = _read_state(args.state)
    report = build_report(readings, limits, known, now)
    for line in report["lines"]:
        print(line)
    if args.state and report["alarms"] != known:
        with open(args.state, "w", encoding="utf-8") as f:
            f.write(json.dumps(report["alarms"]) + "\n")
    return report["exit_code"]


def _read_state(path):
    if not path or not os.path.exists(path):
        return []
    with open(path, encoding="utf-8") as f:
        return json.load(f)
