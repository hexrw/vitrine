// What "Needs you" counts (src/shared/needs-you.ts), for the pages and the desktop app's menu bar.
import { describe, expect, test } from 'bun:test';
import { asksOnScreen, needsYou } from '../src/shared/needs-you.ts';
import type { HostedSession, SessionCard } from '../src/shared/types.ts';

const card = (id: string, over: object = {}) => ({ id, ...over }) as unknown as SessionCard;
const hosted = (id: string, over: object = {}) =>
  ({
    id,
    claudeSessionId: null,
    state: 'running',
    status: null,
    dialog: null,
    archivedAt: null,
    ...over,
  }) as unknown as HostedSession;

describe('what needs you, counted once for every place', () => {
  test('what asks now, the open questions and action items, the sessions to check', () => {
    const cards = [
      card('asks', { status: 'waiting', openQuestions: 1, openActions: 2 }),
      card('works', { status: 'busy', openQuestions: 0 }),
      card('done', { checks: { waiting: true, at: 1 } }),
      card('checked', { checks: { waiting: false, at: 2 } }),
      card('plain'),
    ];
    expect(needsYou(cards, [])).toEqual({ asking: 1, items: 3, checks: 1, count: 5 });
  });

  test('an archived session neither asks nor waits for a check', () => {
    const cards = [
      card('a', { archived: true, status: 'waiting', checks: { waiting: true, at: 1 } }),
    ];
    expect(needsYou(cards, [hosted('h', { archivedAt: 5, dialog: 'trust' })]).count).toBe(0);
  });

  test('a session that asks on its own screen counts, once its dialog is known only once', () => {
    const screens = [
      hosted('trust', { dialog: 'trust', claudeSessionId: 's1' }),
      hosted('shell', { dialog: 'shell' }),
      hosted('starts'),
      hosted('asks', { status: 'waiting', claudeSessionId: 's2' }),
      hosted('asleep', { state: 'exited', dialog: 'trust' }),
    ];
    expect(asksOnScreen(screens, new Set()).map((s) => s.id)).toEqual(['trust', 'shell']);
    expect(asksOnScreen(screens, new Set(['s1'])).map((s) => s.id)).toEqual(['shell']);
    expect(needsYou([card('s1', { status: 'waiting' })], screens).asking).toBe(2);
  });

  test('with what To do lists beside the sessions: those added, the items put off taken away', () => {
    const cards = [card('a', { status: 'waiting', openQuestions: 2, openActions: 1 })];
    const none = { reminders: 0, automation: 0, improvements: 0, later: 0 };
    const rows: [Partial<typeof none & { blockers: number }>, number][] = [
      [{}, 4],
      [{ reminders: 2 }, 6],
      [{ automation: 3 }, 7],
      [{ improvements: 1 }, 5],
      [{ later: 2 }, 2],
      [{ later: 3, reminders: 1 }, 2],
      [{ later: 9 }, 1],
      [{ reminders: 1, automation: 1, improvements: 1, later: 1 }, 6],
      [{ blockers: 2 }, 6],
    ];
    for (const [more, count] of rows) {
      expect(needsYou(cards, [], { ...none, ...more }).count).toBe(count);
    }
    expect(needsYou(cards, [], { ...none, later: 1, automation: 1 })).toEqual({
      asking: 1,
      items: 2,
      checks: 0,
      reminders: 0,
      automation: 1,
      improvements: 0,
      count: 4,
    });
    // An older server sends none of it.
    expect(needsYou(cards, [], null).count).toBe(4);
  });

  test('nothing waits', () => {
    expect(needsYou([], [])).toEqual({ asking: 0, items: 0, checks: 0, count: 0 });
  });
});
