// Calendar days as the server writes them (YYYY-MM-DD), in local time, and counting in them. Their
// names are in days.ts, which comes with the pages and exports these too.

const pad = (n: number) => String(n).padStart(2, '0');

/** A moment's local calendar day, YYYY-MM-DD (as the server writes days). */
export function isoDay(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** A day as a local date, at its midnight. */
export function parseDay(day: string): Date {
  const [y = 1970, m = 1, d = 1] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** The day `n` days after (or before) `day`, counted in calendar days. */
export function addDays(day: string, n: number): string {
  const d = parseDay(day);
  return isoDay(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12).getTime());
}
