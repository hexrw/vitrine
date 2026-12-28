import { describe, expect, test } from 'bun:test';
import type { ChatCallItem } from '@shared/types';
import { callFact, callTook, startsOpen, tailOf, testCount } from './call-line';

const call = (fields: Partial<ChatCallItem>): ChatCallItem =>
  ({
    kind: 'call',
    tool: 'bash',
    state: 'done',
    target: null,
    output: null,
    outputLines: 0,
    diff: null,
    body: null,
    at: 1000,
    endAt: 2100,
    ...fields,
  }) as ChatCallItem;

describe('what stands open under a call', () => {
  test('an edit’s diff, a failed command’s output, a plan and questions', () => {
    expect(startsOpen(call({ tool: 'edit', diff: '@@ -1 +1 @@\n-a\n+b' }))).toBe(true);
    expect(startsOpen(call({ tool: 'edit' }))).toBe(false);
    expect(startsOpen(call({ state: 'failed', output: 'no such file' }))).toBe(true);
    expect(startsOpen(call({ state: 'failed', output: ' \n' }))).toBe(false);
    expect(startsOpen(call({ output: 'fine' }))).toBe(false);
    expect(startsOpen(call({ tool: 'plan' }))).toBe(true);
    expect(startsOpen(call({ tool: 'question' }))).toBe(true);
    expect(startsOpen(call({ tool: 'write', body: 'text' }))).toBe(false);
  });

  test('a subagent’s own steps stay lines', () => {
    expect(startsOpen(call({ tool: 'edit', diff: '@@ -1 +1 @@\n-a\n+b' }), true)).toBe(false);
    expect(startsOpen(call({ state: 'failed', output: 'no' }), true)).toBe(false);
    expect(startsOpen(call({ tool: 'plan' }), true)).toBe(true);
  });
});

describe('the facts at a call’s end', () => {
  test('a test run’s count: what failed, else what passed', () => {
    const run = (target: string, output: string) => testCount(call({ target, output }));
    expect(run('bun test a.test.ts', ' 6 pass\n 0 fail\n 12 expect() calls\n')).toBe('6 pass');
    expect(run('bun test', ' 5 pass\n 1 fail\n')).toBe('1 fail');
    expect(run('npx jest', 'Test Suites: 1 passed\nTests:  1 failed, 5 passed, 6 total')).toBe(
      '1 fail',
    );
    expect(run('npx vitest run', ' Test Files  1 passed (1)\n      Tests  6 passed (6)')).toBe(
      '6 pass',
    );
    expect(run('pytest -q', '14 passed in 0.12s')).toBe('14 pass');
    // Not a test run, or none of its last lines counts.
    expect(run('cat notes.txt', '6 pass')).toBeNull();
    expect(run('bun test', `6 pass\n${'more\n'.repeat(20)}`)).toBeNull();
  });

  test('lines read and written', () => {
    expect(callFact(call({ tool: 'read', output: '1\ta', outputLines: 58 }))).toBe('58 lines');
    expect(callFact(call({ tool: 'read', output: '1\ta', outputLines: 1 }))).toBe('1 line');
    expect(callFact(call({ tool: 'write', body: 'a\nb\n' }))).toBe('2 lines');
    expect(callFact(call({ tool: 'write', body: 'a', state: 'failed' }))).toBeNull();
    expect(callFact(call({ tool: 'search', output: 'a' }))).toBeNull();
  });

  test('how long: a tenth of a second, nothing under it', () => {
    const took = (ms: number) => callTook(call({ at: 0, endAt: ms }), 0);
    expect(took(40)).toBeNull();
    expect(took(100)).toBe('0.1 s');
    expect(took(1140)).toBe('1.1 s');
    expect(took(12_400)).toBe('12 s');
    expect(callTook(call({ state: 'running', at: 1000, endAt: null }), 4000)).toBe('3 s');
    expect(callTook(call({ at: null }), 4000)).toBeNull();
  });

  test('a failed command’s last eight lines', () => {
    const of = (n: number) => Array.from({ length: n }, (_, i) => `l${i + 1}`).join('\n');
    expect(tailOf(of(20))).toEqual({ text: of(20).split('\n').slice(12).join('\n'), before: 12 });
    expect(tailOf(of(9)).before).toBe(0);
    expect(tailOf(`${of(3)}\n`)).toEqual({ text: `${of(3)}\n`, before: 0 });
  });
});
