// What follows a routine's failed run (src/core/routine-failure.ts): what was the matter, whether it
// passes by itself, how long it is waited out; and which end of a transcript is a failure.
import { describe, expect, test } from 'bun:test';
import {
  afterFailure,
  causeOf,
  type FailedRun,
  type FailureFacts,
  failedTurn,
  failureKind,
} from '../src/core/routine-failure.ts';

const MIN = 60_000;
const NOW = new Date(2026, 11, 16, 9, 0).getTime();
const TOMORROW = NOW + 24 * 60 * MIN;

describe('what was the matter', () => {
  const cases: [
    string,
    FailureFacts,
    ReturnType<typeof causeOf>,
    ReturnType<typeof failureKind>,
  ][] = [
    [
      'a folder that is gone',
      { step: 'start', code: 'folder', words: 'No such folder: /x' },
      'folder',
      'lasts',
    ],
    ['a check of another build', { step: 'check', code: 'unread', words: 'x' }, 'missing', 'lasts'],
    ['the check’s command not found', { step: 'check', words: 'x', exit: 127 }, 'missing', 'lasts'],
    [
      'a command that cannot be run',
      { step: 'command', words: 'x', exit: 126 },
      'missing',
      'lasts',
    ],
    ['a check that failed', { step: 'check', words: 'x', exit: 100 }, null, 'counts'],
    ['a check stopped at its limit', { step: 'check', words: 'x', exit: null }, null, 'counts'],
    [
      'a check without a network',
      {
        step: 'check',
        words: 'x',
        exit: 101,
        printed: 'curl: (6) Could not resolve host: example.com',
      },
      'network',
      'passes',
    ],
    [
      'a command whose server is busy',
      { step: 'command', words: 'exited with 1', exit: 1, printed: 'HTTP 503: try later' },
      'overload',
      'passes',
    ],
    [
      'a network error long before the end',
      {
        step: 'command',
        words: 'x',
        exit: 1,
        printed: `connection refused\n${'line\n'.repeat(9)}`,
      },
      null,
      'counts',
    ],
    [
      'a login in a program’s output',
      { step: 'command', words: 'x', exit: 1, printed: 'not logged in' },
      null,
      'counts',
    ],
    ['the session daemon away', { step: 'start', code: 'daemon', words: 'x' }, 'machine', 'passes'],
    ['held by this computer', { step: 'start', code: 'held', words: 'x' }, 'machine', 'passes'],
    [
      'no login at the start',
      { step: 'start', words: 'could not start: Not logged in · Please run /login' },
      'login',
      'lasts',
    ],
    [
      'no network at the start',
      { step: 'start', words: 'could not start: connect ECONNREFUSED 127.0.0.1:1' },
      'network',
      'passes',
    ],
    [
      'a start that failed for no known reason',
      { step: 'start', words: 'could not start: claude could not start' },
      null,
      'counts',
    ],
    [
      'a refused login',
      { step: 'session', code: 'authentication_failed', words: 'API Error' },
      'login',
      'lasts',
    ],
    [
      'a plan limit',
      { step: 'session', code: 'usage_limit_reached', words: 'API Error' },
      'limit',
      'passes',
    ],
    [
      'an overload',
      { step: 'session', code: 'overloaded', words: 'API Error: 529' },
      'overload',
      'passes',
    ],
    [
      'a model that is gone',
      { step: 'session', code: 'model_not_found', words: 'x' },
      'model',
      'lasts',
    ],
    [
      'an error with a new name',
      { step: 'session', code: 'something_new', words: 'API Error: Connection error.' },
      'network',
      'passes',
    ],
    [
      'a refused request',
      { step: 'session', code: 'invalid_request', words: 'API Error: 400' },
      null,
      'counts',
    ],
    [
      'what the session says of its work',
      { step: 'said', words: 'not logged in; the network failed' },
      null,
      'counts',
    ],
  ];
  for (const [name, facts, cause, kind] of cases)
    test(name, () => {
      expect(causeOf(facts)).toBe(cause);
      expect(failureKind(facts)).toBe(kind);
    });
});

describe('what follows', () => {
  const passes: FailureFacts = { step: 'session', code: 'overloaded', words: 'x' };
  const lasts: FailureFacts = { step: 'start', code: 'folder', words: 'x' };
  const start: FailureFacts = { step: 'start', words: 'claude could not start' };
  const other: FailureFacts = { step: 'command', words: 'exited with 1', exit: 1 };
  const run = (failure: FailureFacts, over: Partial<FailedRun> = {}): FailedRun => ({
    failure,
    trigger: 'schedule',
    attempt: 1,
    passedOver: 0,
    now: NOW,
    before: TOMORROW,
    ...over,
  });
  const cases: [string, FailedRun, ReturnType<typeof afterFailure>][] = [
    [
      'one that passes: once more, 5 minutes on, not told yet',
      run(passes),
      { do: 'retry', at: NOW + 5 * MIN, tell: false },
    ],
    [
      'the second run in a row waits longer',
      run(passes, { passedOver: 1 }),
      { do: 'retry', at: NOW + 15 * MIN, tell: false },
    ],
    ['the third', run(passes, { passedOver: 2 }), { do: 'retry', at: NOW + 30 * MIN, tell: false }],
    [
      'and an hour from the fourth on',
      run(passes, { passedOver: 9 }),
      { do: 'retry', at: NOW + 60 * MIN, tell: false },
    ],
    ['a second try is the last', run(passes, { trigger: 'retry', attempt: 2 }), { do: 'leave' }],
    ['the owner’s Run now is not tried again', run(passes, { trigger: 'now' }), { do: 'leave' }],
    ['its next time comes first', run(passes, { before: NOW + 5 * MIN }), { do: 'leave' }],
    [
      'on demand, nothing comes first',
      run(passes, { before: null }),
      { do: 'retry', at: NOW + 5 * MIN, tell: false },
    ],
    [
      'a limit: a minute after its reset',
      run({ step: 'session', code: 'usage_limit_reached', words: 'x', until: NOW + 90 * MIN }),
      { do: 'retry', at: NOW + 91 * MIN, tell: false },
    ],
    [
      'a limit after which its session goes on by itself',
      run(
        { step: 'session', code: 'usage_limit_reached', words: 'x', until: NOW + 90 * MIN },
        { goesOn: true },
      ),
      { do: 'leave' },
    ],
    [
      'a limit that resets after its next time',
      run({ step: 'session', code: 'usage_limit_reached', words: 'x', until: TOMORROW + MIN }),
      { do: 'leave' },
    ],
    ['one that cannot pass pauses', run(lasts), { do: 'pause' }],
    ['on Run now too', run(lasts, { trigger: 'now' }), { do: 'pause' }],
    [
      'a start nobody can explain: again after 5 minutes',
      run(start),
      { do: 'retry', at: NOW + 5 * MIN, tell: true },
    ],
    [
      'then after 30',
      run(start, { trigger: 'retry', attempt: 2 }),
      { do: 'retry', at: NOW + 30 * MIN, tell: true },
    ],
    ['then it counts', run(start, { trigger: 'retry', attempt: 3 }), { do: 'count' }],
    ['a command that failed counts', run(other), { do: 'count' }],
  ];
  for (const [name, facts, then] of cases)
    test(name, () => expect(afterFailure(facts)).toEqual(then));
});

describe('a turn an error ended', () => {
  const entry = (over: Record<string, unknown> = {}) => ({
    type: 'assistant',
    timestamp: new Date(NOW).toISOString(),
    isApiErrorMessage: true,
    message: { role: 'assistant', content: [{ type: 'text', text: 'API Error: 529 overloaded' }] },
    ...over,
  });

  test('the last turn is the error: its words and its code', () => {
    expect(failedTurn([entry({ error: 'overloaded' })], NOW - MIN)).toEqual({
      step: 'session',
      words: 'API Error: 529 overloaded',
      code: 'overloaded',
      until: null,
    });
  });
  test('the word known here is taken, of the two there are', () => {
    const both = entry({ apiError: 'something_new', error: 'authentication_failed' });
    expect(failedTurn([both], 0)?.code).toBe('authentication_failed');
  });
  test('a plan limit, with its reset in seconds', () => {
    const limited = entry({ quotaLimits: { status: 'rejected', resetsAt: 1_800_000_000 } });
    expect(failedTurn([limited], 0)).toMatchObject({
      code: 'usage_limit_reached',
      until: 1_800_000_000_000,
    });
  });
  test('none: an answer, an error of before the run, a side chain, a turn the sleep cut', () => {
    expect(failedTurn([entry({ isApiErrorMessage: undefined })], 0)).toBeNull();
    expect(failedTurn([entry()], NOW + 1)).toBeNull();
    expect(failedTurn([entry({ isSidechain: true })], 0)).toBeNull();
    expect(failedTurn([entry({ apiError: 'computer_slept' })], 0)).toBeNull();
    const cut = entry({ apiError: 'connection_failed' });
    const slept = { from: NOW - 60 * MIN, to: NOW - MIN, why: 'asleep' as const };
    expect(failedTurn([cut], 0)?.code).toBe('connection_failed');
    expect(failedTurn([cut], 0, [slept])).toBeNull();
    expect(failedTurn([], 0)).toBeNull();
  });
});
