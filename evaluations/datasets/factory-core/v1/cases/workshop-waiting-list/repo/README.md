# workshop-desk

Seats in the workshops of a craft centre: who comes, and how many seats are left. People book for a party: themselves, or a few people together.

```js
import { BookingDesk } from './src/desk.js';

const desk = new BookingDesk([{ id: 'glaze', title: 'Glazing for beginners', seats: 8 }]);
const booking = desk.book('glaze', 'Ines', 3); // { id: 'b1', workshop: 'glaze', name: 'Ines', seats: 3, status: 'confirmed' }
desk.freeSeats('glaze'); // 5
desk.resize(booking.id, 2);
desk.cancel(booking.id);
```

| Method                       | What it does                                                                                     |
| ---------------------------- | ------------------------------------------------------------------------------------------------ |
| `book(workshop, name, seats)` | Books seats (1 if left out) and returns the booking                                              |
| `resize(bookingId, seats)`   | Changes the size of a party, if there are enough free seats, and returns the booking             |
| `cancel(bookingId)`          | Ends a booking and returns it, with the status `cancelled`                                       |
| `freeSeats(workshop)`        | Seats that no confirmed booking holds                                                            |
| `bookings(workshop)`         | The confirmed bookings, in the order in which they were made: the trainer's attendance list      |

A party is never split. Bookings that are returned are copies: changing one changes nothing at the desk.

Whatever is refused throws a `BookingError` with a `code` and changes nothing:

| Code        | Why                                                          |
| ----------- | ------------------------------------------------------------ |
| `unknown`   | There is no such workshop, or no such booking (any more)     |
| `bad-seats` | The number of seats is not a whole number of at least 1      |
| `full`      | There are not enough free seats                              |

`overview(desk)` in `src/overview.js` gives one line per workshop for the screen at the entrance.
