import argparse
import json
import sys
from datetime import datetime
from pathlib import Path

from . import report


def main(argv):
    parser = argparse.ArgumentParser(prog="coldstore")
    parser.add_argument("readings")
    parser.add_argument("--limits", required=True)
    parser.add_argument("--state")
    parser.add_argument("--now", type=datetime.fromisoformat)
    args = parser.parse_args(argv)

    try:
        limits = json.loads(Path(args.limits).read_text(encoding="utf-8"))
        lines = Path(args.readings).read_text(encoding="utf-8").split("\n")
    except OSError as e:
        print(f"cannot read {e.filename}", file=sys.stderr)
        return 2

    readings, bad_lines = report.parse_readings(lines)
    sys.stderr.write("".join(f"line {n}: ignored\n" for n in bad_lines))
    if not readings:
        sys.stderr.write("no readings\n")
        return 2

    state = Path(args.state) if args.state else None
    known = json.loads(state.read_text(encoding="utf-8")) if state and state.exists() else []
    result = report.build_report(readings, limits, known, args.now or datetime.now())
    print("\n".join(result["lines"]))
    if state and result["alarms"] != known:
        state.write_text(json.dumps(result["alarms"]) + "\n", encoding="utf-8")
    return result["exit_code"]
