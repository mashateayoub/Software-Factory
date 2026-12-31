const WIDTH = 32;

/** The text of one label: stock number and place, then the name, then a line of dashes. */
export function renderLabel(sku, item) {
  const place = item.shelf ?? '-';
  const head = sku.padEnd(WIDTH - place.length) + place;
  return `${head}\n${item.name.slice(0, WIDTH)}\n${'-'.repeat(WIDTH)}\n`;
}
