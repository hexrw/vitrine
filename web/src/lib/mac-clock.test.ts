import { describe, expect, test } from 'bun:test';
import { macInstant } from './mac-clock';

describe('macInstant', () => {
  const noon = Date.UTC(2026, 11, 17, 12, 0);

  test('a time on the Mac’s clock is the instant it showed it, whatever zone the page is in', () => {
    // 12:00 UTC is 13:00 in Prague and 07:00 in New York.
    expect(macInstant('12:02', noon, 'Europe/Prague')).toBe(Date.UTC(2026, 11, 17, 11, 2));
    expect(macInstant('06:30', noon, 'America/New_York')).toBe(Date.UTC(2026, 11, 17, 11, 30));
    expect(macInstant('13:00', noon, 'Europe/Prague')).toBe(noon);
  });

  test('a time later than the prompt was the day before', () => {
    expect(macInstant('23:50', noon, 'Europe/Prague')).toBe(Date.UTC(2026, 11, 16, 22, 50));
    const firstOfMonth = Date.UTC(2026, 11, 1, 5, 0);
    expect(macInstant('22:00', firstOfMonth, 'Europe/Prague')).toBe(Date.UTC(2026, 10, 30, 21, 0));
  });

  test('with no zone given it is this page’s own: the same clock time comes back', () => {
    const near = new Date(2026, 11, 17, 14, 5).getTime();
    const at = new Date(macInstant('14:00', near));
    expect([at.getHours(), at.getMinutes()]).toEqual([14, 0]);
  });
});
