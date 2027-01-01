import { describe, expect, test } from 'bun:test';
import type { HostedSession, HostedTeam, TeamMember, TeamResponse } from '@shared/types';
import { TEAM_PAGE } from './glossary-team';
import { menuIn } from './modes';
import {
  addable,
  cardSecond,
  costRows,
  firstBudget,
  leftWords,
  madeWords,
  memberCosts,
  memberFacts,
  memberMenu,
  pauseWords,
  roomIn,
  teamPageMenu,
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

  test('a message or a task for one, where the server takes them and it is not put away', () => {
    const row = { member: member('cart'), session: hosted('cart') };
    const actions = memberMenu(row, true).map((e) => e.id);
    expect(actions).toEqual(['open', 'giveTask', 'messageMember', 'makeLead', 'leaveTeam']);
    const archived = { ...row, session: hosted('cart', { archivedAt: 1 }) };
    expect(memberMenu(archived, true).map((e) => e.id)).toEqual(['open', 'leaveTeam']);
  });

  test('the simple mode writes to one and takes one out, and makes no lead', () => {
    const row = { member: member('cart'), session: hosted('cart') };
    expect(menuIn(memberMenu(row, true), 'member', simple).map((e) => e.id)).toEqual([
      'open',
      'giveTask',
      'messageMember',
      'leaveTeam',
    ]);
  });

  const running = { state: 'running', status: 'idle' } as const;
  const sessions = [
    hosted('cart', running),
    hosted('pay', running),
    hosted('form'),
    hosted('old', { archivedAt: 1 }),
  ];

  test('the page’s own is whole in both modes: what ends all its sessions says how many', () => {
    const menu = menuIn(teamPageMenu({ paused: null }, sessions), 'team', simple);
    expect(menu.map((e) => [e.id, e.label])).toEqual([
      ['newInTeam', 'New session in it'],
      ['messageTeam', 'Message team…'],
      ['pauseTeam', 'Pause team'],
      ['stopTeam', 'Stop all (2)…'],
      ['renameTeam', 'Rename team'],
      ['changeIcon', 'Change icon…'],
      ['archiveTeam', 'Archive all (3)…'],
      ['endTeam', 'End team'],
    ]);
    // Archiving deletes nothing: it stands with the rest, as Done does in a session's menu.
    expect(menu.find((e) => e.id === 'archiveTeam')?.group).toBe('organise');
  });

  test('paused: Go on in place of Pause, and neither while its budget is used', () => {
    const work = (by: 'owner' | 'session' | 'vitrine') =>
      teamPageMenu({ paused: { at: 1, by, why: null } }, [])
        .map((e) => e.id)
        .filter((id) => id !== 'newInTeam' && id.endsWith('Team'))
        .slice(0, 2);
    expect(work('owner')).toEqual(['messageTeam', 'goOnTeam']);
    expect(work('session')).toEqual(['messageTeam', 'goOnTeam']);
    expect(work('vitrine')).toEqual(['messageTeam', 'renameTeam']);
  });

  test('from an older server: no message and no pause; nothing to stop or archive, no entry', () => {
    expect(teamPageMenu({}, []).map((e) => e.id)).toEqual([
      'newInTeam',
      'renameTeam',
      'changeIcon',
      'endTeam',
    ]);
  });
});

describe('a pause', () => {
  test('by whom, what it means, and whether the owner lifts it', () => {
    const at = 1;
    expect(pauseWords({ at, by: 'owner', why: null }, 3)).toMatchObject({
      title: 'Paused by you',
      goesOn: true,
    });
    expect(pauseWords({ at, by: 'session', why: 'The sheet is missing' }, null)).toMatchObject({
      title: 'Paused by its lead: The sheet is missing',
      goesOn: true,
    });
    const used = pauseWords({ at, by: 'vitrine', why: 'budget' }, 10.2);
    expect(used.title).toBe('Paused: its budget for today is used');
    expect(used.body).toContain('spent $10.20 by themselves today');
    expect(used.body).toContain('goes on by itself tomorrow');
    expect(used.goesOn).toBe(false);
    // The server's own word for why is never shown raw, nor money where cost is not shown.
    expect(pauseWords({ at, by: 'vitrine', why: 'budget' }, null).body).not.toContain('$');
  });
});

describe('what it costs', () => {
  const cost = {
    todayUsd: 12.4,
    sinceUsd: 1234.5,
    byItselfUsd: 3.1,
    weekShare: 0.336,
    members: {
      cart: { todayUsd: 2, sinceUsd: 20 },
      pay: { todayUsd: 10.4, sinceUsd: 14 },
      form: { todayUsd: 0, sinceUsd: 0 },
      removed: { todayUsd: 1, sinceUsd: 1 },
    },
  };

  test('a figure a row, and what it spent by itself against its budget', () => {
    const values = (limits?: Parameters<typeof costRows>[1]) =>
      costRows(cost, limits).map((r) => [r.key, r.value]);
    expect(values()).toEqual([
      ['today', '$12.40'],
      ['since', '$1,235'],
      ['share', '34%'],
      ['byItself', '$3.10'],
    ]);
    expect(values({ budgetUsd: 10 }).at(-1)).toEqual(['byItself', '$3.10 of $10']);
    expect(values({ budgetUsd: 2.5 }).at(-1)).toEqual(['byItself', '$3.10 of $2.50']);
  });

  test('nothing spent by itself is said only against a budget', () => {
    const last = (limits?: Parameters<typeof costRows>[1]) =>
      costRows({ ...cost, byItselfUsd: 0 }, limits).at(-1);
    expect(last()?.key).toBe('share');
    expect(last({ budgetUsd: 10 })).toMatchObject({ key: 'byItself', value: '$0.00 of $10' });
  });

  test('how it goes says so where none works, in place of a bare count', () => {
    expect(TEAM_PAGE.working(0, 3)).toBe('None of 3 working');
    expect(TEAM_PAGE.working(0, 1)).toBe('Not working now');
    expect(TEAM_PAGE.working(2, 3)).toBe('2 of 3 working');
    expect(TEAM_PAGE.working(0, 0)).toBe('No sessions');
  });

  test('its part of the week: none while nothing was used, never 0% of something', () => {
    const share = (weekShare: number | null) =>
      costRows({ ...cost, weekShare }, undefined).find((r) => r.key === 'share')?.value;
    expect(share(null)).toBeUndefined();
    expect(share(0)).toBe('0%');
    expect(share(0.002)).toBe('under 1%');
    expect(share(1)).toBe('100%');
  });

  test('by session, the dearest today first; none that cost nothing or is not known', () => {
    const data = {
      members: [member('cart', { title: 'Cart rewrite' }), member('form')],
      past: [member('pay', { title: 'Payment' })],
    };
    expect(memberCosts(cost, data).map((m) => [m.title, m.words])).toEqual([
      ['Payment', '$10.40 today, $14.00 in all'],
      ['Cart rewrite', '$2.00 today, $20.00 in all'],
    ]);
  });

  test('a budget switched on begins over what was spent today', () => {
    expect([0, 9.99, 10, 34, 5000].map(firstBudget)).toEqual([10, 10, 20, 40, 1000]);
  });
});
