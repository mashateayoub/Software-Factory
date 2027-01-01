# HTTP conventions

Every HTTP interface of the lab follows these rules.

## Bodies

- Answers with a body are JSON, with `content-type: application/json; charset=utf-8`.
- A request body is at most 10000 bytes and is a JSON object.

## Errors

Every error has the body `{ "error": { "code": "...", "message": "..." } }`. `message` is for people.

| Status | code                     | When                                                        |
| ------ | ------------------------ | ----------------------------------------------------------- |
| 400    | `invalid`                | the body or a query parameter is not as it must be          |
| 404    | `not_found`              | there is nothing at this address                            |
| 405    | `method_not_allowed`     | the address does not take this method; header `allow`       |
| 409    | `wrong_state`            | the thing is in a state that does not allow this            |
| 412    | `precondition_failed`    | `if-match` is not the current tag                           |
| 413    | `too_large`              | the body is too large                                       |
| 415    | `unsupported_media_type` | the body has another media type than the address takes      |
| 428    | `precondition_required`  | a change without `if-match`                                 |

A 400 caused by members of the body or by query parameters also has `error.fields`: the names of all of them that
are wrong, sorted. A body that is not JSON, or not an object, has no `fields`.

When a request is wrong in more than one way, the answer is the first of: 404, 405, 415, 413, 428, 412, 400, 409.

## Changes without lost updates

- An answer with one thing has the header `etag`, a strong tag in double quotes. It is different after every change
  that alters the thing.
- Every request that changes an existing thing sends the tag it read in `if-match`. Without the header the answer is
  428, with anything but the current tag (also `*`) 412. Nothing changes then.
- A `GET` of one thing with the current tag in `if-none-match` is answered with 304, the `etag` and no body.

## Partial changes

`PATCH` takes a JSON merge patch (`content-type: application/merge-patch+json`): the members of the body replace
those of the thing, `null` removes an optional one, members that are not in the body stay. A member that cannot be
changed this way makes the whole request a 400; nothing is changed.

`POST` and `PUT` take `application/json`. Parameters such as `; charset=utf-8` are allowed on both types.
