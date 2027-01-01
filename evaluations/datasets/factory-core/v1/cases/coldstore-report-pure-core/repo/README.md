# coldstore

Reads the log of the temperature sensors in the cold rooms and says which rooms need attention.
A timer runs it every ten minutes.

```
python3 -m coldstore samples/night.csv --limits samples/limits.json --state state.json --now 2026-03-02T06:00
```

- **Readings**: one line each, `time;sensor;celsius`, for example `2026-03-02T05:50;dairy;3.8`. The lines are not
  always in the order of time. A decimal comma is accepted. Other lines are ignored with a message on standard error.
- **Limits**: for each sensor the highest temperature (`max`), and for how many minutes it may be exceeded
  (`minutes`, 15 when left out).
- **State**: the sensors that were in alarm in the previous run, so that only new alarms raise the exit code.
  The file is written only when the list changed.
- `--now` runs the report for another moment. Later readings do not count.

## Alarms

| Text                       | When                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------- |
| `no readings`              | a sensor in the limits file has sent nothing                                          |
| `silent since 03:10`       | the last reading is more than 30 minutes old                                          |
| `above 5.0 for 40 min`     | the temperature stayed above the limit for the allowed minutes or longer without break |

## Exit codes

`0` no new alarm, `1` at least one new alarm, `2` nothing to report on or a file cannot be read.

Run the tests with `python3 -m unittest`.
