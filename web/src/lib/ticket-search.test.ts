import { describe, expect, test } from 'bun:test';
import type { WhereChoice } from '@shared/start-where';
import type { HostedTicket, TicketHit, TicketSourceState } from '@shared/types';
import {
  Debounce,
  keyTyped,
  mergeTickets,
  type SourceResult,
  sourceStatus,
  type Timers,
  whereAfterTicket,
} from './ticket-search';

const known = (id: string, key: string, title: string | null, extra: Partial<HostedTicket> = {}) =>
  ({
    id,
    key,
    title,
    titleFrom: title ? 'tracker' : null,
    state: null,
    stateCategory: null,
    lastActiveAt: 1,
    aliases: [],
    ...extra,
  }) satisfies HostedTicket;

const hit = (key: string, title: string, updatedAt: number, extra: Partial<TicketHit> = {}) =>
  ({
    key,
    title,
    state: 'open',
    stateCategory: 'todo',
    kind: 'Issue',
    url: `https://example.com/${key}`,
    updatedAt,
    ...extra,
  }) satisfies TicketHit;

const github = (hits: TicketHit[], more: Partial<SourceResult> = {}): SourceResult => ({
  source: 'github',
  hits,
  loading: false,
  problem: null,
  ...more,
});
const jira = (hits: TicketHit[], more: Partial<SourceResult> = {}): SourceResult => ({
  source: 'jira',
  hits,
  loading: false,
  problem: null,
  ...more,
});

const PROJECT = [
  known('w1', 'PRJ-12', 'Login page times out'),
  known('w2', 'WEB-1614', null, { aliases: ['#1614'] }),
];

describe('merging the project’s tickets with what the sources found', () => {
  test('the project’s matches first, then each source’s issues newest first, each issue once', () => {
    const { rows, typedKey } = mergeTickets({
      known: PROJECT,
      typed: 'login',
      results: [
        github([hit('#40', 'Login button misaligned', 5)]),
        jira([
          hit('PRJ-12', 'Login page times out', 9, {
            state: 'In Progress',
            stateCategory: 'in_progress',
            kind: 'Story',
          }),
          hit('PRJ-30', 'Login with a passkey', 7),
        ]),
      ],
    });
    expect(rows.map((r) => [r.key, r.value, r.from])).toEqual([
      ['PRJ-12', 'ticket:w1', ['project', 'jira']],
      ['PRJ-30', 'jira:PRJ-30', ['jira']],
      ['#40', 'github:#40', ['github']],
    ]);
    // What the project's own ticket lacked (its state, kind and link) comes from the source.
    expect(rows[0]).toMatchObject({
      state: 'In Progress',
      stateCategory: 'in_progress',
      kind: 'Story',
      url: 'https://example.com/PRJ-12',
    });
    expect(typedKey).toBeNull();
  });

  test('an issue found under another of its keys (#1614 for WEB-1614) is the project’s entry', () => {
    const { rows } = mergeTickets({
      known: PROJECT,
      typed: '',
      results: [github([hit('#1614', 'Ship the CSV export', 3)])],
    });
    expect(rows.find((r) => r.known === 'w2')).toMatchObject({
      key: 'WEB-1614',
      title: 'Ship the CSV export',
      from: ['project', 'github'],
    });
    expect(rows).toHaveLength(2);
  });

  test('a failing source adds nothing and keeps the other’s issues', () => {
    const { rows } = mergeTickets({
      known: [],
      typed: 'csv',
      results: [
        github([hit('#7', 'Export as CSV', 2)]),
        jira([], { problem: 'Jira at example.atlassian.net had a problem (HTTP 500).' }),
      ],
    });
    expect(rows.map((r) => r.key)).toEqual(['#7']);
  });

  test('a key typed by hand is offered as it is until a source or the project has it', () => {
    expect(keyTyped(' prj-7 ')).toBe('PRJ-7');
    expect(keyTyped('#012')).toBe('#12');
    expect(keyTyped('login page')).toBeNull();
    // While the sources are still searching, it is there at once.
    expect(
      mergeTickets({ known: PROJECT, typed: 'prj-7', results: [jira([], { loading: true })] }),
    ).toEqual({ rows: [], typedKey: 'PRJ-7' });
    const found = mergeTickets({
      known: PROJECT,
      typed: 'prj-7',
      results: [jira([hit('PRJ-7', 'Rate limit the login', 4)])],
    });
    expect(found.typedKey).toBeNull();
    expect(found.rows.map((r) => r.key)).toEqual(['PRJ-7']);
    // The project's own ticket by key, not every ticket whose words match.
    expect(mergeTickets({ known: PROJECT, typed: 'PRJ-12', results: [] }).rows).toHaveLength(1);
  });
});

describe('what each source is doing', () => {
  const sources: TicketSourceState[] = [
    { source: 'github', on: true, set: false, label: 'example/shop on GitHub', problem: null },
    { source: 'jira', on: true, set: true, label: 'PRJ on example.atlassian.net', problem: null },
  ];
  test('searching, found with a count, failed with why; a source that is off is left out', () => {
    expect(
      sourceStatus(sources, [
        github([hit('#7', 'Export as CSV', 2)]),
        jira([], { loading: true }),
      ]).map((s) => [s.source, s.state, s.count]),
    ).toEqual([
      ['github', 'found', 1],
      ['jira', 'searching', 0],
    ]);
    expect(sourceStatus(sources, [github([]), jira([], { problem: 'HTTP 401' })])[1]).toMatchObject(
      { state: 'failed', problem: 'HTTP 401' },
    );
    expect(sourceStatus([{ ...sources[0]!, on: false }], [])).toEqual([]);
  });
  test('one without a label of its own goes by the source’s name', () => {
    const plain = { on: true, set: false, label: null, problem: null };
    const all = (['github', 'jira', 'gitlab'] as const).map((source) => ({ source, ...plain }));
    expect(sourceStatus(all, []).map((s) => s.label)).toEqual(['GitHub', 'Jira', 'GitLab']);
  });
});

describe('the pause before a search', () => {
  /** Timers that run when told to. */
  const manual = () => {
    let next = 0;
    const waiting = new Map<number, () => void>();
    const timers: Timers = {
      set: (run) => {
        next++;
        waiting.set(next, run);
        return next;
      },
      clear: (timer) => {
        waiting.delete(timer as number);
      },
    };
    const fire = () => {
      for (const [id, run] of [...waiting]) {
        waiting.delete(id);
        run();
      }
    };
    return { timers, fire, waiting };
  };

  test('a burst of keys is one search, for the last text', () => {
    const { timers, fire } = manual();
    const sent: string[] = [];
    const pause = new Debounce<string>(250, (v) => sent.push(v), timers);
    pause.push('l');
    pause.push('lo');
    pause.push('log');
    expect(sent).toEqual([]);
    fire();
    expect(sent).toEqual(['log']);
  });

  test('closing the list cancels the search waiting', () => {
    const { timers, fire, waiting } = manual();
    const sent: string[] = [];
    const pause = new Debounce<string>(250, (v) => sent.push(v), timers);
    pause.push('invoice');
    expect(pause.waiting).toBe(true);
    pause.cancel();
    expect(pause.waiting).toBe(false);
    expect(waiting.size).toBe(0);
    fire();
    expect(sent).toEqual([]);
  });

  test('a key typed by hand goes at once, and drops the words waiting', () => {
    const { timers, fire } = manual();
    const sent: string[] = [];
    const pause = new Debounce<string>(250, (v) => sent.push(v), timers);
    pause.push('prj');
    pause.push('PRJ-7', true);
    fire();
    expect(sent).toEqual(['PRJ-7']);
  });
});

describe('where the session starts as a ticket is chosen and cleared', () => {
  const folder: WhereChoice = { kind: 'folder', folder: '/w/shop', worktree: null };
  const fresh: WhereChoice = { kind: 'new', folder: '/w/shop', worktree: null };
  const own: WhereChoice = {
    kind: 'worktree',
    folder: '/w/shop',
    worktree: '/w/shop/.claude/worktrees/prj-12',
  };

  test('a ticket’s worktree replaces the place chosen; clearing the ticket gives that place back', () => {
    const picked = whereAfterTicket({
      chosen: fresh,
      before: undefined,
      match: own,
      ticketsOwn: false,
    });
    expect(picked).toEqual({ chosen: own, before: fresh });
    const cleared = whereAfterTicket({ ...picked, match: null, ticketsOwn: true });
    expect(cleared).toEqual({ chosen: fresh, before: undefined });
  });

  test('nothing chosen: the default follows the ticket, and clearing leaves the default', () => {
    expect(
      whereAfterTicket({ chosen: null, before: undefined, match: own, ticketsOwn: false }),
    ).toEqual({ chosen: null, before: undefined });
  });

  test('a place chosen after the ticket stays when the ticket is cleared', () => {
    expect(
      whereAfterTicket({ chosen: folder, before: fresh, match: null, ticketsOwn: false }),
    ).toEqual({ chosen: folder, before: undefined });
  });
});
