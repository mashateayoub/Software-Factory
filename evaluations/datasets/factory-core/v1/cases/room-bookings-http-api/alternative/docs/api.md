# HTTP interface

`createServer({ calendar })` in `src/server.js`. Errors, pages and safe retries are those of the [HTTP conventions](http-conventions.md).

A booking: `{ "id": "bk-000001", "room": "attic", "from": "2026-06-01T09:00", "to": "2026-06-01T10:30", "title": "Interviews" }`

| Request                | Answer                                                                                                                                   |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /bookings`       | 201, the booking, and its address in `location`. The body has all fields but `id`. 409 when the slot is taken. Takes `Idempotency-Key`.    |
| `GET /bookings`        | 200, a page of bookings, by start and then by id. `room` limits it to one room; `limit` and `cursor` as in the conventions.               |
| `GET /bookings/:id`    | 200 and the booking                                                                                                                      |
| `DELETE /bookings/:id` | 204; the slot is free again                                                                                                              |

Remembered retries live as long as the server, like the bookings.
