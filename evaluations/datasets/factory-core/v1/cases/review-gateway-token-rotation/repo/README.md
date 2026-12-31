# Sensor intake

Takes readings from the gateways in the greenhouses. Not in use yet: the first gateways are installed next
month, so there is no stored data to care for.

## Gateways

`GatewayRegistry` knows the gateways. An operator registers a gateway and types its token into the device.
A gateway id has lower-case letters, digits and dashes (`north-3`). It is printed on the device and is not
a secret.

| Method               | What it does                                                       |
| -------------------- | ------------------------------------------------------------------ |
| `register(id)`       | adds a gateway and returns its token                               |
| `remove(id)`         | the gateway can no longer send                                     |
| `authenticate(text)` | the id of the gateway for an `Authorization` header, or null       |
| `toJSON()`           | what the server writes to its data file; `fromJSON(data)` reads it |

## Readings

`createIntake({ registry, readings, log })` gives the function that answers `POST /readings`:

```js
const { status } = intake({ headers: { authorization: 'Bearer <token>' }, body: { sensor: 't1', value: 21.4 } });
```

It answers `204` when the reading was stored, `401` for an unknown token and `400` for a body that is not a
reading. Requests that are refused are written to the log.
