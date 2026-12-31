import { describe, expect, test } from 'bun:test';
import type { HostedSession, HostedTeam, TeamMember, TeamResponse } from '@shared/types';
import { menuIn } from './modes';
import {
  addable,
  cardSecond,
  leftWords,
  madeWords,
  memberFacts,
  memberMenu,
  roomIn,
  TEAM_PAGE_MENU,
  teamSections,
} from './team-page';

const hosted = (id: string, over: Partial<HostedSession> = {}): HostedSession => ({
  id,
  title: id,
  cwd: `/Users/me/Work/${id}`,
  claudeSessionId: null,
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
  project: null,
  claudeTitle: null,
  tickets: [],
  pullRequest: null,
  activeAt: 1,
  statusAt: null,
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

const inTeam = (id: string): HostedTeam => ({ id, role: 'member', word: null, said: null });

const waiting = { state: 'running', status: 'waiting' } as const;
const shape = (sections: ReturnType<typeof teamSections>) =>
  sections.map((s) => [s.key, s.label, s.rows.map((r) => r.member.hostedId)]);

describe('who is in it', () => {
  const members = [
    member('lead', { role: 'lead' }),
    member('pay', { word: 'blocked', said: 'no key' }),
    member('cart'),
    member('form', { word: 'blocked' }),
  ];

  test('what waits on the owner first, then the blocked, then the others as the server has them', () => {
    const sessions = [
      hosted('lead'),
      hosted('pay'),
      hosted('cart', waiting),
      hosted('form', waiting),
    ];
    expect(shape(teamSections(members, sessions))).toEqual([
      ['waits', 'Needs you', ['cart', 'form']],
      ['blocked', 'Blocked', ['pay']],
      ['others', 'The others', ['lead']],
    ]);
  });

  test('an archived one is blocked no more', () => {
    const sessions = [hosted('lead'), hosted('pay', { archivedAt: 5 }), hosted('cart')];
    expect(shape(teamSections(members.slice(0, 3), sessions))).toEqual([
      ['others', 'Sessions', ['lead', 'pay', 'cart']],
    ]);
  });

  test('with nothing pressing, one plain list', () => {
    const calm = [member('lead', { role: 'lead' }), member('cart', { word: 'done' })];
    expect(shape(teamSections(calm, [hosted('lead'), hosted('cart')]))).toEqual([
      ['others', 'Sessions', ['lead', 'cart']],
    ]);
    expect(teamSections([], [hosted('lead')])).toEqual([]);
  });

  test('one the list no longer has is still there, without its row', () => {
    const [only] = teamSections([member('gone')], []);
    expect(only?.rows).toEqual([{ member: member('gone'), session: null }]);
  });
});

describe('what stands under a card', () => {
  const m = member('pay', {
    task: 'The payment step',
    word: 'blocked',
    said: 'no key',
    lastWords: 'The sandbox refuses the call.',
  });

  test('its task, its word with what it added, and what it last wrote', () => {
    expect(memberFacts(m)).toEqual([
      { key: 'task', label: 'Task', text: 'The payment step' },
      { key: 'says', label: 'Blocked', text: 'no key' },
      { key: 'wrote', label: 'Last wrote', text: 'The sandbox refuses the call.' },
    ]);
    expect(memberFacts(member('cart', { word: 'done' }))).toEqual([
      { key: 'says', label: 'Says', text: 'Done' },
    ]);
    expect(memberFacts(member('cart'))).toEqual([]);
  });

  test('not its word twice: the card’s second line gives way to it, a question does not', () => {
    const line = (text: string) => ({ text, tone: 'plain' });
    expect(cardSecond(m, line('Blocked: no key'))).toBeNull();
    expect(cardSecond(m, line('Run docker compose up?'))?.text).toBe('Run docker compose up?');
    expect(cardSecond(m, null)).toBeNull();
  });
});

describe('the words around it', () => {
  const HOUR = 3_600_000;

  test('why one left, and when', () => {
    const now = 10 * HOUR;
    expect(leftWords({ leftWhy: 'owner', leftAt: now - 2 * HOUR }, now)).toBe(
      'Taken out by you, 2 h ago',
    );
    expect(leftWords({ leftWhy: null, leftAt: null }, now)).toBe('Left');
  });

  test('who made it', () => {
    expect(madeWords({ madeBy: 'owner', madeByTitle: null })).toBe('Made by you');
    expect(madeWords({ madeBy: 'master', madeByTitle: null })).toBe('Made by the master');
    expect(madeWords({ madeBy: 'session', madeByTitle: 'Checkout page' })).toBe(
      'Made by Checkout page',
    );
    expect(madeWords({ madeBy: 'session', madeByTitle: null })).toBe('Made by a session');
  });
});

describe('Add sessions…', () => {
  const sessions = [
    hosted('mine', { team: inTeam('checkout') }),
    hosted('other', { team: inTeam('search'), activeAt: 90 }),
    hosted('old', { activeAt: 10 }),
    hosted('new', { activeAt: 50 }),
    hosted('archived', { archivedAt: 5, activeAt: 99 }),
  ];
  const ids = (list: readonly HostedSession[]) => list.map((s) => s.id);

  test('those not in it, in no team first, the last active first', () => {
    expect(ids(addable(sessions, 'checkout', ''))).toEqual(['new', 'old', 'other']);
  });

  test('narrowed by the words typed', () => {
    expect(ids(addable(sessions, 'checkout', 'ol'))).toEqual(['old']);
    expect(ids(addable(sessions, 'checkout', 'mine'))).toEqual([]);
  });

  test('as many as the team still takes', () => {
    const data = { members: [member('a'), member('b')], most: 3 } satisfies Pick<
      TeamResponse,
      'members' | 'most'
    >;
    expect(roomIn(data)).toBe(1);
    expect(roomIn({ ...data, most: 1 })).toBe(0);
  });
});

describe('the menus', () => {
  const ids = (row: Parameters<typeof memberMenu>[0]) => memberMenu(row).map((e) => e.id);
  const simple = { mode: 'simple', vault: false } as const;

  test('a member opens, may lead, and can be taken out', () => {
    const session = hosted('cart', { claudeSessionId: 'c1' });
    const row = { member: member('cart'), session };
    expect(ids(row)).toEqual(['open', 'sessionPage', 'makeLead', 'leaveTeam']);
    expect(ids({ ...row, member: member('cart', { role: 'lead' }) })).not.toContain('makeLead');
    expect(ids({ ...row, session: hosted('cart') })).not.toContain('sessionPage');
    expect(ids({ ...row, session: null })).toEqual([]);
  });

  test('the simple mode takes one out, and makes no lead', () => {
    const row = { member: member('cart'), session: hosted('cart') };
    expect(menuIn(memberMenu(row), 'session', simple).map((e) => e.id)).toEqual([
      'open',
      'leaveTeam',
    ]);
  });

  test('the page’s own is whole in both modes, End team last', () => {
    expect(menuIn(TEAM_PAGE_MENU, 'heading', simple).map((e) => e.id)).toEqual([
      'newInTeam',
      'renameTeam',
      'changeIcon',
      'endTeam',
    ]);
  });
});
