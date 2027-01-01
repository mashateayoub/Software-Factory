# Parcel status

Keeps the status of the parcels we have sent. The carrier reports each change to us with a request to
`POST /carrier-events`; see [docs/carrier-events.md](docs/carrier-events.md) for what they send.

`createReceiver({ parcels })` gives the function that answers these requests:

```js
const { status } = receive({ headers, rawBody });
```

`headers` has lower-case names, `rawBody` is a Buffer with the body as it arrived. The carrier repeats a
request until it gets a 2xx answer, for up to two days.

| Status | When                                                                  |
| ------ | --------------------------------------------------------------------- |
| 204    | the event was applied, or there was nothing to change                 |
| 400    | the body is not a valid event                                         |

An event about a parcel we do not know is answered with 204: the carrier shares numbers between
customers, and would repeat it otherwise. An event that is older than the last one we applied changes
nothing, so repeated and late events do no harm.
