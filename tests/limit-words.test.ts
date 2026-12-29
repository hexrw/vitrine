// The plan's limits in words outside the page: `vitrine usage` (src/cli/usage.ts) and the line a
// session is told when use runs ahead (src/hooks/limits.ts, docs/usage.md).
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { usageLines } from '../src/cli/usage.ts';
import { type Db, open } from '../src/core/db.ts';
import { setSettings } from '../src/core/settings.ts';
import { limitsPromptNote } from '../src/hooks/limits.ts';
import { KEPT_KEY, readLimitsNow } from '../src/server/limits.ts';
import type { PlanLimitWindow } from '../src/shared/types.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-limit-words-'));
process.env.VITRINE_HOME = HOME;
const db: Db = open();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOW = new Date(2026, 11, 28, 13, 0).getTime();
const RESET = NOW + 2 * HOUR;
const WEEK = NOW + 3.5 * DAY;

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

/** The row the server keeps: each account's 5-hour and weekly share, the first one active. */
function keep(accounts: [string, number, number][], readAt = NOW) {
  const all = accounts.map(([key, five, week]) => {
    const window = (kind: 'five-hour' | 'weekly', used: number, resetsAt: number) =>
      ({
        key: kind === 'weekly' ? 'seven_day' : 'five_hour',
        kind,
        label: kind,
        usedPercent: used,
        resetsAt,
      }) satisfies PlanLimitWindow;
    const windows = [window('five-hour', five, RESET), window('weekly', week, WEEK)];
    return { key, label: `${key.slice(0, 2)}…`, limits: { readAt, windows } };
  });
  db.sqlite
    .query('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)')
    .run(KEPT_KEY, JSON.stringify({ accounts: all, active: all[0]?.key }), NOW);
}
let sid = 0;
const session = () => `s-${++sid}`;

beforeEach(() => {
  db.sqlite.exec('DELETE FROM settings');
  setSettings(db, { timeFormat: '24h' });
});

describe('vitrine usage', () => {
  test('each window at this rate, and what waits', async () => {
    keep([['ada@example.com', 75, 40]]);
    const read = await readLimitsNow(db, NOW);
    const o = { now: NOW, held: null, keepFrom: 85, prefs: { timeFormat: '24h' as const } };
    expect(usageLines(read, o)).toEqual([
      'ad…, read 0 min ago',
      '  the 5-hour window: 75% used, resets at 15:00; at this rate spent at 14:00, 1 h before it resets',
      '  the weekly limit: 40% used, resets at Fri 01:00; lasts to the reset at this rate; 10 points behind an even pace',
      'Work that starts by itself runs; it waits once 85% of the 5-hour window is used (planKeepFrom)',
    ]);
    const held = {
      why: 'plan-share' as const,
      about: 'five-hour' as const,
      until: RESET,
      left: 12,
      ahead: null,
    };
    expect(usageLines(read, { ...o, held, whose: 'the owner' }).at(-1)).toBe(
      'Work that starts by itself: held until 15:00: 12% of the 5-hour window is left, kept for the owner',
    );
  });

  test('two accounts: each, and both together', async () => {
    keep([
      ['ada@example.com', 90, 60],
      ['bob@example.com', 60, 60],
    ]);
    const read = await readLimitsNow(db, NOW);
    const lines = usageLines(read, {
      now: NOW,
      held: null,
      keepFrom: 0,
      prefs: { timeFormat: '24h' },
    });
    expect(lines.filter((l) => !l.startsWith('  '))).toEqual([
      'ad… (active), read 0 min ago',
      'bo…, read 0 min ago',
      'Across 2 accounts, the 5-hour windows are all spent at 14:40 at this rate, 20 min before the first resets',
      'Across 2 accounts, the weekly limits last to the first reset at this rate',
      'Work that starts by itself runs, whatever is used (planKeepFrom is 0)',
    ]);
  });
});

describe('what a session is told', () => {
  test('use runs ahead: one line, once per session and period', async () => {
    keep([['ada@example.com', 75, 62]]);
    const s = session();
    const said = await limitsPromptNote(db, s, NOW);
    expect(said).toContain(
      'the 5-hour window: 75% used, at this rate spent at 14:00, 1 h before it resets',
    );
    expect(said).toContain('the weekly limit: 62% used');
    expect(said).toContain('12 points ahead of an even pace');
    expect(await limitsPromptNote(db, s, NOW + MINUTE)).toBeNull();
    expect(await limitsPromptNote(db, session(), NOW)).toBe(said);
  });

  test('nothing on an even pace, from an old reading, with none, or with the setting off', async () => {
    keep([['ada@example.com', 40, 45]]);
    expect(await limitsPromptNote(db, session(), NOW)).toBeNull();
    keep([['ada@example.com', 75, 62]], NOW - 2 * DAY);
    expect(await limitsPromptNote(db, session(), NOW)).toBeNull();
    db.sqlite.query('DELETE FROM settings WHERE key = ?').run(KEPT_KEY);
    expect(await limitsPromptNote(db, session(), NOW)).toBeNull();
    keep([['ada@example.com', 75, 62]]);
    setSettings(db, { planLimitsTell: false });
    expect(await limitsPromptNote(db, session(), NOW)).toBeNull();
  });

  test('two accounts: what both have left counts, not the one in use', async () => {
    keep([
      ['ada@example.com', 75, 20],
      ['bob@example.com', 0, 20],
    ]);
    expect(await limitsPromptNote(db, session(), NOW)).toBeNull();
  });
});
