import { expect, test } from 'bun:test';
import { INBOX_PAGES } from '@shared/inbox-kinds';
import type { DaemonRestartResponse } from '@shared/types';
import { daemonLine, WAIT_CHOICES, WAIT_DEFAULT, waitMs } from './daemon-restart';
import { SESSION_DAEMON as W } from './glossary-daemon';

const NOW = new Date(2027, 0, 1, 14, 10).getTime();
const HOUR = 3_600_000;
const at = (r: Partial<DaemonRestartResponse>): DaemonRestartResponse => ({
  daemon: { startedAt: NOW - HOUR, older: false, lacks: [] },
  request: null,
  state: null,
  waits: [],
  last: null,
  ...r,
});
const line = (r: Partial<DaemonRestartResponse>) => daemonLine(at(r), false, NOW, 'en-GB');

test('before it is read, and when it cannot be', () => {
  expect(daemonLine(undefined, false, NOW)).toBe(W.reading);
  expect(daemonLine(undefined, true, NOW)).toBe(W.failed);
});

test('which version runs, and how the last restart went', () => {
  expect(line({})).toBe(W.current);
  expect(line({ daemon: { startedAt: 1, older: true, lacks: ['sdk'] } })).toBe(W.older);
  expect(line({ daemon: null })).toBe(W.none);
  expect(line({ last: { at: NOW, how: 'cancelled' } })).toBe(
    `${W.current} The last one asked for was called off at 14:10.`,
  );
});

test('what a restart waits for, who asked and until when', () => {
  const request = {
    id: 'r1',
    by: 'owner' as const,
    sessionId: null,
    title: null,
    askedAt: NOW,
    until: NOW + 4 * HOUR,
  };
  expect(
    line({ request, state: 'waits', waits: [{ why: 'working', count: 1, names: ['Shop'] }] }),
  ).toBe(
    'Waits to restart the session daemon: 1 session is working (Shop); asked at 14:10; latest at 18:10.',
  );
  expect(line({ request, state: 'quiet' })).toContain('once that has lasted a minute');
  expect(line({ request, state: 'restarting' })).toBe(W.restarting);
});

test('the waits the page offers are among those the server takes, a day by default', () => {
  expect(WAIT_CHOICES.map((c) => waitMs(c.value) / HOUR)).toEqual([12, 24, 72, 168]);
  expect(waitMs(WAIT_DEFAULT)).toBe(24 * HOUR);
});

test('an Inbox notice leads to the row by its name', () => {
  const { label, path } = INBOX_PAGES['daemon-restart'];
  expect(label).toBe(W.title);
  expect(new URLSearchParams(path.split('?')[1]).get('q')).toBe(W.title);
});
