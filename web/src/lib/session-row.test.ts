import { describe, expect, test } from 'bun:test';
import type { HostedSession } from '@shared/types';
import { cutOrder, LINE_FACTS, LINE_KEPT, rowLine, rowShade } from './session-row';

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;

const hosted = (over: Partial<HostedSession> = {}): HostedSession => ({
  id: 'a',
  title: 'Fix the cart total',
  cwd: '/Users/me/Work/shop-coupon',
  claudeSessionId: 'c-a',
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
  startedAt: null,
  exitedAt: null,
  lastAttachedAt: null,
  promptedAt: null,
  exitReason: null,
  status: null,
  waitingFor: null,
  viewers: 0,
  dialog: null,
  project: { id: 'p', name: 'shop', forge: null, forgeHost: null, repoPath: null },
  claudeTitle: null,
  tickets: [],
  pullRequest: null,
  activeAt: 1,
  statusAt: null,
  ...over,
});

describe('rowShade', () => {
  test('what runs here is shaded by its state; what does not, never', () => {
    const shades = [
      hosted({ state: 'running', status: 'waiting' }),
      hosted({ state: 'running', status: 'busy' }),
      hosted({ state: 'running', status: null }),
      hosted({ state: 'running', status: 'idle' }),
      hosted({ state: 'sleeping' }),
      hosted({ state: 'exited', exitReason: 'stopped', exitedAt: NOW }),
      hosted({ state: 'sleeping', archivedAt: NOW, archivedWhy: 'owner' }),
      hosted({ state: 'sleeping', liveElsewhere: true }),
    ].map(rowShade);
    expect(shades).toEqual(['needs', 'working', 'working', 'idle', null, null, null, null]);
  });
});

describe('rowLine: the state in words first, so no state rests on the shade alone', () => {
  const line = (over: Partial<HostedSession>, doing: { words: string | null } | null = null) =>
    rowLine(hosted(over), doing ? { ...doing, browser: false } : null, true, NOW).text;

  test('running: what it does now, else Working; Idle; then the folder', () => {
    expect(line({ state: 'running', status: 'busy' }, { words: 'Running tests' })).toBe(
      'Running tests · shop-coupon',
    );
    expect(line({ state: 'running', status: 'busy' }, { words: null })).toBe(
      'Working · shop-coupon',
    );
    expect(line({ state: 'running', status: null })).toBe('Starting · shop-coupon');
    expect(line({ state: 'running', status: 'idle' })).toBe('Idle · shop-coupon');
  });

  test('needs you: what it waits on, in its tone', () => {
    const r = rowLine(
      hosted({ state: 'running', status: 'waiting', waitingFor: 'permission prompt' }),
      null,
      true,
      NOW,
    );
    expect(r).toEqual({ text: 'Needs you · permission prompt', tone: 'needs' });
  });

  test('asleep: why and since when, or Sleeping; archived says so', () => {
    expect(line({ state: 'sleeping', sleptWhy: 'idle', sleptAt: NOW - 7 * HOUR })).toBe(
      'Slept after 6 h idle · 7h ago · shop-coupon',
    );
    expect(line({ state: 'sleeping' })).toBe('Sleeping · shop-coupon');
    expect(line({ state: 'sleeping', archivedAt: NOW - HOUR, archivedWhy: 'owner' })).toMatch(
      /^Archived/,
    );
  });
});

describe('line 2 facts', () => {
  test('in the order they show; cut from the end; the cache, context and time never', () => {
    expect([...LINE_FACTS]).toEqual([
      'answers',
      'slot',
      'marks',
      'heavy',
      'auto',
      'awake',
      'inbox',
    ]);
    expect(cutOrder()).toEqual(['inbox', 'awake', 'auto', 'heavy', 'marks', 'slot', 'answers']);
    expect([...LINE_KEPT]).toEqual(['cache', 'context', 'time']);
  });
});
