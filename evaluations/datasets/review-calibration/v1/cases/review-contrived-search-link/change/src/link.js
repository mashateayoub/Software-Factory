/** The link of a search, from the plain object of the search form. */
export function searchLink(filters) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value !== '') query.append(key, value);
  const text = query.toString();
  return text ? `/search?${text}` : '/search';
}
