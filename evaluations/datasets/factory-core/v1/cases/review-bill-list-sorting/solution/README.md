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
| `sort`    | the order of the bills, see below                       |

`sort` is a list of fields separated by commas: `supplier`, `amount`, `due`. A field can be followed by
`:asc` or `:desc`, in upper or lower case; without it, the order is ascending. `sort=supplier,amount:desc`
sorts by supplier, and the bills of one supplier by amount with the highest first.

- `supplier` ignores the difference between upper and lower case.
- With `due`, bills without a due date come last in both directions.
- Bills that are equal in every field are in the order in which they were entered.

Without `sort`, or with an empty one, the order is `due`.

A parameter with a wrong value answers `400` and `{"error": "<what is wrong>"}`.

Run the tests with `python3 -m unittest`.
