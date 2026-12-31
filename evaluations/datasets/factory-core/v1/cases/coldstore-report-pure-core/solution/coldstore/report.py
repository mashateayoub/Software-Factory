"""What the report says. No files, no clock, no output: see cli.py for those."""

from datetime import datetime, timedelta

HEADER = "time;sensor;celsius"
DEFAULT_MINUTES = 15
SILENT_AFTER = timedelta(minutes=30)


def parse_readings(lines):
    """Return the readings as (time, sensor, celsius) in the given order, and the numbers of ignored lines."""
    readings = []
    bad_lines = []
    for number, line in enumerate(lines, start=1):
        line = line.strip()
        if not line or (number == 1 and line == HEADER):
            continue
        try:
            readings.append(_parse_line(line))
        except ValueError:
            bad_lines.append(number)
    return readings, bad_lines


def build_report(readings, limits, known_alarms, now):
    """Return the 'lines' to show, the sorted 'alarms' and the 'exit_code' (1 for a new alarm)."""
    sensors = {}
    for time, sensor, celsius in sorted(readings, key=lambda r: r[0]):
        if time <= now:
            sensors.setdefault(sensor, []).append((time, celsius))

    names = list(limits) + sorted(s for s in sensors if s not in limits)
    lines = []
    alarms = []
    for name in names:
        rows = sensors.get(name, [])
        alarm, text = _judge(rows, limits.get(name), now)
        if alarm:
            alarms.append(name)
            text = f"ALARM {text}" + ("" if name in known_alarms else " (new)")
        lines.append(f"{name:<10} {_span(rows):<14} {text}")

    cleared = [name for name in known_alarms if name not in alarms]
    if cleared:
        lines.append("cleared: " + ", ".join(cleared))
    lines.append(f"{len(alarms)} of {len(names)} sensors in alarm")
    new = any(name not in known_alarms for name in alarms)
    return {"lines": lines, "alarms": sorted(alarms), "exit_code": 1 if new else 0}


def _parse_line(line):
    time, sensor, celsius = line.split(";")
    if not sensor.strip():
        raise ValueError("no sensor")
    return datetime.fromisoformat(time.strip()), sensor.strip(), float(celsius.replace(",", "."))


def _span(rows):
    if not rows:
        return "-"
    values = [celsius for _, celsius in rows]
    return f"{min(values):.1f} .. {max(values):.1f}"


def _judge(rows, limit, now):
    """Whether a sensor is in alarm, and why. `rows` are its readings in the order of time."""
    if not rows:
        return True, "no readings"
    # A sensor that stopped sending matters more than what it sent before.
    last = rows[-1][0]
    if now - last > SILENT_AFTER:
        return True, f"silent since {last:%H:%M}"
    if limit is None:
        return False, "no limit"
    longest = _longest_above(rows, limit["max"])
    if longest is not None and longest >= timedelta(minutes=limit.get("minutes", DEFAULT_MINUTES)):
        return True, f"above {limit['max']:.1f} for {int(longest.total_seconds() // 60)} min"
    return False, "ok"


def _longest_above(rows, maximum):
    """The longest unbroken time above the maximum, or None when it was never above."""
    longest = None
    start = None
    for time, celsius in rows:
        if start is not None:
            # The time up to the reading that is back in range counts too.
            longest = max(longest, time - start)
        # Asked this way round, a reading that is no number ends the period, as it always has.
        if celsius > maximum:
            if start is None:
                start = time
                longest = longest or timedelta(0)
        else:
            start = None
    return longest
