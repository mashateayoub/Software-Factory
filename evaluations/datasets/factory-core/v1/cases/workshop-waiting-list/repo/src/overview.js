/** One line per workshop, for the screen at the entrance. */
export function overview(desk) {
  return desk
    .workshops()
    .map((w) => {
      const free = desk.freeSeats(w.id);
      return `${w.title}: ${free === 0 ? 'full' : `${free} of ${w.seats} seats free`}`;
    })
    .join('\n');
}
