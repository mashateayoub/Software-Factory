# The command as it was before the work: SameAsBefore compares with it.
import argparse
import json
import os
import sys
from datetime import datetime, timedelta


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
        f = open(args.readings, encoding="utf-8")
    except OSError as e:
        print(f"cannot read {e.filename}", file=sys.stderr)
        return 2

    readings = []
    number = 0
    with f:
        for line in f:
            number += 1
            line = line.strip()
            if not line or (number == 1 and line == "time;sensor;celsius"):
                continue
            try:
                time, sensor, celsius = line.split(";")
                if not sensor.strip():
                    raise ValueError("no sensor")
                readings.append(
                    (datetime.fromisoformat(time.strip()), sensor.strip(), float(celsius.replace(",", ".")))
                )
            except ValueError:
                print(f"line {number}: ignored", file=sys.stderr)
    if not readings:
        print("no readings", file=sys.stderr)
        return 2

    now = args.now or datetime.now()
    readings.sort(key=lambda r: r[0])
    sensors = {}
    for time, sensor, celsius in readings:
        if time <= now:
            sensors.setdefault(sensor, []).append((time, celsius))

    known = []
    if args.state and os.path.exists(args.state):
        with open(args.state, encoding="utf-8") as f:
            known = json.load(f)

    alarms = []
    new = False
    names = list(limits) + sorted(s for s in sensors if s not in limits)
    for name in names:
        rows = sensors.get(name)
        limit = limits.get(name)
        if limit is not None:
            limit.setdefault("minutes", 15)
        if not rows:
            text = "no readings"
            span = "-"
            alarm = True
        else:
            low = min(c for _, c in rows)
            high = max(c for _, c in rows)
            span = f"{low:.1f} .. {high:.1f}"
            alarm = False
            text = "ok"
            if limit is None:
                text = "no limit"
            else:
                longest = None
                start = None
                for time, celsius in rows:
                    if start is not None:
                        # The time up to the reading that is back in range counts too.
                        if longest is None or time - start > longest:
                            longest = time - start
                    if celsius > limit["max"]:
                        if start is None:
                            start = time
                            longest = longest or timedelta(0)
                    else:
                        start = None
                if longest is not None and longest >= timedelta(minutes=limit["minutes"]):
                    alarm = True
                    text = f"above {limit['max']:.1f} for {int(longest.total_seconds() // 60)} min"
            # A sensor that stopped sending matters more than what it sent before.
            if now - rows[-1][0] > timedelta(minutes=30):
                alarm = True
                text = f"silent since {rows[-1][0]:%H:%M}"
        if alarm:
            alarms.append(name)
            text = f"ALARM {text}"
            if name not in known:
                new = True
                text += " (new)"
        print(f"{name:<10} {span:<14} {text}")

    cleared = [name for name in known if name not in alarms]
    if cleared:
        print("cleared: " + ", ".join(cleared))
    print(f"{len(alarms)} of {len(names)} sensors in alarm")

    alarms.sort()
    if args.state and alarms != known:
        with open(args.state, "w", encoding="utf-8") as f:
            f.write(json.dumps(alarms) + "\n")
    return 1 if new else 0
