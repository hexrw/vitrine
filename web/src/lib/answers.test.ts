import { describe, expect, test } from 'bun:test';
import type {
  CacheStatus,
  QuestionRecord,
  SessionAsking,
  TodoItem,
  TodoSession,
} from '@shared/types';
import {
  answerPlan,
  answersOnTheirWay,
  canChange,
  deliveryWord,
  dialogPlan,
  sendNowPlan,
  waitingBySession,
} from './answers';
import { COLD } from './glossary-context';
import { ANSWER } from './glossary-todo';
import { versionChanges } from './todo';

const NOW = Date.UTC(2026, 0, 1, 12);
const cache = (expiresAt: number, tokens = 412_000): CacheStatus => ({
  refreshedAt: expiresAt - 3_600_000,
  expiresAt,
  lifetimeMs: 3_600_000,
  lifetimeFrom: 'written',
  tokens,
});

const session = (extra: Partial<TodoSession> = {}): TodoSession => ({
  id: 's1',
  name: 'Coupon cleanup',
  summary: null,
  status: 'idle',
  project: 'shop',
  projectId: null,
  ticket: null,
  workItemId: null,
  hostedId: 'h1',
  hostedState: 'running',
  liveElsewhere: false,
  cache: null,
  ...extra,
});

function question(extra: Partial<QuestionRecord> = {}): QuestionRecord {
  return {
    id: 'q-1',
    sessionId: 's1',
    kind: 'question',
    state: 'open',
    text: 'Keep the old coupon endpoint?',
    evidence: [],
    position: 1,
    createdBy: 'agent',
    updatedBy: 'agent',
    createdAt: NOW - 1000,
    updatedAt: NOW - 1000,
    closedAt: null,
    defaultAction: null,
    answer: null,
    options: [],
    delivery: null,
    ...extra,
  };
}

const item = (record: QuestionRecord, s = session()): TodoItem => ({
  record,
  ref: `q${record.position}`,
  versions: 1,
  session: s,
  expiresAt: null,
  purgeAt: null,
});

describe('the answer box', () => {
  test('a live cache: Answer, the default, and the next prompt beside it', () => {
    const plan = answerPlan(session({ cache: cache(NOW + 60_000) }), NOW);
    expect(plan.buttons.map((b) => [b.label, b.via, b.primary])).toEqual([
      [ANSWER.answer, 'now', true],
      [ANSWER.next, 'next', false],
    ]);
    expect(plan.buttons[0]?.hint).toBe(ANSWER.hintAnswer);
    expect(plan.note).toBeNull();
  });

  test('a sleeping session reads everything again, live cache or not: the next prompt first', () => {
    const plan = answerPlan(session({ hostedState: 'sleeping', cache: cache(NOW + 60_000) }), NOW);
    expect(plan.buttons.map((b) => b.label)).toEqual([ANSWER.next, ANSWER.wake]);
    expect(plan.note).toBe('It sleeps: waking it reads all 412k tokens again.');
  });

  test('an expired cache: the next prompt first, then now and wake, with the tokens re-read', () => {
    const plan = answerPlan(session({ hostedState: 'sleeping', cache: cache(NOW - 1) }), NOW);
    expect(plan.buttons.map((b) => [b.label, b.via, b.primary])).toEqual([
      [ANSWER.next, 'next', true],
      [ANSWER.wake, 'now', false],
    ]);
    expect(plan.note).toBe('It sleeps: waking it reads all 412k tokens again.');
    const running = answerPlan(session({ hostedState: 'running', cache: cache(NOW - 1) }), NOW);
    expect(running.note).toBe('Cache expired: all 412k tokens will be read again.');
    expect(answerPlan(session({ cache: null }), NOW).note).toBe(COLD.unknown);
  });

  test('a session Vitrine does not run, or one running elsewhere: the next prompt only, and why', () => {
    const plain = answerPlan(session({ hostedId: null, hostedState: null }), NOW);
    expect(plain.buttons.map((b) => b.label)).toEqual([ANSWER.next]);
    expect(plain.note).toBe(ANSWER.notHosted);
    const elsewhere = answerPlan(session({ hostedState: 'exited', liveElsewhere: true }), NOW);
    expect(elsewhere.note).toBe(ANSWER.elsewhere);
    expect(sendNowPlan(session({ hostedId: null }), NOW)).toBeNull();
  });

  test('an archived session: the line says sending now brings it back, and the next prompt waits', () => {
    const warm = answerPlan(session({ archived: true, cache: cache(NOW + 60_000) }), NOW);
    expect(warm.buttons.map((b) => b.label)).toEqual([ANSWER.answer, ANSWER.next]);
    expect(warm.note).toBe(ANSWER.archived);
    const cold = answerPlan(session({ archived: true, hostedState: 'sleeping', cache: null }), NOW);
    expect(cold.note).toBe(`${ANSWER.archived} ${COLD.asleepNoSize}`);
    const plain = answerPlan(session({ archived: true, hostedId: null, hostedState: null }), NOW);
    expect(plain.note).toBe(`${ANSWER.archivedNext} ${ANSWER.notHosted}`);
    expect(sendNowPlan(session({ archived: true, cache: cache(NOW + 1) }), NOW)?.note).toBe(
      ANSWER.archivedSend,
    );
  });

  test('Send now for a waiting answer warns about the wake and the tokens when the cache is cold', () => {
    expect(sendNowPlan(session({ cache: cache(NOW + 1) }), NOW)?.note).toBeNull();
    const cold = sendNowPlan(
      session({ hostedState: 'sleeping', cache: cache(NOW - 1, 9000) }),
      NOW,
    );
    expect(cold?.buttons[0]).toMatchObject({ label: ANSWER.sendNow, hint: ANSWER.hintWake });
    expect(cold?.note).toBe('It sleeps: waking it reads all 9k tokens again.');
  });
});

describe('answers on their way', () => {
  const waiting = (id: string, sid: string, at: number) =>
    item(
      question({
        id,
        sessionId: sid,
        state: 'answered',
        answer: 'Yes',
        updatedAt: at,
        delivery: { via: 'next', state: 'waiting', at, failed: null },
      }),
      session({ id: sid }),
    );

  test('grouped per session, oldest first; delivered ones left out', () => {
    const sent = item(
      question({
        id: 'q-sent',
        state: 'answered',
        delivery: { via: 'now', state: 'sent', at: NOW, failed: null },
      }),
    );
    const groups = waitingBySession([
      waiting('b', 's1', 3),
      waiting('a', 's1', 1),
      waiting('c', 's2', 2),
      sent,
    ]);
    expect(groups.map((g) => [g.sessionId, g.items.map((i) => i.record.id)])).toEqual([
      ['s1', ['a', 'b']],
      ['s2', ['c']],
    ]);
    expect(ANSWER.waiting(2)).toBe('2 answers waiting to be sent with the next prompt');
    expect(ANSWER.waiting(1)).toBe('1 answer waiting to be sent with the next prompt');
  });

  test('on To do one stands as its row; more, of one session or several, fold into one line', () => {
    const none = answersOnTheirWay([]);
    expect([none.total, none.folds]).toEqual([0, false]);
    const one = answersOnTheirWay([waiting('a', 's1', 1)]);
    expect([one.total, one.folds]).toEqual([1, false]);
    const ofOne = answersOnTheirWay([waiting('a', 's1', 1), waiting('b', 's1', 2)]);
    expect([ofOne.groups.length, ofOne.total, ofOne.folds]).toEqual([1, 2, true]);
    const three = answersOnTheirWay([
      waiting('a', 's1', 1),
      waiting('b', 's2', 2),
      waiting('c', 's3', 3),
    ]);
    expect([three.groups.length, three.total, three.folds]).toEqual([3, 3, true]);
    expect(ANSWER.waitingFold(three.total)).toBe('3 answers wait to go with the next prompt');
  });

  test('only an answer that waits can be changed; its state in words, also in its history', () => {
    const w = waiting('a', 's1', 1);
    expect(canChange(w)).toBe(true);
    const sending = item(
      question({
        state: 'answered',
        delivery: { via: 'now', state: 'sending', at: 1, failed: null },
      }),
    );
    expect(canChange(sending)).toBe(false);
    expect(deliveryWord(null)).toBeNull();
    expect(deliveryWord({ via: 'next', state: 'delivered', at: 1, failed: null })).toBe(
      'Delivered',
    );
    const open = question({ options: ['Keep it', 'Remove it'] });
    const answered = question({
      state: 'answered',
      answer: 'Keep it',
      options: ['Keep it', 'Remove it'],
      delivery: { via: 'next', state: 'waiting', at: 2, failed: null },
    });
    expect(versionChanges(open, answered).map((c) => [c.field, c.after])).toEqual([
      ['State', 'Answered'],
      ['Answer', 'Keep it'],
      ['Delivery', 'Waits for your next prompt'],
    ]);
  });
});

describe("Claude Code's own question dialog", () => {
  const q = (question: string, multiSelect = false) => ({
    question,
    header: null,
    multiSelect,
    options: [
      { label: 'Teal', description: null },
      { label: 'Amber', description: null },
    ],
    answer: null,
    notes: null,
  });
  const asking = (...questions: ReturnType<typeof q>[]): SessionAsking => ({
    callId: 'toolu_1',
    at: NOW,
    questions,
  });

  test('one question, a running hosted session: Answer, with the tokens when the cache is cold', () => {
    const warm = dialogPlan(session({ cache: cache(NOW + 60_000) }), asking(q('Colour?')), NOW);
    expect('refused' in warm ? warm.refused : warm.buttons.map((b) => b.label)).toEqual([
      ANSWER.answer,
    ]);
    const cold = dialogPlan(session({ cache: cache(NOW - 1) }), asking(q('Colour?')), NOW);
    expect('refused' in cold ? null : cold.note).toBe(
      'Cache expired: all 412k tokens will be read again.',
    );
  });

  test('refused, with why, for what only the session can answer', () => {
    const refused = (target: TodoSession, a: SessionAsking) => {
      const plan = dialogPlan(target, a, NOW);
      return 'refused' in plan ? plan.refused : null;
    };
    expect(refused(session({ hostedId: null }), asking(q('Colour?')))).toBe(ANSWER.dialogNotHere);
    expect(refused(session({ hostedState: 'sleeping' }), asking(q('Colour?')))).toBe(
      ANSWER.dialogNotHere,
    );
    expect(refused(session(), asking(q('Colour?'), q('Size?')))).toBe(ANSWER.dialogSeveral);
    expect(refused(session(), asking(q('Colours?', true)))).toBe(ANSWER.dialogMulti);
  });
});
