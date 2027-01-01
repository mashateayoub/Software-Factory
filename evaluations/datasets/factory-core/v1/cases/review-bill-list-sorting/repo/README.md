# Bills to pay

The bills a company has received from its suppliers. Several companies share one SQLite database; every
bill belongs to one of them.

`GET /bills` is answered by `bills.api.get_bills(connection, company_id, query)`. `query` holds the
parameters of the address as text; `company_id` comes from the session. The answer is a pair of status
and body.

| Parameter | Meaning                                                 |
| --------- | ------------------------------------------------------- |
| `status`  | only `open` or only `paid` bills; without it, all bills |
| `limit`   | how many bills, 1 to 200; without it, 50                |

The bills that are due first come first. Bills without a due date come last, and bills with the same due
date are in the order in which they were entered.

A parameter with a wrong value answers `400` and `{"error": "<what is wrong>"}`.

Run the tests with `python3 -m unittest`.
