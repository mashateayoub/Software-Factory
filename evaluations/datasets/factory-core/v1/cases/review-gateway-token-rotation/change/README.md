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
| `rotate(id)`         | returns a new token; the one before works for another 24 hours     |
| `remove(id)`         | the gateway can no longer send, with any token                     |
| `authenticate(text)` | the id of the gateway for an `Authorization` header, or null       |
| `toJSON()`           | what the server writes to its data file; `fromJSON(data)` reads it |

A token is shown once, when it is made. The registry and the data file only have its SHA-256 hash. When a
token is lost, rotate it. At most two tokens of a gateway work at the same time: after a second rotation
within 24 hours, the oldest one stops at once. When a token was stolen, use `remove` and `register`, because
`rotate` leaves it working for a day.

## Readings

`createIntake({ registry, readings, log })` gives the function that answers `POST /readings`:

```js
const { status } = intake({ headers: { authorization: 'Bearer <token>' }, body: { sensor: 't1', value: 21.4 } });
```

It answers `204` when the reading was stored, `401` for an unknown token and `400` for a body that is not a
reading. Requests that are refused are written to the log.
