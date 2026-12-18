import { describe, expect, test } from 'bun:test';
import type { RoutineWhenRead } from '@shared/types';
import { ROUTINE_PROBLEMS } from './glossary-routines';
import {
  EMPTY_FORM,
  formProblem,
  type RoutineForm,
  readWhen,
  routineCreate,
  withRead,
} from './routines';
import {
  ASK_AFTER_MS,
  ASK_GAP_MS,
  type AskClock,
  askAt,
  readFor,
  readOf,
  WhenAsker,
  type WhenRead,
  worthAsking,
} from './when-reader';

/** Friday 18 December 2026, 08:00 on this machine's clock. */
const NOW = new Date(2026, 11, 18, 8, 0).getTime();

/** A clock moved by hand: timers fire in order as it passes them. */
class FakeClock implements AskClock {
  t = 0;
  timers: { at: number; fn: () => void; live: boolean }[] = [];
  now = () => this.t;
  later = (fn: () => void, ms: number) => {
    const timer = { at: this.t + ms, fn, live: true };
    this.timers.push(timer);
    return () => {
      timer.live = false;
    };
  };
  advance(ms: number): void {
    const end = this.t + ms;
    for (;;) {
      const due = this.timers.filter((x) => x.live && x.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      due.live = false;
      this.t = due.at;
      due.fn();
    }
    this.t = end;
  }
}

/** Lets answered requests run their `then`s. */
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

function harness(kept: string[] = []) {
  const clock = new FakeClock();
  const asked: string[] = [];
  const out: { resolve: (a: RoutineWhenRead) => void; reject: (e: Error) => void }[] = [];
  const shown: (WhenRead | null)[] = [];
  const asker = new WhenAsker({
    clock,
    ask: (text) => {
      asked.push(text);
      return new Promise((resolve, reject) => out.push({ resolve, reject }));
    },
    settled: (text) => kept.includes(text) || 'when' in readWhen(text, NOW),
    onRead: (read) => shown.push(read),
  });
  return { clock, asked, out, shown, asker, last: () => shown.at(-1) };
}

const PHRASE: RoutineWhenRead = { phrase: 'every weekday 8:30', when: { kind: 'demand' } };

describe('when to ask', () => {
  test('words the form does not read, 3 to 200 characters', () => {
    expect(worthAsking('abc', false)).toBe(true);
    expect(worthAsking('  ab  ', false)).toBe(false);
    expect(worthAsking('every weekday 9', true)).toBe(false);
    expect(worthAsking('x'.repeat(201), false)).toBe(false);
  });

  test('1.5 s after the last keystroke and 5 s after the last answer', () => {
    expect(askAt(1000, null)).toBe(1000 + ASK_AFTER_MS);
    expect(askAt(1000, 0)).toBe(ASK_GAP_MS);
    expect(askAt(10_000, 1000)).toBe(10_000 + ASK_AFTER_MS);
  });

  test('an answer is kept for the words asked and shown only for them', () => {
    expect(readOf('a b c', PHRASE)).toEqual({
      text: 'a b c',
      state: 'understood',
      phrase: 'every weekday 8:30',
    });
    expect(readOf('a b c', { notUnderstood: true })).toEqual({
      text: 'a b c',
      state: 'notUnderstood',
    });
    expect(readOf('a b c', { unavailable: true })).toEqual({ text: 'a b c', state: 'unavailable' });
    const read: WhenRead = { text: 'a b c', state: 'notUnderstood' };
    expect(readFor('a b c', read)).toBe(read);
    expect(readFor('a b', read)).toBeNull();
    expect(readFor('a b c', null)).toBeNull();
  });
});

describe('the asker', () => {
  test('asks once, 1.5 s after the last keystroke, with the newest words', async () => {
    const h = harness();
    h.asker.typed('wee');
    h.asker.typed('weekd');
    h.clock.advance(1000);
    h.asker.typed('workdays at half past eight');
    expect(h.last()).toEqual({ text: 'workdays at half past eight', state: 'waiting' });
    h.clock.advance(ASK_AFTER_MS - 1);
    expect(h.asked).toEqual([]);
    h.clock.advance(1);
    expect(h.asked).toEqual(['workdays at half past eight']);
    h.out[0]?.resolve(PHRASE);
    await flush();
    expect(h.last()).toEqual({
      text: 'workdays at half past eight',
      state: 'understood',
      phrase: 'every weekday 8:30',
    });
  });

  test('never two requests within 5 s: a change meanwhile waits, then the newest words go once', async () => {
    const h = harness();
    h.asker.typed('case one');
    h.clock.advance(ASK_AFTER_MS);
    expect(h.asked).toEqual(['case one']);
    h.clock.advance(100);
    h.asker.typed('case two');
    h.clock.advance(100);
    h.asker.typed('case three');
    h.clock.advance(10_000);
    expect(h.asked).toHaveLength(1);
    const answeredAt = h.clock.now();
    h.out[0]?.resolve(PHRASE);
    await flush();
    // The answer was for words no longer in the box: not shown.
    expect(h.last()).toEqual({ text: 'case three', state: 'waiting' });
    // ('case one' was shown waiting while it was in the box; its answer never was.)
    expect(h.shown.some((r) => r?.text === 'case one' && r.state !== 'waiting')).toBe(false);
    h.clock.advance(answeredAt + ASK_GAP_MS - h.clock.now() - 1);
    expect(h.asked).toHaveLength(1);
    h.clock.advance(1);
    expect(h.asked).toEqual(['case one', 'case three']);
  });

  test('words the form reads, too short or kept as they were are never asked', () => {
    const h = harness(['Every weekday at 09:00']);
    for (const words of [
      'every weekday 9',
      'tomorrow 14:00',
      'weekdays at half past eight',
      'ab',
      'Every weekday at 09:00',
      '',
    ]) {
      h.asker.typed(words);
      expect(h.last()).toBeNull();
    }
    h.clock.advance(60_000);
    expect(h.asked).toEqual([]);
  });

  test('the same words again show the last answer without asking', async () => {
    const h = harness();
    h.asker.typed('case a');
    h.clock.advance(ASK_AFTER_MS);
    h.out[0]?.resolve({ notUnderstood: true });
    await flush();
    expect(h.last()).toEqual({ text: 'case a', state: 'notUnderstood' });
    h.asker.typed('case ab');
    expect(h.last()).toEqual({ text: 'case ab', state: 'waiting' });
    h.asker.typed('case a');
    expect(h.last()).toEqual({ text: 'case a', state: 'notUnderstood' });
    h.clock.advance(60_000);
    expect(h.asked).toEqual(['case a']);
  });

  test('a failed request reads as unavailable', async () => {
    const h = harness();
    h.asker.typed('case a');
    h.clock.advance(ASK_AFTER_MS);
    h.out[0]?.reject(new Error('503'));
    await flush();
    expect(h.last()).toEqual({ text: 'case a', state: 'unavailable' });
  });

  test('stopped: nothing more is asked, an answer still out is not shown; typing starts again', async () => {
    const h = harness();
    h.asker.typed('case a');
    h.asker.stop();
    h.clock.advance(60_000);
    expect(h.asked).toEqual([]);
    h.asker.typed('case b');
    h.clock.advance(ASK_AFTER_MS);
    expect(h.asked).toEqual(['case b']);
    const before = h.shown.length;
    h.asker.stop();
    h.out[0]?.resolve(PHRASE);
    await flush();
    expect(h.shown).toHaveLength(before);
    h.asker.typed('case c');
    h.clock.advance(ASK_GAP_MS);
    expect(h.asked).toEqual(['case b', 'case c']);
  });
});

describe('the form with a read', () => {
  const form: RoutineForm = {
    ...EMPTY_FORM,
    name: 'Standup notes',
    prompt: 'Write the standup notes.',
    cwd: '/Users/me/Work/shop',
    when: 'workdays at half past eight',
  };
  const refusal = readWhen(form.when, NOW);
  const read = (r: Omit<WhenRead, 'text'> & { phrase?: string }): WhenRead =>
    ({ text: form.when, ...r }) as WhenRead;

  test('words the reader refuses: its refusal with no read, or one for other words', () => {
    expect('error' in refusal).toBe(true);
    const message = 'error' in refusal ? refusal.error : '';
    expect(formProblem(form, NOW)).toEqual({ field: 'when', message });
    expect(formProblem(form, NOW, { read: { text: 'other', state: 'waiting' } })).toEqual({
      field: 'when',
      message,
    });
    expect(formProblem(form, NOW, { read: read({ state: 'unavailable' }) })).toEqual({
      field: 'when',
      message,
    });
  });

  test('still reading: not saved; not understood: said so', () => {
    expect(formProblem(form, NOW, { read: read({ state: 'waiting' }) })).toEqual({
      field: 'when',
      message: ROUTINE_PROBLEMS.reading,
    });
    expect(formProblem(form, NOW, { read: read({ state: 'notUnderstood' }) })).toEqual({
      field: 'when',
      message: ROUTINE_PROBLEMS.notUnderstood,
    });
  });

  test('understood: saved with the phrase read back, the words in the form unchanged', () => {
    const understood = read({ state: 'understood', phrase: 'every weekday 8:30' });
    expect(formProblem(form, NOW, { read: understood })).toBeNull();
    const sent = withRead(form, NOW, understood);
    expect(sent.when).toBe('every weekday 8:30');
    expect(form.when).toBe('workdays at half past eight');
    const expected = readWhen('every weekday 8:30', NOW);
    expect(routineCreate(sent, NOW)?.when).toEqual('when' in expected ? expected.when : undefined);
  });

  test('words the reader takes are sent as typed, whatever a read says', () => {
    const own = { ...form, when: 'every weekday 9' };
    const stale: WhenRead = { text: own.when, state: 'understood', phrase: 'every day 10:00' };
    expect(withRead(own, NOW, stale)).toBe(own);
    expect(withRead(form, NOW, null)).toBe(form);
  });
});
