# Members of the tool library

There are no passwords. Members enter their e-mail address and get a link that works once, for 15 minutes.

`createApp({ store, mailer, log, siteUrl, trustedSites })` gives a function that answers requests. A request is
`{ method, url, body }`, where `url` is the path with the query, as in Node; an answer is
`{ status, headers, body }`.

| Request                   | Answer                                                                          |
| ------------------------- | ------------------------------------------------------------------------------- |
| `POST /sign-in`           | sends a link to `body.email`; always `202`, so nobody learns who is a member    |
| `GET /enter?token&next`   | uses the link: `303` with a session cookie, or `410` for an old link            |

After signing in, people go to `next`, which `POST /sign-in` takes from `body.next`: a path on this site
(`/loans?page=2`) or an address on one of the `trustedSites` (`https://shop.example.com/cart`). Without it,
and for any other address, they go to `/home`.

When the store cannot be reached, `GET /enter` answers `503`. The link still works afterwards.

- `store` keeps members, links and sessions. In production that is a database on another machine: every
  method is asynchronous, and throws when the database cannot be reached. A method that throws has changed
  nothing.
- `mailer.send({ to, link })` sends the message.
- `log.info(message, details)` and `log.error(message, details)` write to the log.

## Logs

The log goes to a service outside our network that many volunteers can read. Sign-in tokens, session ids
and e-mail addresses do not belong in it.
