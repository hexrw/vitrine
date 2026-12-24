import { describe, expect, test } from 'bun:test';
import type { CacheStatus, SessionAsk } from '@shared/types';
import { askCost, askSeconds, askSpent, askTrouble, askWorking, splitAsks } from './ask';

const NOW = Date.UTC(2026, 11, 1, 12, 0);

const cache = (over: Partial<CacheStatus> = {}): CacheStatus => ({
  refreshedAt: NOW - 60_000,
  expiresAt: NOW + 3_540_000,
  lifetimeMs: 3_600_000,
  lifetimeFrom: 'written',
  tokens: 300_000,
  ...over,
});
const context = { tokens: 300_000, window: 1_000_000, at: NOW };

const ask = (id: string, over: Partial<SessionAsk> = {}): SessionAsk => ({
  id,
  sessionId: 's-1',
  question: 'What is left?',
  state: 'answered',
  answer: 'The discount line.',
  error: null,
  model: 'claude-opus-5-5',
  costUsd: 0.021,
  tokens: { input: 10, output: 100, cacheRead: 100_000, cacheWrite: 0 },
  cacheRead: true,
  createdAt: NOW,
  endedAt: NOW + 4000,
  ...over,
});

describe('before a question is sent', () => {
  test('says what it reads again once the cache is gone, never while it lives', () => {
    expect(askCost({ cache: cache(), context }, NOW)).toBeNull();
    const gone = cache({ expiresAt: NOW - 1 });
    expect(askCost({ cache: gone, context }, NOW)).toContain('Cache expired');
    expect(askCost({ cache: gone, context }, NOW)).toContain('will be read again');
    // The owner turned the costly-send question off; a session Vitrine does not run says nothing.
    expect(askCost({ cache: gone, context }, NOW, { on: false, overTokens: 1 })).toBeNull();
    expect(askCost(null, NOW)).toBeNull();
  });

  test('says that a working session’s answer knows its transcript so far', () => {
    expect(askWorking({ status: 'busy' })).toContain('so far');
    expect(askWorking({ status: 'waiting' })).toContain('so far');
    expect(askWorking({ status: 'idle' })).toBeNull();
    expect(askWorking(null)).toBeNull();
  });
});

describe('the asks of a session', () => {
  test('open: the one that runs, else the one asked here; the others are earlier', () => {
    const [a, b, c] = [ask('a', { state: 'running', answer: null }), ask('b'), ask('c')];
    expect(splitAsks([a, b, c], 'b')).toEqual({ current: a, earlier: [b, c] });
    expect(splitAsks([b, c], 'c')).toEqual({ current: c, earlier: [b] });
    expect(splitAsks([b, c], null)).toEqual({ current: null, earlier: [b, c] });
    expect(splitAsks([], 'gone')).toEqual({ current: null, earlier: [] });
  });

  test('what it cost and whether the cache was read; why it has no answer', () => {
    expect(askSpent(ask('a'))).toBe('$0.02 at list price · read from its prompt cache');
    expect(askSpent(ask('a', { costUsd: 0.7, cacheRead: false }))).toBe(
      '$0.70 at list price · read the whole conversation again',
    );
    expect(askSpent(ask('a', { costUsd: null, cacheRead: null }))).toBeNull();
    expect(askTrouble(ask('a'))).toBeNull();
    expect(askTrouble(ask('a', { state: 'running' }))).toBeNull();
    expect(askTrouble(ask('a', { state: 'stopped' }))).toContain('Stopped');
    expect(askTrouble(ask('a', { state: 'failed', error: 'Please run /login' }))).toBe(
      'Please run /login',
    );
    expect(askTrouble(ask('a', { state: 'failed' }))).toBe('No answer');
  });

  test('the time it has run', () => {
    expect(askSeconds(NOW, NOW + 12_400)).toBe('12 s');
    expect(askSeconds(NOW, NOW + 65_000)).toBe('1 min 5 s');
    expect(askSeconds(NOW + 5000, NOW)).toBe('0 s');
  });
});
