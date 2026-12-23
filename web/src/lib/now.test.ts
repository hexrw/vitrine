import { describe, expect, test } from 'bun:test';
import type { SessionNow } from '@shared/types';
import { DOING } from './glossary';
import {
  BROWSER_QUIET_MS,
  doingOf,
  JUST_FINISHED_MS,
  NOW_MS,
  NOW_QUIET_MS,
  nowPeriod,
  nowStamp,
  nowWords,
  type RunningSession,
  usingBrowser,
} from './now';

const T = 1_000_000;
const now = (over: Partial<SessionNow> = {}, call: Partial<NonNullable<SessionNow['call']>> = {}) =>
  ({
    call: {
      name: 'Bash',
      target: 'ls',
      state: 'running',
      at: T - 2000,
      endAt: null,
      browser: false,
      ...call,
    },
    browserAt: null,
    browserRunning: false,
    ...over,
  }) satisfies SessionNow;

describe('the now line', () => {
  test('a running call says what it does', () => {
    expect(nowWords(now(), T)).toBe(DOING.command);
    expect(nowWords(now({}, { name: 'Edit' }), T)).toBe(DOING.editing);
    expect(nowWords(now({}, { name: 'Agent' }), T)).toBe(DOING.subagent);
    expect(nowWords(now({}, { name: 'WebSearch' }), T)).toBe(DOING.web);
    expect(nowWords(now({}, { name: 'mcp__x__y', browser: true }), T)).toBe(DOING.browser);
    expect(nowWords(now({}, { name: 'mcp__github__get_issue' }), T)).toBe(DOING.tool);
  });

  test('a finished call speaks for a moment, then the line goes quiet', () => {
    const done = now({}, { state: 'done', endAt: T });
    expect(nowWords(done, T + JUST_FINISHED_MS)).toBe(DOING.command);
    expect(nowWords(done, T + JUST_FINISHED_MS + 1)).toBe(null);
    expect(nowWords(now({ call: null }), T)).toBe(null);
    expect(nowWords(undefined, T)).toBe(null);
  });

  test('every tool maps to a word, a browser call to the browser first', () => {
    expect(doingOf('Read', false)).toBe('reading');
    expect(doingOf('Grep', false)).toBe('searching');
    expect(doingOf('Bash', true)).toBe('browser');
    expect(doingOf('TodoWrite', false)).toBe('planning');
    expect(doingOf('Something new', false)).toBe('tool');
  });
});

describe('the browser mark', () => {
  test('shows while a browser call runs, and for the quiet time after the last one', () => {
    expect(
      usingBrowser(now({ browserRunning: true, browserAt: T - 10 * BROWSER_QUIET_MS }), T),
    ).toBe(true);
    const ended = now({ browserAt: T });
    expect(usingBrowser(ended, T + 1000)).toBe(true);
    expect(usingBrowser(ended, T + BROWSER_QUIET_MS)).toBe(true);
    expect(usingBrowser(ended, T + BROWSER_QUIET_MS + 1)).toBe(false);
  });

  test('never without a browser call', () => {
    expect(usingBrowser(now(), T)).toBe(false);
    expect(usingBrowser(undefined, T)).toBe(false);
  });
});

describe('how often what the running sessions do is asked', () => {
  const session = (over: Partial<RunningSession> = {}): RunningSession => ({
    claudeSessionId: 'one',
    status: 'idle',
    context: { at: T },
    ...over,
  });
  const held = (one: SessionNow, at = T) => ({ now: at, sessions: { one } });
  const over = now({}, { state: 'done', endAt: T - JUST_FINISHED_MS - 1 });

  test('often while one works, and before anything is known', () => {
    expect(nowPeriod([session()], undefined)).toBe(NOW_MS);
    expect(nowPeriod([session(), session({ status: 'busy' })], held(over))).toBe(NOW_MS);
  });

  test('seldom while they only stand open or wait on the owner', () => {
    expect(nowPeriod([session()], held(over))).toBe(NOW_QUIET_MS);
    expect(nowPeriod([session({ claudeSessionId: null, status: null })], held(over))).toBe(
      NOW_QUIET_MS,
    );
    // Its open call says "running" for as long as the owner does not answer.
    expect(nowPeriod([session({ status: 'waiting' })], held(now()))).toBe(NOW_QUIET_MS);
  });

  test('often until what is shown has faded, and while a subagent goes on', () => {
    const done = now({}, { state: 'done', endAt: T });
    expect(nowPeriod([session()], held(done, T + JUST_FINISHED_MS))).toBe(NOW_MS);
    expect(nowPeriod([session()], held(done, T + JUST_FINISHED_MS + 1))).toBe(NOW_QUIET_MS);
    const drove = { ...over, browserAt: T };
    expect(nowPeriod([session()], held(drove, T + BROWSER_QUIET_MS))).toBe(NOW_MS);
    expect(nowPeriod([session()], held(drove, T + BROWSER_QUIET_MS + 1))).toBe(NOW_QUIET_MS);
    expect(nowPeriod([session()], held(now({}, { name: 'Agent' })))).toBe(NOW_MS);
  });

  test("another session's doing, not shown here, does not count", () => {
    expect(nowPeriod([session({ claudeSessionId: 'two' })], held(now()))).toBe(NOW_QUIET_MS);
  });

  test("a status, a new session and an idle one's transcript are asked at once; a working one's is not", () => {
    const stamp = nowStamp([session()]);
    expect(nowStamp([session()])).toBe(stamp);
    expect(nowStamp([session({ status: 'busy' })])).not.toBe(stamp);
    expect(nowStamp([session({ context: { at: T + 1 } })])).not.toBe(stamp);
    expect(nowStamp([session(), session({ claudeSessionId: 'two' })])).not.toBe(stamp);
    expect(nowStamp([session({ status: 'busy', context: { at: T + 1 } })])).toBe(
      nowStamp([session({ status: 'busy' })]),
    );
    const two = session({ claudeSessionId: 'two' });
    expect(nowStamp([session(), two])).toBe(nowStamp([two, session()]));
  });
});
