# room-bookings

Bookings of the meeting rooms in a shared office building. Node 20, no packages.

- `src/calendar.js`: the bookings, in memory, and the rules for them. Two bookings of one room never overlap; one may start at the minute another one ends.
- `src/server.js`: the HTTP interface, described in [docs/api.md](docs/api.md).
- [docs/http-conventions.md](docs/http-conventions.md): what all our HTTP services have in common. New services follow it.

```js
import { Calendar } from './src/calendar.js';

const calendar = new Calendar({ rooms: ['attic', 'garden'] });
calendar.book({ room: 'attic', from: '2026-06-01T09:00', to: '2026-06-01T10:30', title: 'Interviews' });
```

Tests: `npm test`
