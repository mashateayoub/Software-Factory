const quote = (value) => {
  const text = value === null || value === undefined ? '' : String(value);
  return /[;"\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

export const toCsv = (header, lines) => [header, ...lines].map((l) => l.map(quote).join(';') + '\n').join('');
