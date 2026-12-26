import { describe, expect, test } from 'bun:test';
import type { HostedSession, SessionLeftovers } from '@shared/types';
import {
  archivedChat,
  archivedWords,
  chooseRows,
  chosenShown,
  DEFAULT_LIMITS,
  isArchived,
  keepAwakeMark,
  leftoverLines,
  restartWords,
  STEP_DWELL_MS,
  sleepWhy,
  wakeDelay,
  wakeWords,
} from './lifecycle';

const hosted = (over: Partial<HostedSession> = {}): HostedSession => ({
  id: 'h1',
  title: null,
  cwd: '/Users/me/Work/shop',
  claudeSessionId: null,
  backing: 'terminal',
  state: 'sleeping',
  position: 0,
  origin: 'new',
  originRef: null,
  pid: null,
  exitCode: null,
  cols: 80,
  rows: 24,
  createdAt: 1,
  updatedAt: 1,
  startedAt: 1,
  exitedAt: 50,
  lastAttachedAt: null,
  promptedAt: null,
  exitReason: null,
  status: null,
  waitingFor: null,
  viewers: 0,
  ...over,
});

describe('why it sleeps or was archived', () => {
  test('a rule, archiving, the owner, a restart; nothing to say of one that never ran here', () => {
    const limits = { sleepAfterHours: 4, archiveAfterDays: 10 };
    expect(sleepWhy(hosted({ sleptWhy: 'idle', sleptAt: 7 }), limits)).toEqual({
      words: 'Slept after 4 h idle',
      at: 7,
    });
    expect(sleepWhy(hosted({ sleptWhy: 'archived', sleptAt: 8 }))?.words).toBe(
      'Put to sleep when archived',
    );
    expect(sleepWhy(hosted({ sleptWhy: 'asked', sleptAt: 9 }))).toEqual({
      words: 'Put itself to sleep',
      at: 9,
    });
    expect(sleepWhy(hosted({ state: 'exited', exitReason: 'stopped' }))).toEqual({
      words: 'Sleeping, stopped by you',
      at: 50,
    });
    expect(sleepWhy(hosted())).toEqual({ words: 'Slept when Vitrine restarted', at: 50 });
    expect(sleepWhy(hosted({ startedAt: null }))).toBeNull();
    expect(sleepWhy(hosted({ state: 'running' }))).toBeNull();
    expect(archivedWords(hosted({ archivedAt: 5, archivedWhy: 'untouched' }), limits)).toBe(
      'Archived after 10 days untouched',
    );
    expect(archivedWords(hosted({ archivedAt: 5, archivedWhy: null }))).toBe('Archived by you');
    expect(archivedWords(hosted())).toBeNull();
    expect(isArchived(hosted({ archivedAt: 0 }))).toBe(true);
  });

  test('a wake in its turn, and what a restart did to a running one', () => {
    expect(wakeWords(hosted({ wakeAhead: 3 }))).toBe('Waking, 3 ahead');
    expect(wakeWords(hosted({ wakeAhead: 0 }))).toBe('Waking');
    expect(wakeWords(hosted({ state: 'running', wakeAhead: 0 }))).toBeNull();
    expect(wakeWords(hosted())).toBeNull();
    expect(restartWords(hosted({ state: 'running', restartResumedAt: 9 }))).toEqual({
      words: 'Resumed after a restart',
      interrupted: false,
    });
    expect(restartWords(hosted({ state: 'running', restartResumedAt: 9, cutBusy: true }))).toEqual({
      words: 'Interrupted while working',
      interrupted: true,
    });
    expect(restartWords(hosted({ restartResumedAt: 9 }))).toBeNull();
  });
});

describe('wake on open', () => {
  test('a click, Enter, a link or the page loaded wakes it at once; a step after the choice rests', () => {
    for (const how of ['click', 'enter', 'link', 'load'] as const) {
      expect(wakeDelay(hosted(), how, true)).toBe(0);
    }
    expect(wakeDelay(hosted(), 'step', true)).toBe(STEP_DWELL_MS);
    // One the owner stopped on purpose wakes too: opening it is asking for it.
    expect(wakeDelay(hosted({ state: 'exited', exitReason: 'stopped' }), 'click', true)).toBe(0);
  });

  test('never in a tab nobody sees, nor for one running, running elsewhere or already waking', () => {
    expect(wakeDelay(hosted(), 'load', false)).toBeNull();
    expect(wakeDelay(hosted({ state: 'running' }), 'click', true)).toBeNull();
    expect(wakeDelay(hosted({ liveElsewhere: true }), 'click', true)).toBeNull();
    expect(wakeDelay(hosted({ wakeAhead: 1 }), 'click', true)).toBeNull();
    expect(wakeDelay(hosted({ wakeAhead: null }), 'click', true)).toBe(0);
  });

  test('never for a tab opened on it from outside Vitrine: that is no word of the owner’s', () => {
    expect(wakeDelay(hosted(), 'outside', true)).toBeNull();
    expect(
      wakeDelay(hosted({ state: 'exited', exitReason: 'stopped' }), 'outside', true),
    ).toBeNull();
  });

  test('never for an archived one, however it is opened: showing it is not asking for it', () => {
    for (const how of ['click', 'enter', 'link', 'load', 'step'] as const) {
      expect(wakeDelay(hosted({ archivedAt: 5 }), how, true)).toBeNull();
    }
  });
});

describe('what archiving leaves open', () => {
  const none: SessionLeftovers = {
    id: 'h1',
    title: 'shop',
    working: false,
    pullRequest: null,
    uncommitted: [],
    uncommittedCount: 0,
    openRecords: [],
    cache: null,
  };

  test('nothing open says nothing', () => {
    expect(leftoverLines(none)).toEqual([]);
  });

  test('working, a pull request, uncommitted changes, open records, a live cache', () => {
    const now = 1_000_000;
    const lines = leftoverLines(
      {
        ...none,
        working: true,
        pullRequest: {
          id: 'pr1',
          forge: 'github',
          repoPath: 'me/shop',
          number: 12,
          url: 'https://example.com/me/shop/pull/12',
          title: 'Coupons',
          state: 'open',
          ciState: null,
          reviewState: null,
        },
        uncommitted: [' M a.ts', '?? b.ts'],
        uncommittedCount: 2,
        openRecords: [
          { kind: 'question', text: 'Which coupon?' },
          { kind: 'action', text: 'Post it' },
          { kind: 'action', text: 'Merge it' },
        ],
        cache: {
          refreshedAt: now - 60_000,
          expiresAt: now + 4 * 60_000 + 1,
          lifetimeMs: 300_000,
          lifetimeFrom: 'written',
          tokens: 1000,
        },
        wakeUps: [{ at: now + 3_600_000, note: 'Check the deploy' }],
      },
      now,
    );
    expect(lines).toEqual([
      'It is working now: archiving stops it in the middle of its turn.',
      'Pull request #12 is open, not merged',
      '2 uncommitted changes in its folder',
      '1 open question and 2 open action items',
      'Its prompt cache is alive for 5 more min; a resume after that reads it all again',
      '1 wake-up, cancelled when archived',
    ]);
    // A cache that has expired by now is left out.
    const expired = {
      refreshedAt: 0,
      expiresAt: now - 1,
      lifetimeMs: 300_000,
      lifetimeFrom: 'written' as const,
      tokens: 1,
    };
    expect(leftoverLines({ ...none, cache: expired }, now)).toEqual([]);
  });
});

describe('choosing several rows', () => {
  const ordered = ['a', 'b', 'c', 'd', 'e'];

  test('Cmd or Ctrl toggles one; Shift chooses the run from the anchor, in the list order', () => {
    expect(chooseRows([], 'b', 'toggle', ordered, null)).toEqual(['b']);
    expect(chooseRows(['b', 'c'], 'b', 'toggle', ordered, 'b')).toEqual(['c']);
    expect(chooseRows(['b'], 'd', 'range', ordered, 'b')).toEqual(['b', 'c', 'd']);
    expect(chooseRows(['e'], 'c', 'range', ordered, 'e')).toEqual(['e', 'c', 'd']);
    // No anchor (or one no longer listed): just that row.
    expect(chooseRows([], 'c', 'range', ordered, null)).toEqual(['c']);
    expect(chooseRows(['a'], 'c', 'range', ordered, 'gone')).toEqual(['a', 'c']);
  });

  test('the chosen rows still listed, in the list order', () => {
    expect(chosenShown(['d', 'gone', 'a'], ordered)).toEqual(['a', 'd']);
  });
});

describe('the kept awake mark', () => {
  test('says what it means and how to undo it; none when not kept awake or archived', () => {
    expect(
      keepAwakeMark(
        { keepAwake: true, archivedAt: null },
        { ...DEFAULT_LIMITS, sleepAfterHours: 4 },
      ),
    ).toBe(
      'Kept awake: not put to sleep after 4 h idle, as others are. Keep awake in its menu turns it off.',
    );
    expect(keepAwakeMark({ keepAwake: false, archivedAt: null })).toBeNull();
    expect(keepAwakeMark({ keepAwake: undefined, archivedAt: null })).toBeNull();
    expect(keepAwakeMark({ keepAwake: true, archivedAt: 5 })).toBeNull();
  });
});

describe("an archived session's Chat view", () => {
  test('says why with Bring back, and that sending brings it back', () => {
    expect(archivedChat(hosted({ archivedAt: 5, archivedWhy: 'owner' }))).toEqual({
      why: 'Archived by you',
      action: 'Bring back',
      placeholder: 'Archived: sending brings it back',
    });
  });

  test("the owner's limit names an untouched one", () => {
    const untouched = hosted({ state: 'exited', archivedAt: 5, archivedWhy: 'untouched' });
    expect(archivedChat(untouched, { ...DEFAULT_LIMITS, archiveAfterDays: 14 })?.why).toBe(
      'Archived after 14 days untouched',
    );
  });

  test('running in another terminal: the send is refused there, so the box says nothing new', () => {
    expect(
      archivedChat(hosted({ archivedAt: 5, archivedWhy: 'owner', liveElsewhere: true }))
        ?.placeholder,
    ).toBeNull();
  });

  test('nothing for one not archived, one running, or no session', () => {
    expect(archivedChat(hosted())).toBeNull();
    expect(archivedChat(hosted({ state: 'running', archivedAt: 5 }))).toBeNull();
    expect(archivedChat(null)).toBeNull();
  });
});
