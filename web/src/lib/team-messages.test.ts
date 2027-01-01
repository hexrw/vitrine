import { describe, expect, test } from 'bun:test';
import { DEFAULT_COLD_RULE } from '@shared/cold-send';
import type { HostedSession, TeamMember, TeamMessage } from '@shared/types';
import {
  isLongText,
  messageRows,
  outcomeWords,
  type Reachable,
  reachable,
  sendPlan,
  sentTo,
  sentWords,
  sleeping,
} from './team-messages';

const NOW = 1_800_000_000_000;

const hosted = (id: string, over: Partial<HostedSession> = {}): HostedSession => ({
  id,
  title: id,
  cwd: `/Users/me/Work/${id}`,
  claudeSessionId: null,
  backing: 'terminal',
  state: 'running',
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
  status: 'idle',
  waitingFor: null,
  viewers: 0,
  ...over,
});

const member = (hostedId: string, over: Partial<TeamMember> = {}): TeamMember => ({
  id: 'checkout',
  role: 'member',
  word: null,
  said: null,
  hostedId,
  sessionId: null,
  title: hostedId,
  addedBy: 'owner',
  task: null,
  taskAt: null,
  wordAt: null,
  joinedAt: 1,
  leftAt: null,
  leftWhy: null,
  lastWords: null,
  ...over,
});

let written = 0;
const message = (over: Partial<TeamMessage> = {}): TeamMessage => {
  written += 1;
  return {
    id: `m${written}`,
    batch: `b${written}`,
    kind: 'message',
    from: { by: 'owner', hostedId: null, title: null },
    to: { hostedId: 'totals', title: 'Totals' },
    text: 'The sheet has the rates now.',
    state: 'typed',
    why: null,
    createdAt: NOW,
    at: NOW,
    ...over,
  };
};
const to = (title: string) => ({ hostedId: title.toLowerCase(), title });

describe('what became of one', () => {
  test('every state in words, and why', () => {
    const words = (state: TeamMessage['state'], why: string | null = null) =>
      outcomeWords({ state, why });
    expect(words('typed')).toBe('Delivered');
    expect(words('typing')).toBe('Being delivered');
    expect(words('with-next')).toBe('Given with its next prompt');
    expect(words('waits', 'asleep')).toBe('Waits: it is asleep');
    expect(words('refused', 'the terminal is closed')).toBe(
      'Not delivered: the terminal is closed',
    );
    expect(words('refused', 'unsure')).toBe(
      'It may not have arrived: Vitrine stopped while it was on its way',
    );
    expect(words('dropped', 'newer')).toBe('Not given any more: a newer report took its place');
  });

  test('each reason the server gives has words; one this page does not know is left out', () => {
    // src/server/team-post.ts and src/core/team-messages.ts.
    const waits =
      'working waits-on-you draft asleep starting elsewhere moving behind next-prompt turn cap load plan-share team-paused';
    for (const why of waits.split(' ')) {
      expect(outcomeWords({ state: 'waits', why })).toMatch(/^Waits: [a-z].* /);
    }
    for (const why of ['gone', 'left', 'archived', 'newer']) {
      expect(outcomeWords({ state: 'dropped', why })).toMatch(/^Not given any more: [a-z].* /);
    }
    for (const why of ['a-later-word', 'toString', null]) {
      expect(outcomeWords({ state: 'waits', why })).toBe('Waits');
      expect(outcomeWords({ state: 'dropped', why })).toBe('Not given any more');
      expect(outcomeWords({ state: 'refused', why })).toBe('Not delivered');
    }
  });
});

describe('the rows', () => {
  test('who wrote to whom: the owner, a session, and all of several', () => {
    const report = message({
      kind: 'report',
      from: { by: 'session', hostedId: 'totals', title: 'Totals' },
      to: to('Cart'),
      text: 'Done: one function has them',
      state: 'with-next',
    });
    const many = ['Cart', 'Totals', 'Rates'].map((t) => message({ batch: 'all', to: to(t) }));
    const rows = messageRows([report, ...many]);
    expect(rows.map((r) => [r.id, r.kind, r.from, r.to])).toEqual([
      [report.batch, 'report', 'Totals', 'Cart'],
      ['all', 'message', 'You', 'all 3'],
    ]);
    expect(rows[1]?.outcomes).toEqual(['Delivered']);
    expect(rows[1]?.shape).toBe('done');
  });

  test('what differs between those it went to is said by name, and leads its mark', () => {
    const [row] = messageRows([
      message({ batch: 'all', to: to('Cart') }),
      message({ batch: 'all', to: to('Totals'), state: 'waits', why: 'working' }),
      message({ batch: 'all', to: to('Rates') }),
    ]);
    expect(row?.outcomes).toEqual(['Delivered (Cart, Rates)', 'Waits: it is working (Totals)']);
    expect(row?.shape).toBe('idle');
    const [refused] = messageRows([
      message({ batch: 'b', state: 'waits', why: 'turn' }),
      message({ batch: 'b', to: to('Cart'), state: 'refused', why: 'unsure' }),
    ]);
    expect(refused?.shape).toBe('failed');
  });

  test('many names are counted, and a session without a title is still one', () => {
    const [row] = messageRows([
      ...['A', 'B', 'C', 'D', 'E'].map((t) => message({ batch: 'x', to: to(t) })),
      message({ batch: 'x', to: { hostedId: 'f', title: null }, state: 'dropped', why: 'gone' }),
    ]);
    expect(row?.outcomes[0]).toBe('Delivered (A, B and 3 more)');
    expect(row?.outcomes[1]).toContain('A session');
  });

  test('a long text is folded, a short one stands whole', () => {
    expect(isLongText('Use the new rates')).toBe(false);
    expect(isLongText('x'.repeat(281))).toBe(true);
    expect(isLongText('a\nb\nc\nd\ne')).toBe(true);
  });
});

describe('writing one', () => {
  const members = [
    member('totals'),
    member('cart', { role: 'lead' }),
    member('old'),
    member('gone'),
  ];
  const sessions = [
    hosted('cart', { status: 'busy' }),
    hosted('totals'),
    hosted('old', { archivedAt: 1 }),
  ];
  const ids = (all: readonly Reachable[]) => all.map((r) => r.session.id);

  test('who can be written to: the lead first, none that is archived or gone', () => {
    const all = reachable(members, sessions);
    expect(ids(all)).toEqual(['cart', 'totals']);
    expect(ids(sentTo('all', all))).toEqual(['cart', 'totals']);
    expect(ids(sentTo('lead', all))).toEqual(['cart']);
    expect(ids(sentTo({ hostedId: 'totals' }, all))).toEqual(['totals']);
    expect(ids(sentTo({ hostedId: 'old' }, all))).toEqual([]);
    expect(ids(sentTo('lead', reachable([member('totals')], sessions)))).toEqual([]);
  });

  const how = { task: false, wake: false, paused: false, rule: DEFAULT_COLD_RULE, now: NOW };
  const one = (session: HostedSession, over: Partial<TeamMember> = {}): Reachable => ({
    member: member(session.id, over),
    session,
  });
  const will = (r: Reachable, over: Partial<typeof how> = {}) =>
    sendPlan([r], { ...how, ...over })[0]?.will;

  test('what happens to it, for each state of the session', () => {
    const asleep = one(hosted('a', { state: 'sleeping', status: null }));
    expect(will(one(hosted('a')))).toBe('now');
    expect(will(one(hosted('a', { status: 'busy' })))).toBe('working');
    expect(will(one(hosted('a', { status: 'waiting' })))).toBe('needs');
    expect(will(one(hosted('a', { status: null })))).toBe('starting');
    expect(will(asleep)).toBe('asleep');
    expect(will(asleep, { wake: true })).toBe('woken');
    expect(will(one(hosted('a', { state: 'sleeping', liveElsewhere: true })), { wake: true })).toBe(
      'elsewhere',
    );
    expect(will(asleep, { wake: true, paused: true })).toBe('paused');
    expect(sleeping([asleep, one(hosted('b'))])).toBe(1);
  });

  test('a task waits for the one before it, until the session said done', () => {
    const open = { task: 'One total', taskAt: 5 };
    expect(will(one(hosted('a'), open), { task: true })).toBe('behind');
    expect(will(one(hosted('a'), open))).toBe('now');
    expect(will(one(hosted('a'), { ...open, word: 'on', wordAt: 6 }), { task: true })).toBe(
      'behind',
    );
    expect(will(one(hosted('a'), { ...open, word: 'done', wordAt: 6 }), { task: true })).toBe(
      'now',
    );
    // Done with the task before this one.
    expect(will(one(hosted('a'), { ...open, word: 'done', wordAt: 4 }), { task: true })).toBe(
      'behind',
    );
  });

  test('reading a large context again is named where it is typed or woken, by the owner’s rule', () => {
    const large = { context: { tokens: 700_000, window: 1_000_000, at: NOW } };
    const cost = (s: HostedSession, over: Partial<typeof how> = {}) =>
      sendPlan([one(s)], { ...how, ...over })[0]?.cost;
    const asleep = hosted('a', { state: 'sleeping', status: null, ...large });
    expect(cost(asleep, { wake: true })).toContain('700k');
    // Not woken: nothing is read for it now.
    expect(cost(asleep)).toBeNull();
    const gone = {
      expiresAt: NOW - 1,
      lifetimeMs: 3_600_000,
      refreshedAt: NOW - 3_700_000,
      tokens: 700_000,
    } as HostedSession['cache'];
    expect(cost(hosted('a', { ...large, cache: gone }))).toContain('700k');
    expect(cost(asleep, { wake: true, rule: { ...DEFAULT_COLD_RULE, on: false } })).toBeNull();
    expect(cost(hosted('a', { state: 'sleeping', status: null }), { wake: true })).toBeNull();
  });

  test('the toast: to whom, and what becomes of it', () => {
    const plan = sendPlan([one(hosted('Totals', { status: 'busy' }))], how);
    expect(sentWords(plan, false)).toEqual({
      title: 'Sent to Totals',
      description: 'Works: delivered once its turn ends',
    });
    expect(sentWords(plan, true).title).toBe('Task for Totals');
    const many = sendPlan(
      [
        one(hosted('a')),
        one(hosted('b', { status: 'busy' })),
        one(hosted('c', { state: 'sleeping', status: null })),
      ],
      how,
    );
    expect(sentWords(many, false)).toEqual({
      title: 'Sent to 3 sessions',
      description: '1 delivered now, 2 get it later',
    });
    const woken = many.map((p) => (p.will === 'asleep' ? { ...p, will: 'woken' as const } : p));
    expect(sentWords(woken, false).description).toBe(
      '1 delivered now, 1 woken for it, 1 gets it later',
    );
  });
});
