/** Lists shown as text: one item per line, or separated by commas. */
export const listText = (items: string[], inline = false) => items.join(inline ? ', ' : '\n');

/**
 * The items of an edited text. An untouched text gives back exactly the original list, so an item that
 * itself contains a line break is not split by merely opening the editor.
 */
export function parseList(text: string, original: string[], inline = false): string[] {
  if (text === listText(original, inline)) return original;
  return text
    .split(inline ? ',' : '\n')
    .map((x) => x.trim())
    .filter(Boolean);
}
