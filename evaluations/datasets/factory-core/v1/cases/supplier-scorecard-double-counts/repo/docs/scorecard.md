# Supplier scorecard

`scorecard(conn, first_day, last_day, as_of)` returns a list of dictionaries, one per supplier. All three days are texts
such as `2026-03-31`. The scorecard covers the orders placed from `first_day` to `last_day`; both days count fully.
`ordered_at` in the database has a time of day, all other dates do not.

It shows the state on the evening of `as_of`. A delivery, a cancellation or a settled claim dated later has not
happened yet. An order that is cancelled on that day or earlier counts nowhere.

| Column           | Meaning                                                                                                                                                                  |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `rank`           | Place by `spend_cents`, highest first. Equal spend shares a place, and the places after it are skipped (1, 2, 2, 4). `None` for a supplier without orders in the period. |
| `supplier`       | Name of the supplier. Every supplier has a row, also without any order.                                                                                                  |
| `orders`         | Number of orders.                                                                                                                                                        |
| `spend_cents`    | Sum of quantity × price over the order lines. A line without a price takes the list price of the item.                                                                   |
| `unpriced_lines` | Lines where neither the line nor the item has a price, or where the item is not in our list and the line has no price. They count as 0 in `spend_cents`.                  |
| `credit_cents`   | Sum of the settled claims on these orders.                                                                                                                               |
| `late_orders`    | See below.                                                                                                                                                               |
| `on_time_pct`    | See below.                                                                                                                                                               |

An order can arrive in several deliveries; the **last** one decides whether it was late.

- Late: the last delivery came after the promised day, or nothing has been delivered and the promised day is before
  `as_of`.
- Not judged: no promised day was agreed, or nothing has been delivered and the promised day is not over yet.
- On time: all others.

`on_time_pct` is the share of on-time orders among the judged ones (late and on time), in percent, rounded to one
decimal; a half is rounded up (6.25 becomes 6.3). It is `None` when no order was judged.

Rows are sorted by `rank`, then name, then supplier id. Suppliers without a rank come last. Counts and sums are whole
numbers, never `None`.
