# cold-chain

Watches the temperature sensors of a food warehouse: which devices there are, what they measured, and which readings are outside the limits. Node 20, no packages, one JSON file.

```
node src/cli.js data.json serve 8080
node src/cli.js data.json import readings.csv
node src/cli.js data.json report
```

## HTTP

A device is identified by its site and its id together. The addresses below exist for each site, as `/sites/:site/devices...`, and without a site for the site `main`: `/devices/t-01` is `/sites/main/devices/t-01`. A site exists while it has a device.

| Request | Answer |
| --- | --- |
| `PUT /sites/:site/devices/:id` | 200 and the device. Body `{ "name", "unit", "min", "max" }`. Makes the device or replaces its settings; its readings stay. |
| `GET /sites/:site/devices` | 200 `{ "items": [device] }`, by id |
| `GET /sites/:site/devices/:id` | 200 and the device: `{ "site", "id", "name", "unit", "min", "max" }` |
| `DELETE /sites/:site/devices/:id` | 204. Its readings go too. |
| `POST /sites/:site/devices/:id/readings` | 201 and the reading. Body `{ "at": "2026-05-04T10:00:00Z", "value": 4.5 }` |
| `GET /sites/:site/devices/:id/readings` | 200 `{ "items": [reading] }`, by time |
| `GET /sites` | 200 `{ "items": [{ "site", "devices" }] }`: the sites and their number of devices, by name |
| `GET /alerts`, `GET /alerts?site=north` | 200 `{ "items": [{ "site", "device", "at", "value", "limit" }] }`: readings below `min` or above `max`, with that limit, by time, site and device |

A site name has 1 to 40 small letters, digits and dashes, and starts with a letter or a digit.

A device id has 1 to 40 small letters, digits, dots, colons and dashes, and starts with a letter or a digit, for example `t-01` or `hall:t-01`.

Errors have the body `{ "error": { "code", "message" } }`: 400 `invalid`, 404 `not_found`, 405 `method_not_allowed`.

## Command line

- `import` reads a CSV file with the header `site,device,at,value` and adds the readings. An empty site is `main`, and so is a file with the header `device,at,value`. When one row is wrong or names an unknown device, nothing is added. Fields have no quotes.
- `report` prints one line for each device, by site and id: `t-01: 3 readings, last 4.5 C at 2026-05-04T10:00:00Z` for a device of `main`, `north/t-02: no readings` for other sites.
- A command that cannot be done prints `error: ...` on standard error and ends with exit code 2.

The layers: `model.js` (what is valid), `store.js` (the file), `registry.js` (the rules), `server.js` (HTTP), `cli.js`.

Tests: `npm test`
