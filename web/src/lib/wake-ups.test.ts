import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import type { WakeUpView } from '@shared/types';
import { setTimePrefs } from './format';
import {
  costSentence,
  costShort,
  dueWakeUp,
  inWords,
  lastLook,
  nextWakeUp,
  stateWords,
  stillWaits,
  waitsLine,
  waitWords,
  wakeUpActs,
  wakeUpMark,
  wakeUpPrompt,
  whenWords,
  wokenWords,
} from './wake-ups';

const NOW = new Date(2026, 11, 16, 12, 2).getTime();
const HOUR = 3_600_000;

const wake = (over: Partial<WakeUpView> = {}): WakeUpView => ({
  id: 'w-3f2a9c1d',
  at: NOW + 2 * HOUR,
  note: 'Check the deploy',
  as: 'same',
  by: 'rule',
  state: 'active',
  why: null,
  chain: 1,
  setAt: NOW,
  setBy: 'session',
  sleeps: true,
  forecast: { tokens: 420_000, warm: false, usd: 1.68 },
  ...over,
});

describe('a session’s wake-up as the pages say it', () => {
  test('the next one, soonest first; none without any', () => {
    const later = wake({ id: 'w-2', at: NOW + 5 * HOUR });
    expect(nextWakeUp({ wakeUps: [later, wake()] })?.id).toBe('w-3f2a9c1d');
    expect(nextWakeUp({})).toBeNull();
    expect(wakeUpMark({ wakeUps: [] }, NOW)).toBeNull();
  });

  test('what the wake re-reads, short: cold with its cost, warm, compacted first, fresh', () => {
    expect(costShort(wake())).toBe('re-reads 420k ($1.68)');
    expect(costShort(wake({ forecast: { tokens: 420_000, warm: false, usd: null } }))).toBe(
      're-reads 420k',
    );
    expect(costShort(wake({ forecast: { tokens: 0, warm: true, usd: 0.08 } }))).toBe(
      'cache still alive then',
    );
    expect(
      costShort(wake({ as: 'compacted', forecast: { tokens: null, warm: false, usd: null } })),
    ).toBe('compacts first');
    expect(costShort(wake({ as: 'fresh' }))).toBe('starts fresh');
    expect(costShort(wake({ forecast: null }))).toBeNull();
    expect(costSentence(wake({ forecast: { tokens: 33_000, warm: false, usd: 0.007 } }))).toBe(
      'The cache will be gone by then: it re-reads 33k tokens, less than $0.01 at list price.',
    );
  });

  test('in a branch: what the branch re-reads, that the session is not woken, its own failure', () => {
    const w = wake({ as: 'branch' });
    expect(costShort(w)).toBe('re-reads 420k ($1.68)');
    expect(costSentence(w)).toBe(
      'A branch gets the note; the session itself is not woken. The cache will be gone by then: it re-reads 420k tokens, about $1.68 at list price.',
    );
    expect(costSentence(wake({ as: 'branch', forecast: null }))).toBe(
      'A branch gets the note; the session itself is not woken.',
    );
    expect(wakeUpMark({ wakeUps: [w] }, NOW)?.label).toContain(
      ', as a branch, with its own note: “Check the deploy”.',
    );
    expect(stateWords(wake({ as: 'branch', state: 'held', why: 'failed' }), NOW)).toBe(
      'Wake-up held: the branch could not be made',
    );
    expect(wokenWords(w)).toBe('A branch started with its note');
    expect(wokenWords(wake())).toBe('Woken with its note');
  });

  test('its state: due and waiting, riding on the next prompt, held with why', () => {
    expect(stateWords(wake(), NOW)).toBeNull();
    expect(stateWords(wake(), NOW, false)).toBe('Paused: scheduling is off');
    expect(stateWords(wake({ at: NOW - 1000, why: 'draft' }), NOW)).toBe(
      'Wake-up due, waiting: your unsent text in its box',
    );
    expect(stateWords(wake({ state: 'queued', why: 'waits-on-you', at: NOW - 1000 }), NOW)).toBe(
      'Wake-up due, waiting for you',
    );
    expect(stateWords(wake({ state: 'held', why: 'day-spend' }), NOW)).toBe(
      'Wake-up held: today’s spend for scheduled work is reached',
    );
  });

  test('the mark: the time short, the full words for its tooltip and name, the cost for the bar', () => {
    const mark = wakeUpMark({ wakeUps: [wake(), wake({ id: 'w-2', at: NOW + 30 * HOUR })] }, NOW);
    expect(mark?.short).toMatch(/^2:02|^14:02/);
    expect(mark?.cost).toBe('re-reads 420k ($1.68)');
    expect(mark?.attention).toBe(false);
    expect(mark?.label).toContain('(in 2 h), as it is, with its own note: “Check the deploy”.');
    expect(mark?.label).toContain(
      'The cache will be gone by then: it re-reads 420k tokens, about $1.68 at list price.',
    );
    expect(mark?.label).toEndWith('1 more wake-up');
    const held = wakeUpMark(
      { wakeUps: [wake({ at: NOW - HOUR, state: 'held', why: 'off' })] },
      NOW,
    );
    expect(held?.short).toBe('Wake-up due');
    expect(held?.attention).toBe(true);
    expect(held?.label).toStartWith('Wake-up held: scheduling is off');
  });

  test('in words', () => {
    expect(inWords(NOW + 45 * 60_000, NOW)).toBe('in 45 min');
    expect(inWords(NOW + 3 * HOUR, NOW)).toBe('in 3 h');
    expect(inWords(NOW + 72 * HOUR, NOW)).toBe('in 3 d');
    expect(inWords(NOW - 1, NOW)).toBe('now');
  });
});

describe('a wake-up’s prompt in the chat', () => {
  test('its note without the marker, with when it was asked and due; any other prompt is not one', () => {
    expect(
      wakeUpPrompt(
        '[Vitrine wake-up w-3f2a9c1d · asked by this session at 12:02 · due 14:00] Check the deploy',
      ),
    ).toEqual({ asked: '12:02', due: '14:00', note: 'Check the deploy', limit: false });
    expect(
      wakeUpPrompt(
        '[Vitrine wake-up w-3f2a9c1d · asked by the session this one continues at 09:10 · due 11:00] Go',
      ),
    ).toEqual({ asked: '09:10', due: '11:00', note: 'Go', limit: false });
    expect(
      wakeUpPrompt('Check the deploy [Vitrine wake-up w-3f2a9c1d · x at 1:00 · due 2:00]'),
    ).toBeNull();
  });
});

describe('one Vitrine made after a plan limit', () => {
  beforeAll(() => setTimePrefs({ timeFormat: '24h' }));
  afterAll(() => setTimePrefs({}));

  const limit = { stoppedAt: NOW - 60_000, window: 'five_hour' };
  const w = wake({ at: NOW + 2 * HOUR, chain: 0, setBy: 'vitrine', limit });

  test('its row says so all the while, and when it is due', () => {
    expect(dueWakeUp({ wakeUps: [w] }, NOW)).toBe('Plan limit; carries on at 14:02');
    expect(dueWakeUp({ wakeUps: [wake()] }, NOW)).toBeNull();
    const again = wake({ limit, state: 'held', why: 'limit-again' });
    expect(dueWakeUp({ wakeUps: [{ ...again, at: NOW }] }, NOW)).toBe(
      'Stopped by the plan limit. Wake-up held: the plan limit stopped it again right after it carried on',
    );
    expect(wakeUpMark({ wakeUps: [w] }, NOW)?.label).toContain('A plan limit stopped it at 12:01.');
    expect(wakeUpActs(w, NOW).cancel).toBe('Do not carry on after the limit');
  });

  test('its prompt in the chat is Vitrine’s', () => {
    expect(
      wakeUpPrompt(
        '[Vitrine wake-up w-3f2a9c1d · made by Vitrine, a plan limit stopped this session at 12:02 · due 15:01] Go on',
      ),
    ).toEqual({ asked: '12:02', due: '15:01', note: 'Go on', limit: true });
  });

  test('one that waits for the plan’s limits says until when; one that starts a session its own acts', () => {
    const held = wake({ at: NOW - 1000, why: 'plan-share', heldUntil: NOW + 3 * HOUR });
    expect(stateWords(held, NOW)).toBe('Waits for your plan’s limits until 15:02');
    expect(stateWords({ ...held, heldUntil: null }, NOW)).toBe('Waits for your plan’s limits');
    expect(wakeUpActs(wake({ as: 'start' }), NOW)).toMatchObject({ now: 'Start it now' });
    expect(wakeUpActs(wake(), NOW).now).toBe('Wake now with its note');
  });
});

describe('one that waits for something to happen', () => {
  const waits: NonNullable<WakeUpView['waits']> = {
    for: 'the checks of pull request 12',
    kind: 'pull',
    until: NOW + 6 * HOUR,
    looks: 4,
    lookedAt: NOW - 2 * 60_000,
    said: '3 of 8 checks still run',
    trouble: false,
    result: null,
  };
  const waiting = wake({ at: NOW + 6 * HOUR, waits });

  test('its row says what for and until when; its mark until when', () => {
    expect(waitsLine({ wakeUps: [waiting] }, NOW)).toMatch(
      /^Waits for the checks of pull request 12, until (18:02|6:02 PM)$/,
    );
    const mark = wakeUpMark({ wakeUps: [waiting] }, NOW, 'en-GB');
    expect(mark?.short).toBe('until 18:02');
    expect(mark?.attention).toBe(false);
    expect(mark?.label).toStartWith(
      'Waits for the checks of pull request 12, until 18:02 at the latest, then wakes as it is, with its own note: “Check the deploy”.',
    );
  });

  test('the last look, and one that failed, with when', () => {
    expect(lastLook(waiting, NOW)).toMatch(/^Last look 2\D.*: 3 of 8 checks still run$/);
    const failed = { ...waits, trouble: true, said: 'gh: no network' };
    expect(lastLook(wake({ waits: failed }), NOW)).toMatch(
      /^The last look, .+, failed: gh: no net/,
    );
    expect(lastLook(wake(), NOW)).toBeNull();
  });

  test('a row says when its session wakes, once nothing waits for something to happen', () => {
    const timed = wake();
    expect(waitsLine({ wakeUps: [timed] }, NOW)).toBe(`Wakes ${whenWords(timed.at, NOW)}`);
    const waiting = wake({ id: 'w-2', waits });
    expect(waitsLine({ wakeUps: [timed, waiting] }, NOW)).toMatch(/^Waits for /);
    // The session it asked to have started is another one, and a due one says so elsewhere.
    expect(waitsLine({ wakeUps: [wake({ as: 'start' })] }, NOW)).toBeNull();
    expect(waitsLine({ wakeUps: [wake({ at: NOW })] }, NOW)).toBeNull();
  });

  test('once it has happened, or its last moment came, it is due like any other', () => {
    const happened = wake({ at: NOW, waits: { ...waits, result: 'happened' } });
    expect(stillWaits(happened, NOW)).toBe(false);
    expect(waitWords(happened, NOW)).toBeNull();
    expect(wakeUpMark({ wakeUps: [happened] }, NOW)?.short).toBe('Wake-up due');
  });
});
