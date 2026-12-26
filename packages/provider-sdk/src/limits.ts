const UNIT_MS: Record<string, number> = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 };
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * When a provider's usage limit ends, as its CLI wrote it, or undefined when it does not say. The forms:
 * `try again at 2:24 PM` (that day), `try again at Dec 28th, 2026 2:24 PM`, `try again in 3 days 4 hours`
 * and `…limit reached|1766690640` (Unix seconds). Clock times are in the time zone of the CLI.
 */
export function limitResetsAt(
  text: string,
  opts: { now?: number; /** The CLI ran where the clock is UTC, such as a container. */ utc?: boolean } = {},
): string | undefined {
  const now = opts.now ?? Date.now();
  const iso = (ms: number) => (Number.isFinite(ms) ? new Date(ms).toISOString() : undefined);
  const epoch = /limit reached\|(\d{10})\b/.exec(text);
  if (epoch) return iso(Number(epoch[1]) * 1000);
  const at =
    /try again at (?:([a-z]{3})[a-z]* (\d{1,2})(?:st|nd|rd|th)?, (\d{4}) )?(\d{1,2}):(\d{2}) ?([ap])m/i.exec(
      text,
    );
  if (at) {
    const today = new Date(now);
    const hour = (Number(at[4]) % 12) + (at[6]!.toLowerCase() === 'p' ? 12 : 0);
    const month = at[1] ? MONTHS.indexOf(at[1].toLowerCase()) : -1;
    if (at[1] && month < 0) return undefined;
    const date: [number, number, number] = at[1]
      ? [Number(at[3]), month, Number(at[2])]
      : opts.utc
        ? [today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()]
        : [today.getFullYear(), today.getMonth(), today.getDate()];
    return iso(
      opts.utc ? Date.UTC(...date, hour, Number(at[5])) : new Date(...date, hour, Number(at[5])).getTime(),
    );
  }
  const wait =
    /try again in ((?:\d+(?:\.\d+)?\s*(?:days?|hours?|minutes?|seconds?|[dhms])\b[\s,and]*)+)/i.exec(text);
  if (wait) {
    let ms = 0;
    for (const [, n, unit] of wait[1]!.matchAll(/(\d+(?:\.\d+)?)\s*([dhms])/gi))
      ms += Number(n) * UNIT_MS[unit!.toLowerCase()]!;
    return iso(now + ms);
  }
  return undefined;
}
