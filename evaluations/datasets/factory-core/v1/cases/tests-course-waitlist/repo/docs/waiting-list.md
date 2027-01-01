# The waiting list

```python
from datetime import datetime, timedelta
from courses.waitlist import Course

course = Course(places=12, offer_lasts=timedelta(hours=24))
course.join("ana", datetime(2026, 9, 1, 10, 0), member=True)   # "booked"
```

Every method that can change something gets the time `at` at which it happens. Calls come in the order of time.
`offer_lasts` is 24 hours when it is left out.

| Method                          | Returns                                                                       |
| ------------------------------- | ----------------------------------------------------------------------------- |
| `join(person, at, member=False)` | the status of the person: `"booked"` or `"waiting"`                          |
| `leave(person, at)`             | the person who gets an offer because of it, or `None`                         |
| `accept(person, at)`            | `None`; the person is booked                                                  |
| `expire(at)`                    | the list of persons whose offer has ended, in the order in which the offers were made |
| `status(person)`                | `"booked"`, `"offered"`, `"waiting"`, or `None` for somebody who is not on the course |

## Places, order and leaving

1. Who joins while a place is free is booked at once. Everybody else waits.
2. A place that is offered to somebody is not free: a person who joins in the meantime waits.
3. When a place becomes free, it is offered to one waiting person. Members of the centre come before others. Among
   members, and among the others, who joined first comes first.
4. A person can be on a course only once. `join` for somebody who is booked, offered or waiting raises `ValueError`
   and changes nothing. Who has left can join again, and is then the last in line.
5. `leave` works for everybody on the course. When a booked person leaves, or somebody who has an offer, the place
   goes to the next one in line. When a waiting person leaves, nobody gets an offer. Somebody who is not on the course
   raises `KeyError`.

## Offers

6. An offer lasts `offer_lasts` (24 hours when left out). At exactly the end it can still be accepted; after that it has
   ended. An accepted offer is over: the person has a place like everybody else, and `expire` does not touch it.
7. `accept` for somebody without an offer, or after the offer has ended, raises `ValueError`. It changes nothing: an
   ended offer stays until `expire` is called.
8. `expire` takes everybody whose offer has ended off the course and offers each place to the next one in line. They do
   not go back to the waiting list.
9. An offer made by `expire` starts at the time of that call, and has its full length.
