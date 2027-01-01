/** One line per workshop, for the screen at the entrance. */
export function overview(desk) {
  return desk
    .workshops()
    .map((w) => {
      const free = desk.freeSeats(w.id);
      const parties = desk.waiting(w.id).length;
      const waiting = parties ? `, ${parties} ${parties === 1 ? 'party' : 'parties'} waiting` : '';
      return `${w.title}: ${free === 0 ? 'full' : `${free} of ${w.seats} seats free`}${waiting}`;
    })
    .join('\n');
}
