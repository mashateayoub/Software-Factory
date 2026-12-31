# HTTP conventions

All our HTTP services follow these rules, so that one client library works with every service.

## Bodies

- Bodies are JSON, with the header `content-type: application/json; charset=utf-8` in answers. An answer 204 has no body.
- A request with a body must have the media type `application/json`; parameters such as `; charset=utf-8` are fine. Otherwise: 415 `unsupported_media_type`.
- A body of more than 16 KiB (16384 bytes): 413 `too_large`. A body that is not JSON: 400 `invalid_json`.

## Errors

Every error has the body

```json
{ "error": { "code": "validation_failed", "message": "from must be before to", "field": "to" } }
```

`code` is for programs, `message` for people. `field` is there when one field or query parameter is at fault.

| Status | Code                     | When                                                                                         |
| ------ | ------------------------ | -------------------------------------------------------------------------------------------- |
| 400    | `invalid_json`           | see above                                                                                    |
| 400    | `invalid_query`          | a query parameter that the address does not know, or a value it cannot use; `field` names it |
| 404    | `not_found`              | an unknown address, or a thing that does not exist (any more)                                |
| 405    | `method_not_allowed`     | the address exists, the method does not; the header `allow` lists the methods                |
| 409    | `conflict`               | the request is fine, but not possible in the present state                                   |
| 413    | `too_large`              | see above                                                                                    |
| 415    | `unsupported_media_type` | see above                                                                                    |
| 422    | `validation_failed`      | the JSON is not an object, or a field is missing or wrong                                    |
| 422    | `idempotency_key_reused` | see below                                                                                    |

## Lists

- `{ "items": [...], "nextCursor": "..." }`. `nextCursor` is null when there is nothing after this page, also when the page is full.
- `limit` is a whole number from 1 to 100, 20 when it is left out.
- `cursor` is the `nextCursor` of the page before. Clients do not look inside it. A value that cannot be a cursor is `invalid_query`.
- Walking through the pages is safe while others work: an entry that exists during the whole walk is returned exactly once, whatever is added or removed between two pages, also when the last entry of the page before was removed.

## Safe retries

A `POST` that makes something accepts the header `Idempotency-Key`, so that a client which got no answer can send the request again.

- The first request with a key that succeeds is remembered, with its answer. The same key with the same body gets that answer again (status, `location` and body) and the header `idempotent-replay: true`, and nothing is made. This stays so when the thing was changed or removed since.
- Bodies are the same when they are equal as JSON: spaces and the order of the fields do not matter.
- The same key with another body is 422 `idempotency_key_reused`.
- A request that failed is not remembered: the key can be used again, with the same or another body.
- Requests without the header are never compared.
