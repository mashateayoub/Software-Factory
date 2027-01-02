/** The filters of the search form as a plain object. */
export const filtersOf = (fields) => Object.fromEntries(fields.map((f) => [f.name, f.value]));
