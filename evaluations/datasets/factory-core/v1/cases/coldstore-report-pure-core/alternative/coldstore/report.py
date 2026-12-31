import copy
from datetime import datetime, timedelta


def parse_readings(lines):
    readings, bad_lines = [], []
    for index, raw in enumerate(lines):
        parts = [p.strip() for p in raw.strip().split(";")]
        if parts == [""] or (index == 0 and parts == ["time", "sensor", "celsius"] and " " not in raw):
            continue
        try:
            if len(parts) != 3 or not parts[1]:
                raise ValueError
            readings.append((datetime.fromisoformat(parts[0]), parts[1], float(parts[2].replace(",", "."))))
        except ValueError:
            bad_lines.append(index + 1)
    return readings, bad_lines


class _Sensor:
    def __init__(self, name, limit, rows):
        self.name, self.limit, self.rows = name, limit, rows

    def periods_above(self):
        """Length of each unbroken period above the limit, including the way back."""
        begin = None
        for i, (time, celsius) in enumerate(self.rows):
            above = celsius > self.limit["max"]
            if above and begin is None:
                begin = time
            if begin is not None and (not above or i == len(self.rows) - 1):
                yield time - begin
                begin = None

    def problem(self, now):
        if not self.rows:
            return "no readings"
        last = self.rows[-1][0]
        if now - last > timedelta(minutes=30):
            return f"silent since {last:%H:%M}"
        if self.limit:
            longest = max(self.periods_above(), default=None)
            if longest is not None and longest >= timedelta(minutes=self.limit.get("minutes", 15)):
                return f"above {self.limit['max']:.1f} for {longest // timedelta(minutes=1)} min"
        return None

    def span(self):
        temperatures = sorted(c for _, c in self.rows)
        return f"{temperatures[0]:.1f} .. {temperatures[-1]:.1f}" if temperatures else "-"


def build_report(readings, limits, known_alarms, now):
    limits = copy.deepcopy(limits)
    past = sorted((r for r in readings if r[0] <= now), key=lambda r: r[0])
    extra = sorted({r[1] for r in past} - set(limits))
    sensors = [
        _Sensor(name, limits.get(name), [(t, c) for t, s, c in past if s == name]) for name in [*limits, *extra]
    ]
    report = {"lines": [], "alarms": [], "exit_code": 0}
    for sensor in sensors:
        problem = sensor.problem(now)
        if problem:
            report["alarms"].append(sensor.name)
            text = "ALARM " + problem
            if sensor.name not in known_alarms:
                report["exit_code"] = 1
                text += " (new)"
        else:
            text = "ok" if sensor.limit else "no limit"
        report["lines"].append(f"{sensor.name:<10} {sensor.span():<14} {text}")
    cleared = [name for name in known_alarms if name not in report["alarms"]]
    if cleared:
        report["lines"].append(f"cleared: {', '.join(cleared)}")
    report["lines"].append(f"{len(report['alarms'])} of {len(sensors)} sensors in alarm")
    report["alarms"].sort()
    return report
