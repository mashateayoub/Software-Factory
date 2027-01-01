# Carrier events

From the handbook of the carrier.

## Body

```json
{ "parcel": "PX-20931", "status": "delivered", "at": "2026-04-02T10:15:00Z" }
```

`status` is one of `collected`, `in_transit`, `delivered`, `returned`. `at` is the time of the event.

## Signature

Each request has a header `X-Carrier-Signature`:

```
X-Carrier-Signature: t=1775124900,v1=<hex>
```

- `t` is the time of sending, in seconds since 1970. A repeated request has a new time and signature.
- `v1` is the HMAC-SHA256 of the text `<t>.<body>` with the signing key, as 64 hexadecimal digits. The
  body is used byte for byte, as it was sent.
- While a signing key is being replaced, the header has one `v1` for each key:
  `t=…,v1=<hex>,v1=<hex>`. The request is genuine when one of them is right.
- Other parts, such as `v0=…`, can appear and must be ignored.

We advise to refuse requests whose time is more than five minutes away from your clock.
