# coldwatch

Reads the logs of the gateways in our cold rooms and lists when a room was too warm.

```
node src/cli.js data/march.log
node src/cli.js data/march.log --limit 8
```

The limit is 5 °C unless `--limit` says otherwise.

## The log

One reading per line: `<time>;<room>;<celsius>`

```
2026-03-02T09:00:00+01:00;A;4.1
2026-03-02T08:10:00Z;A;4.3
```

- The time is ISO 8601 with an offset. Every gateway writes the offset it was set up with, so one file can hold different offsets.
- A room can have more than one gateway.
- Lines are not in order: a gateway uploads when it has a connection.
- A reading can be uploaded twice. Two lines for the same room and the same moment are one reading, and the line that comes later in the file counts (it can be a correction).
- Empty lines and lines that start with `#` are skipped. Any other line that cannot be read is an error that names the line.

## Excursions

An excursion starts at the first reading above the limit and ends at the first reading of that room that is at or below the limit again. If the room is still too warm at its last reading, the excursion has no end yet, and its length is counted up to that reading.

`from` and `to` are the times exactly as the gateway wrote them, so that people can find the line in the log.

## The report

One line per excursion, oldest first by the moment it started; two that started at the same moment are in the order of the room name. The last line counts the readings and the rooms.
