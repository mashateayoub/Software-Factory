# Many towns, one database

All towns share the tables. A town must never see, count or change the records of another town.

- Almost every table has a `town_id`. Functions in `queries.py` get the town as the argument `town_id`, right
  after the connection, and work on the rows of that town only.
- An id of another town is treated like an id that does not exist: functions for one record raise `NotFound`,
  functions for many records skip it.
- `id` is unique in the whole table. The numbers that people know (permit numbers, card numbers of readers,
  numbers of trees and lights) are unique **within a town** only. Two towns can both have a reader with card 1001.

There are two exceptions:

- `holidays` and `postcodes` are the same for all towns and have no `town_id`.
- `civic/reports/operator.py` counts over all towns, for our own capacity planning. It shows numbers only and is
  not reachable for town staff.
