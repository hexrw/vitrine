// Calendar days as Vitrine counts them: the server's local days, written
// YYYY-MM-DD, so a day view, a usage roll-up and the stored per-day figures
// agree with each other and with the owner's wall clock.

const pad = (n: number) => String(n).padStart(2, '0');

/** The local day a moment falls on. */
export function dayOf(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Local midnight at the start of a day; null when `day` is not a real YYYY-MM-DD date. */
export function startOfDay(day: string): number | null {
  const m = DAY.exec(day);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(y, mo - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) return null;
  return date.getTime();
}

/** The day after (local calendar, so daylight saving changes are handled). */
export function nextDay(day: string): string {
  const start = startOfDay(day);
  if (start === null) throw new Error(`not a day: ${day}`);
  const d = new Date(start);
  return dayOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime());
}

/** Every day from `from` to `to`, both included; null when either is malformed or `to` comes first. */
export function daysBetween(from: string, to: string, max = 366): string[] | null {
  if (startOfDay(from) === null || startOfDay(to) === null || to < from) return null;
  const days: string[] = [];
  for (let day = from; day <= to && days.length <= max; day = nextDay(day)) days.push(day);
  return days;
}
