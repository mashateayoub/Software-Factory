# Room bookings

People book meeting rooms and invite others. `createApi({ bookings })` gives one function that answers
requests:

```js
const answer = api({ method: 'GET', path: '/bookings/12', userId: 'u-1' });
// { status: 200, body: { id: 12, room: 'Oak', … } }
```

`userId` is the person who is signed in; the web server in front has checked that. `body` is the parsed
JSON body, or undefined.

## Who may see a booking

A person takes part in a booking when they own it or are one of its guests. For everybody else a booking
does not exist: all requests about it answer 404.

| Request             | Who              | Answer                                         |
| ------------------- | ---------------- | ---------------------------------------------- |
| `GET /bookings`     | everybody        | the bookings the person takes part in          |
| `POST /bookings`    | everybody        | `201` and the new booking; the person owns it  |
| `GET /bookings/:id` | owner and guests | the booking                                    |

## Errors

The body of an error is `{ "error": "<text>" }`: 400 for a wrong body, 403 for something the person may
not do with a thing they can see, 404 for a thing they cannot see or that does not exist.
