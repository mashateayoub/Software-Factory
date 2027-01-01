export const CATEGORIES = ['hand', 'power', 'machine'];

export function createTool({ code, name, category, dayRate, value }) {
  if (!CATEGORIES.includes(category)) throw new RangeError(`unknown category: ${category}`);
  if (!Number.isInteger(dayRate) || dayRate <= 0) throw new RangeError('dayRate must be whole cents');
  return { code, name, category, dayRate, value, inService: true };
}

/** Machines need an instruction before the first rental. */
export const needsInstruction = (tool) => tool.category === 'machine';
