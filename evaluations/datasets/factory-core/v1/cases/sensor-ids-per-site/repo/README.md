# cold-chain

Watches the temperature sensors of a food warehouse: which devices there are, what they measured, and which readings are outside the limits. Node 20, no packages, one JSON file.

```
node src/cli.js data.json serve 8080
node src/cli.js data.json import readings.csv
node src/cli.js data.json report
```

## HTTP

| Request                       | Answer                                                                                                                            |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `PUT /devices/:id`            | 200 and the device. Body `{ "name", "unit", "min", "max" }`. Makes the device or replaces its settings; its readings stay.        |
| `GET /devices`                | 200 `{ "items": [device] }`, by id                                                                                                |
| `GET /devices/:id`            | 200 and the device: `{ "id", "name", "unit", "min", "max" }`                                                                      |
| `DELETE /devices/:id`         | 204. Its readings go too.                                                                                                         |
| `POST /devices/:id/readings`  | 201 and the reading. Body `{ "at": "2026-05-04T10:00:00Z", "value": 4.5 }`                                                        |
| `GET /devices/:id/readings`   | 200 `{ "items": [reading] }`, by time                                                                                             |
| `GET /alerts`                 | 200 `{ "items": [{ "device", "at", "value", "limit" }] }`: readings below `min` or above `max`, with that limit, by time and device |

A device id has 1 to 40 small letters, digits, dots, colons and dashes, and starts with a letter or a digit, for example `t-01` or `hall:t-01`.

Errors have the body `{ "error": { "code", "message" } }`: 400 `invalid`, 404 `not_found`, 405 `method_not_allowed`.

## Command line

- `import` reads a CSV file with the header `device,at,value` and adds the readings. When one row is wrong or names an unknown device, nothing is added. Fields have no quotes.
- `report` prints one line for each device, by id: `t-01: 3 readings, last 4.5 C at 2026-05-04T10:00:00Z`, or `t-02: no readings`.
- A command that cannot be done prints `error: ...` on standard error and ends with exit code 2.

The layers: `model.js` (what is valid), `store.js` (the file), `registry.js` (the rules), `server.js` (HTTP), `cli.js`.

Tests: `npm test`
