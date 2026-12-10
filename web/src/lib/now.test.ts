import { describe, expect, test } from 'bun:test';
import type { SessionNow } from '@shared/types';
import { DOING } from './glossary';
import { BROWSER_QUIET_MS, doingOf, JUST_FINISHED_MS, nowWords, usingBrowser } from './now';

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
