// The board of a project's tickets (docs/tickets-board.md; src/core/tickets/): what GitHub and Jira
// are asked and what their answers become, what is kept when one fails or leaves a ticket out, the
// column each ticket stands in, its session, pull request and marks, and who may ask. The answers
// are those of tests/fixtures/tickets; nothing reaches the network.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { open, storeVersion } from '../src/core/db.ts';
import { HOST } from '../src/core/paths.ts';
import type { Credentials, JiraCredential } from '../src/core/providers/credentials.ts';
import type { FetchLike } from '../src/core/providers/http.ts';
import { createRecord } from '../src/core/records.ts';
import * as t from '../src/core/schema.ts';
import { ensureSession, setSession } from '../src/core/store.ts';
import { saveSources } from '../src/core/ticket-sources.ts';
import { ticketBoard } from '../src/core/tickets/board.ts';
import { TicketReader } from '../src/core/tickets/read.ts';
import { linkWorkItemPullRequest, upsertPullRequest } from '../src/core/work.ts';
import { computerMay, relayMay } from '../src/server/computer-may.ts';
import { macOnlyRoute } from '../src/server/mac-only.ts';
import { ownerOnlyRoutes } from '../src/server/owner-only.ts';
import { NO_SESSION_ASKS_TRACKERS, sessionRefusal } from '../src/server/owner-table.ts';
import { ticketBoardRoutes } from '../src/server/ticket-board-routes.ts';
import type {
  ComputerLevel,
  TicketBoardResponse,
  TicketSourceSettings,
} from '../src/shared/types.ts';
import { LOOPBACK } from './device-request.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-ticket-board-')));
process.env.VITRINE_HOME = join(root, 'data');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
const db = open();
afterAll(() => {
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

const SHOP = '0190a000-0000-7000-8000-000000000001';
const FOLDER = '/srv/work/shop';
/** The hour the recorded answers are of. */
const THEN = Date.parse('2026-12-20T12:00:00Z');
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const TOKEN = 'ghp_recordedTOKEN0123456789abcdefABCD';
const SITE: JiraCredential = {
  host: 'example.atlassian.net',
  base: 'https://example.atlassian.net',
  email: 'me@example.com',
  token: 'ATATT3xFfGF0_recordedTokenForTests_0123456789',
  source: 'settings',
};
const credentials: Credentials = {
  github: (host) => (host === 'github.com' ? { token: TOKEN, source: 'gh' } : null),
  gitlab: () => null,
  jira: () => null,
};

const recorded = (name: string): unknown =>
  JSON.parse(readFileSync(join(import.meta.dir, 'fixtures/tickets', `${name}.json`), 'utf8'));
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

interface Asked {
  query: string;
  variables: Record<string, unknown>;
}
type Answer = unknown | Response;
/** What each tracker answers now; each test starts from the recorded ones. */
let github: { open: Answer[]; closed: Answer[] };
let jira: { open: Answer[]; done: Answer[] };
let asked: { github: Asked[]; jira: URL[] };
let now = THEN;

const pick = (pages: Answer[], page: number): Response => {
  const answer = pages[page];
  if (answer instanceof Response) return answer.clone() as Response;
  return answer === undefined ? json({ message: 'no such page' }, 500) : json(answer);
};
const githubFetch: FetchLike = async (url, init) => {
  expect(url).toBe('https://api.github.com/graphql');
  expect(new Headers(init.headers).get('authorization')).toBe(`bearer ${TOKEN}`);
  const body = JSON.parse(String(init.body)) as Asked;
  // No GitHub Project is linked here: ticket-board-project.test.ts has one.
  if (body.query.includes('projectsV2(')) {
    return json({ data: { repository: { issues: { totalCount: 5 }, projectsV2: { nodes: [] } } } });
  }
  asked.github.push(body);
  const closed = body.query.includes('states: CLOSED');
  const same = asked.github.filter((a) => a.query === body.query).length;
  return pick(closed ? github.closed : github.open, same - 1);
};
const jiraFetch: FetchLike = async (address, init) => {
  const url = new URL(address);
  expect([init.method, url.origin, url.pathname]).toEqual([
    'GET',
    'https://example.atlassian.net',
    '/rest/api/3/search/jql',
  ]);
  const jql = url.searchParams.get('jql');
  asked.jira.push(url);
  const same = asked.jira.filter((a) => a.searchParams.get('jql') === jql).length;
  return pick(jql?.includes('statusCategory = Done') ? jira.done : jira.open, same - 1);
};

const AUTOMATIC: TicketSourceSettings = {
  github: null,
  jira: null,
  jiraSite: null,
  jiraProject: null,
  jiraJql: null,
};
const sources = (set: Partial<TicketSourceSettings>) =>
  saveSources(db, SHOP, { ...AUTOMATIC, ...set });

const reader = (sites: JiraCredential[] = [SITE], login: Credentials = credentials) =>
  new TicketReader({
    credentials: login,
    githubFetch,
    jiraFetch,
    jiraSites: () => sites,
    now: () => now,
  });
let board: TicketReader;

function planOf(of = board) {
  const plan = of.plan(db, SHOP);
  if (!plan) throw new Error('no such project');
  return plan;
}
function shown(of = board): TicketBoardResponse {
  const answer = ticketBoard(db, SHOP, planOf(of), now);
  if (!answer) throw new Error('no such project');
  return answer;
}
/** A reading `later` ms after the last, each page asked from its first again. */
async function read(later = 2 * MINUTE, of = board): Promise<boolean> {
  now += later;
  asked = { github: [], jira: [] };
  return of.read(db, SHOP, planOf(of));
}
/** The keys in each column, those with none left out. */
function columns(answer = shown()): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const ticket of answer.tickets) {
    out[ticket.column] = [...(out[ticket.column] ?? []), ticket.key];
  }
  return out;
}
const ticket = (key: string, answer = shown()) => {
  const found = answer.tickets.find((x) => x.key === key);
  if (!found) throw new Error(`no ticket ${key}`);
  return found;
};

/** A session in the project with this ticket as its own. */
function session(
  id: string,
  own: string,
  { status = 'idle', ago = MINUTE, archived = false } = {},
): string {
  ensureSession(db, id, { cwd: FOLDER, name: id });
  setSession(db, id, { ticket: own, ...(archived ? { archived } : {}) });
  db.sqlite.run('UPDATE sessions SET status = ?, updated_at = ? WHERE id = ?', [
    status,
    now - ago,
    id,
  ]);
  return id;
}
let pulls = 0;
/** A pull request of a ticket some session has. */
function pull(key: string, state: string): number {
  const number = 100 + ++pulls;
  const url = `https://github.com/example/shop/pull/${number}`;
  const row = upsertPullRequest(db, {
    forge: 'github',
    host: 'github.com',
    repoPath: 'example/shop',
    number,
    url,
  });
  db.sqlite.run('UPDATE pull_requests SET state = ?, created_at = ? WHERE id = ?', [
    state,
    now + pulls,
    row.id,
  ]);
  const item = db
    .select()
    .from(t.workItems)
    .all()
    .find((w) => w.key === key);
  if (!item) throw new Error(`nothing has ${key}`);
  linkWorkItemPullRequest(db, item.id, row.id, 'session');
  return number;
}

beforeEach(() => {
  db.sqlite.exec(
    `DELETE FROM board_tickets; DELETE FROM board_reads; DELETE FROM sessions;
     DELETE FROM work_records; DELETE FROM work_items; DELETE FROM pull_requests;
     DELETE FROM removed_work_items; DELETE FROM project_ticket_sources; DELETE FROM projects;`,
  );
  db.insert(t.projects)
    .values({
      id: SHOP,
      name: 'shop',
      forge: 'github',
      forgeHost: 'github.com',
      repoPath: 'example/shop',
      createdAt: 1,
      updatedAt: 1,
    })
    .run();
  db.insert(t.projectRoots)
    .values({ host: HOST, path: FOLDER, projectId: SHOP, worktree: false, createdAt: 1 })
    .run();
  sources({ jiraProject: 'PRJ' });
  github = {
    open: [recorded('github-open-1'), recorded('github-open-2')],
    closed: [recorded('github-closed')],
  };
  jira = {
    open: [recorded('jira-open-1'), recorded('jira-open-2')],
    done: [recorded('jira-done')],
  };
  asked = { github: [], jira: [] };
  now = THEN;
  board = reader();
});

describe('what the trackers are asked', () => {
  test('GitHub: the open issues page by page, then those closed in 14 days', async () => {
    await read(0);
    expect(asked.github.map((a) => a.variables)).toEqual([
      { owner: 'example', name: 'shop', first: 100, after: null },
      { owner: 'example', name: 'shop', first: 100, after: 'Y3Vyc29yOnYyOpHOAAAD' },
      {
        owner: 'example',
        name: 'shop',
        first: 100,
        after: null,
        since: '2026-12-06T12:00:00.000Z',
      },
    ]);
    expect(asked.github[0]?.query).toContain('states: OPEN');
    expect(asked.github[2]?.query).toContain('filterBy: { since: $since }');
  });

  test('Jira: the project’s unfinished ones following nextPageToken, then the finished ones', async () => {
    await read(0);
    const order = 'ORDER BY updated DESC';
    expect(
      asked.jira.map((u) => [u.searchParams.get('jql'), u.searchParams.get('nextPageToken')]),
    ).toEqual([
      [`project = "PRJ" AND statusCategory != Done ${order}`, null],
      [`project = "PRJ" AND statusCategory != Done ${order}`, 'CAEaAggD'],
      [
        `project = "PRJ" AND statusCategory = Done AND statusCategoryChangedDate >= -14d ${order}`,
        null,
      ],
    ]);
    expect(asked.jira[0]?.searchParams.get('fields')).toBe('summary,status,issuetype,updated');
  });

  test('Jira: the filter of the project’s Ticket sources in place of the key', async () => {
    sources({ github: false, jiraJql: 'assignee = currentUser() ORDER BY rank' });
    await read(0);
    expect(asked.github).toEqual([]);
    expect(asked.jira[0]?.searchParams.get('jql')).toBe(
      '(assignee = currentUser()) AND statusCategory != Done ORDER BY updated DESC',
    );
  });
});

describe('a key two Jira sites have', () => {
  test('a reading of one site leaves the ticket of the other alone', async () => {
    const other = {
      tracker: 'jira',
      host: 'other.atlassian.net',
      key: 'PRJ-30',
      ref: 'PRJ-30',
      url: 'https://other.atlassian.net/browse/PRJ-30',
      title: 'Another team’s ticket',
      state: 'Waiting',
      stateCategory: 'todo',
      createdAt: 1,
      updatedAt: 1,
    };
    db.insert(t.workItems)
      .values({ id: '0190a000-0000-7000-8000-00000000000a', ...other })
      .run();
    await read();
    expect(db.select().from(t.workItems).all()).toMatchObject([other]);
    expect(ticket('PRJ-30').workItemId).toBeNull();
  });

  test('one of this site, or of none known yet, takes its title and state over', async () => {
    for (const host of ['example.atlassian.net', null]) {
      db.delete(t.workItems).run();
      db.insert(t.workItems)
        .values({
          id: '0190a000-0000-7000-8000-00000000000b',
          tracker: host ? 'jira' : 'unknown',
          host,
          key: 'PRJ-30',
          ref: 'PRJ-30',
          createdAt: 1,
          updatedAt: 1,
        })
        .run();
      await read();
      expect(db.select().from(t.workItems).all()).toMatchObject([{ state: 'In Progress' }]);
      expect(ticket('PRJ-30').workItemId).toBe('0190a000-0000-7000-8000-00000000000b');
    }
  });
});

describe('the columns', () => {
  test('before the first reading there is nothing, and it says so', () => {
    const { sources: read, tickets, counts, missing } = shown();
    expect(read.map((s) => [s.source, s.readAt, s.problem, s.cut])).toEqual([
      ['github', null, null, null],
      ['jira', null, null, null],
    ]);
    expect([tickets, missing]).toEqual([[], []]);
    expect(counts).toEqual({ todo: 0, work: 0, review: 0, done: 0, waits: 0 });
  });

  test('every ticket of both answers stands in the right one', async () => {
    session('s-csv', '#12');
    session('s-coupons', '#15');
    session('s-receipts', '#9', { archived: true });
    session('s-filter', '#7', { archived: true });
    pull('#15', 'open');
    pull('#9', 'merged');
    pull('#7', 'draft');
    expect(await read()).toBe(true);
    const answer = shown();
    expect(columns(answer)).toEqual({
      'worked:todo': ['#9', '#4'],
      'worked:work': ['#12', '#7'],
      'worked:review': ['#15'],
      'worked:done': ['#11'],
      'own:Imported': ['PRJ-20'],
      'own:Selected': ['PRJ-31'],
      'own:Backlog': ['PRJ-22'],
      'own:In Progress': ['PRJ-30'],
      'own:Code Review': ['PRJ-28'],
      'own:Released': ['PRJ-27'],
    });
    expect(answer.sources).toEqual([
      {
        source: 'github',
        label: 'example/shop on GitHub',
        columnsFrom: 'worked',
        columns: [
          { id: 'worked:todo', name: null, stage: 'todo' },
          { id: 'worked:work', name: null, stage: 'work' },
          { id: 'worked:review', name: null, stage: 'review' },
          { id: 'worked:done', name: null, stage: 'done' },
        ],
        readAt: now,
        problem: null,
        cut: null,
        project: null,
        elsewhere: 0,
        outside: 0,
        need: null,
      },
      {
        source: 'jira',
        label: 'PRJ on example.atlassian.net',
        columnsFrom: 'own',
        columns: [
          { id: 'own:Imported', name: 'Imported', stage: 'todo' },
          { id: 'own:Selected', name: 'Selected', stage: 'todo' },
          { id: 'own:Backlog', name: 'Backlog', stage: 'todo' },
          { id: 'own:In Progress', name: 'In Progress', stage: 'work' },
          { id: 'own:Code Review', name: 'Code Review', stage: 'work' },
          { id: 'own:Released', name: 'Released', stage: 'done' },
        ],
        readAt: now,
        problem: null,
        cut: null,
      },
    ]);
    expect(answer.counts).toEqual({ todo: 5, work: 4, review: 1, done: 2, waits: 0 });
  });

  test('a ticket has what its tracker says of it', async () => {
    await read();
    expect(ticket('#12')).toEqual({
      source: 'github',
      ref: 'github.com/example/shop#12',
      key: '#12',
      title: 'Invoices as CSV',
      url: 'https://github.com/example/shop/issues/12',
      kind: 'Issue',
      labels: ['enhancement', 'billing'],
      column: 'worked:todo',
      workItemId: null,
      session: null,
      moreSessions: 0,
      pullRequest: null,
      morePullRequests: 0,
      waits: false,
      marks: [],
      updatedAt: Date.parse('2026-12-20T09:00:00Z'),
    });
    expect(ticket('PRJ-30')).toMatchObject({
      ref: 'PRJ-30',
      url: 'https://example.atlassian.net/browse/PRJ-30',
      kind: 'Bug',
      labels: [],
      updatedAt: Date.parse('2026-12-20T07:30:00Z'),
    });
    // None of them became a work item: those are for tickets a session has.
    expect(db.select().from(t.workItems).all()).toEqual([]);
  });

  test('a tracker’s own columns keep their places when other tickets change first', async () => {
    await read();
    const before = shown().sources[1]?.columns.map((c) => c.name);
    expect(before).toHaveLength(6);
    const [first, second] = jira.open as { issues: unknown[] }[];
    jira.open = [
      { isLast: true, issues: [...(second?.issues ?? []), ...(first?.issues ?? []).reverse()] },
    ];
    await read();
    expect(shown().sources[1]?.columns.map((c) => c.name)).toEqual(before);
  });
});

describe('what Vitrine knows of a ticket', () => {
  test('its session: the one that waits, else the one that works, else the last active', async () => {
    await read();
    session('s-old', '#12', { ago: 60 * MINUTE });
    session('s-new', '#12', { ago: MINUTE });
    expect(ticket('#12')).toMatchObject({
      session: { id: 's-new' },
      moreSessions: 1,
      waits: false,
    });
    session('s-busy', '#12', { status: 'busy', ago: 30 * MINUTE });
    expect(ticket('#12')).toMatchObject({ session: { id: 's-busy' }, moreSessions: 2 });
    createRecord(db, 's-old', { kind: 'question', text: 'Which columns?' }, 'agent');
    expect(ticket('#12')).toMatchObject({ session: { id: 's-old' }, moreSessions: 2, waits: true });
    expect(shown().counts).toMatchObject({ work: 3, waits: 1 });
    db.sqlite.exec(
      "DELETE FROM work_records; UPDATE sessions SET status = 'waiting' WHERE id = 's-new'",
    );
    expect(ticket('#12')).toMatchObject({ session: { id: 's-new' }, waits: true });
  });

  test('a session that only names it, or is archived, is not on its card', async () => {
    await read();
    session('s-own', '#9', { archived: true });
    session('s-other', '#4');
    const item = db
      .select()
      .from(t.workItems)
      .all()
      .find((w) => w.key === '#9');
    db.insert(t.sessionWorkItems)
      .values({
        sessionId: 's-other',
        workItemId: item?.id ?? '',
        main: false,
        source: 'transcript',
        createdAt: 1,
      })
      .run();
    expect(ticket('#9')).toMatchObject({
      session: null,
      column: 'worked:todo',
      workItemId: item?.id ?? '',
    });
  });

  test('its pull request: an open one, else a draft, else the newest', async () => {
    await read();
    session('s-csv', '#12');
    const merged = pull('#12', 'merged');
    const closed = pull('#12', 'closed');
    expect(ticket('#12')).toMatchObject({ pullRequest: { number: closed }, morePullRequests: 1 });
    const draft = pull('#12', 'draft');
    expect(ticket('#12').pullRequest?.number).toBe(draft);
    const open = pull('#12', 'open');
    pull('#12', 'merged');
    expect(ticket('#12')).toMatchObject({ pullRequest: { number: open }, morePullRequests: 4 });
    expect(merged).toBeLessThan(closed);
  });

  test('an issue a session has by its project’s own key is the same issue', async () => {
    db.sqlite.exec("UPDATE projects SET issue_key_prefix = 'WEB'");
    session('s-csv', 'WEB-12');
    await read();
    expect(ticket('#12')).toMatchObject({ session: { id: 's-csv' }, column: 'worked:work' });
  });

  test('a work item there is takes over the title and the state', async () => {
    session('s-cart', 'PRJ-30');
    await read();
    expect(db.select().from(t.workItems).get()).toMatchObject({
      ref: 'PRJ-30',
      title: 'Cart keeps old prices',
      state: 'In Progress',
      stateCategory: 'in_progress',
      type: 'Bug',
      fetchedAt: now,
    });
    expect(ticket('PRJ-30').workItemId).toBe(db.select().from(t.workItems).get()?.id ?? '');
  });
});

describe('the marks', () => {
  test('closed with a pull request still open, and merged with the ticket still open', async () => {
    await read();
    session('s-totals', '#11', { archived: true });
    pull('#11', 'open');
    session('s-csv', '#12');
    pull('#12', 'merged');
    session('s-cart', 'PRJ-30');
    pull('PRJ-30', 'merged');
    pull('PRJ-30', 'draft');
    expect(ticket('#11')).toMatchObject({ column: 'worked:done', marks: ['closed-pull-open'] });
    expect(ticket('#12')).toMatchObject({ column: 'worked:work', marks: ['merged-ticket-open'] });
    expect(ticket('PRJ-30').marks).toEqual([]);
  });

  test('in work with nothing done for three days; never one that waits, works or has no session', async () => {
    await read();
    const late = { ago: 3 * DAY + MINUTE };
    session('s-csv', '#12', late);
    session('s-cart', 'PRJ-30', late);
    expect([ticket('#12').marks, ticket('PRJ-30').marks]).toEqual([['quiet'], ['quiet']]);
    expect(ticket('PRJ-28').marks).toEqual([]);
    session('s-new', '#12', { ago: 2 * DAY });
    expect(ticket('#12').marks).toEqual([]);
    session('s-cart', 'PRJ-30', { ...late, status: 'busy' });
    expect(ticket('PRJ-30').marks).toEqual([]);
    session('s-cart', 'PRJ-30', late);
    createRecord(db, 's-cart', { kind: 'question', text: 'Which prices?' }, 'agent');
    expect(ticket('PRJ-30')).toMatchObject({ waits: true, marks: [] });
  });
});

describe('what is kept', () => {
  test('a source that fails keeps its tickets and says why; the other goes on', async () => {
    await read();
    const readAt = now;
    github.open = [json({ message: 'Bad credentials' }, 401)];
    jira.open = [recorded('jira-open-2')];
    expect(await read()).toBe(true);
    const answer = shown();
    expect(answer.sources[0]).toMatchObject({
      readAt,
      problem: 'GitHub did not accept the login (HTTP 401): run gh auth login where Vitrine runs.',
    });
    expect(columns(answer)['worked:todo']).toEqual(['#12', '#15', '#9', '#7', '#4']);
    expect(answer.sources[1]).toMatchObject({ readAt: now, problem: null });
    expect(columns(answer).gone).toEqual(['PRJ-31', 'PRJ-30', 'PRJ-28']);
    // The same failure again is no news for the pages; working again is.
    expect(await read()).toBe(false);
    github.open = [recorded('github-open-1'), recorded('github-open-2')];
    expect(await read()).toBe(true);
    expect(shown().sources[0]).toMatchObject({ readAt: now, problem: null });
  });

  test('a part of an answer is a failure, whatever it has', async () => {
    await read();
    github.open = [recorded('github-partial')];
    await read();
    expect(shown().sources[0]?.problem).toBe(
      'GitHub did not give all of it: Something went wrong while executing your query. Please include `0A1B:2C3D` when reporting this issue.',
    );
    expect(columns().gone).toBeUndefined();
    github.open = [recorded('github-not-found')];
    await read();
    expect(shown().sources[0]?.problem).toContain('Could not resolve to a Repository');
    jira.open = [json(recorded('jira-refused'), 400)];
    await read();
    expect(shown().sources[1]?.problem).toBe(
      "Jira refused the search: Field 'assigne' does not exist or you do not have permission to view it.",
    );
    expect(shown().tickets).toHaveLength(12);
  });

  test('a second page that fails is a failure of it all', async () => {
    await read();
    github.open = [recorded('github-open-1'), json({ message: 'Server Error' }, 502)];
    await read();
    expect(shown().sources[0]?.problem).toBe('GitHub answered HTTP 502: Server Error.');
    expect(columns()['worked:todo']).toHaveLength(5);
  });

  test('no login is said in words, and nothing is asked', async () => {
    const without = reader([SITE], { ...credentials, github: () => null });
    await read(0, without);
    expect(asked.github).toEqual([]);
    expect(shown(without).sources[0]?.problem).toBe(
      'GitHub is not logged in on this machine for github.com: connect it in Settings, Connections.',
    );
  });

  test('missing from a full answer, an open one is gone for a week, a finished one is no more', async () => {
    await read();
    github.open = [recorded('github-open-2')];
    (
      github.open[0] as { data: { repository: { issues: { totalCount: number } } } }
    ).data.repository.issues.totalCount = 2;
    github.closed = [
      { data: { repository: { issues: { totalCount: 0, pageInfo: {}, nodes: [] } } } },
    ];
    await read();
    expect(columns().gone).toEqual(['#12', '#15', '#9']);
    expect(shown().sources[0]?.columns.at(-1)).toEqual({ id: 'gone', name: null, stage: 'gone' });
    expect(columns()['worked:done']).toBeUndefined();
    expect(shown().counts).toMatchObject({ todo: 5 });
    // Back again, it is where it was.
    github.open = [recorded('github-open-1'), recorded('github-open-2')];
    await read();
    expect(columns().gone).toBeUndefined();
    github.open = [recorded('github-open-2')];
    (
      github.open[0] as { data: { repository: { issues: { totalCount: number } } } }
    ).data.repository.issues.totalCount = 2;
    await read();
    await read(6 * DAY);
    expect(columns().gone).toEqual(['#12', '#15', '#9']);
    await read(DAY + MINUTE);
    expect(columns().gone).toBeUndefined();
    expect(db.sqlite.query("SELECT count(*) n FROM board_tickets WHERE key = '#12'").get()).toEqual(
      { n: 0 },
    );
  });

  test('not read for longer than a finished one stays, a missing one may have been finished', async () => {
    await read();
    expect(columns()['worked:todo']).toHaveLength(5);
    github.open = [
      { data: { repository: { issues: { totalCount: 0, pageInfo: {}, nodes: [] } } } },
    ];
    await read(15 * DAY);
    expect(columns().gone).toBeUndefined();
  });

  test('a cut answer marks nothing as gone', async () => {
    await read();
    const many = (from: number, next: string | null) => ({
      data: {
        repository: {
          issues: {
            totalCount: 812,
            pageInfo: { hasNextPage: next !== null, endCursor: next },
            nodes: Array.from({ length: 100 }, (_, i) => ({
              number: from + i,
              title: `Issue ${from + i}`,
              state: 'OPEN',
              url: `https://github.com/example/shop/issues/${from + i}`,
              updatedAt: '2026-12-20T09:00:00Z',
              closedAt: null,
              labels: { nodes: [] },
            })),
          },
        },
      },
    });
    github.open = [many(1000, 'a'), many(1100, 'b'), many(1200, 'c'), many(1300, 'd')];
    await read();
    expect(asked.github.filter((a) => a.query.includes('OPEN'))).toHaveLength(3);
    const answer = shown();
    expect(answer.sources[0]?.cut).toEqual({ limit: 300, total: 812 });
    expect(columns(answer).gone).toBeUndefined();
    expect(columns(answer)['worked:todo']).toHaveLength(300);
  });

  test('fewer than the tracker counts is no full answer either', async () => {
    await read();
    github.open = [recorded('github-open-2')];
    await read();
    expect(columns()['worked:todo']).toEqual(['#7', '#4']);
    expect(columns().gone).toBeUndefined();
    expect(shown().sources[0]?.cut).toBeNull();
  });

  test('a ticket removed in Vitrine does not come back with a reading', async () => {
    db.sqlite.exec(
      `INSERT INTO removed_work_items (ref, key, tracker, removed_at)
         VALUES ('github.com/Example/Shop#12', '#12', 'github', 1), ('PRJ-30', 'PRJ-30', 'jira', 1),
                ('WEB-15', 'WEB-15', 'github', 1);
       UPDATE projects SET issue_key_prefix = 'WEB'`,
    );
    await read();
    const keys = shown().tickets.map((x) => x.key);
    for (const key of ['#12', '#15', 'PRJ-30']) expect(keys).not.toContain(key);
    expect(keys).toContain('#9');
  });

  test('another scope starts anew', async () => {
    await read();
    sources({ jiraProject: 'OPS' });
    expect(shown().sources[1]).toMatchObject({
      label: 'OPS on example.atlassian.net',
      readAt: null,
    });
    expect(columns()['own:Selected']).toBeUndefined();
    jira.open = [recorded('jira-open-2')];
    await read();
    expect(columns()['own:Backlog']).toEqual(['PRJ-22']);
    expect(columns().gone).toBeUndefined();
  });

  test('a reading that brings nothing new changes no ticket and tells nobody', async () => {
    expect(await read()).toBe(true);
    expect(await read()).toBe(false);
    expect(shown().sources.map((s) => s.readAt)).toEqual([now, now]);
  });
});

describe('how often the trackers are asked', () => {
  const counted = () => [asked.github.length, asked.jira.length];
  const ask = (wants: { now?: boolean } = {}) => board.read(db, SHOP, planOf(), wants);

  test('two at once make one reading', async () => {
    const [a, b] = await Promise.all([ask(), ask({ now: true })]);
    expect([a, b]).toEqual([true, true]);
    expect(counted()).toEqual([3, 3]);
  });

  test('within 20 seconds only Refresh reads again, and that not within 5', async () => {
    await ask();
    now += 4000;
    await ask({ now: true });
    now += 15_000;
    await ask();
    expect(counted()).toEqual([3, 3]);
    github.open.push(...github.open);
    github.closed.push(...github.closed);
    jira.open.push(...jira.open);
    jira.done.push(...jira.done);
    await ask({ now: true });
    expect(counted()).toEqual([6, 6]);
    now += 20_000;
    await ask();
    expect(asked.github.length).toBeGreaterThan(6);
  });

  test('one that failed is asked again sooner, alone, yet not within 5 seconds', async () => {
    jira.open = [json({ errorMessages: ['Internal server error'] }, 500)];
    await ask();
    now += 4000;
    await ask();
    expect(counted()).toEqual([3, 1]);
    now += 2000;
    await ask();
    expect(counted()).toEqual([3, 2]);
  });
});

describe('without a source', () => {
  test('it says why for each', () => {
    sources({ github: false, jira: false });
    expect(shown()).toMatchObject({
      sources: [],
      tickets: [],
      missing: [
        'GitHub is turned off in the project’s Ticket sources.',
        'Jira is turned off in the project’s Ticket sources.',
      ],
    });
    db.sqlite.exec('UPDATE projects SET forge = NULL, repo_path = NULL, forge_host = NULL');
    sources({});
    expect(shown(reader([])).missing).toEqual([
      'Its folder has no GitHub remote (origin).',
      'No Jira site is connected: connect one in Settings, Connections.',
    ]);
  });
});

describe('the routes', () => {
  const GET = `/api/projects/${SHOP}/tickets`;
  const POST = `${GET}/read`;
  let told = 0;
  const app = () => {
    told = 0;
    const made = new Hono();
    ticketBoardRoutes(made, db, { reader: board, notify: () => told++ });
    return made;
  };
  const post = (body?: string, path = POST): [string, RequestInit] => [
    path,
    { method: 'POST', ...(body === undefined ? {} : { body }) },
  ];

  test('GET answers what is kept, asks nobody and writes nothing', async () => {
    await read(0);
    asked = { github: [], jira: [] };
    const version = storeVersion(db);
    const res = await app().request(GET);
    expect(res.status).toBe(200);
    const answer = (await res.json()) as TicketBoardResponse;
    expect(answer.project).toMatchObject({ id: SHOP, name: 'shop' });
    expect(answer.tickets).toHaveLength(12);
    expect([asked.github, asked.jira]).toEqual([[], []]);
    expect(storeVersion(db)).toBe(version);
  });

  test('POST reads, answers the same shape, and tells the pages only of something new', async () => {
    const made = app();
    const res = await made.request(...post());
    expect(res.status).toBe(200);
    expect(((await res.json()) as TicketBoardResponse).tickets).toHaveLength(12);
    expect(told).toBe(1);
    await made.request(...post('{}'));
    expect([told, asked.github.length]).toEqual([1, 3]);
    now += 6000;
    asked = { github: [], jira: [] };
    await made.request(...post('{"now":true}'));
    expect([told, asked.github.length]).toEqual([1, 3]);
  });

  test('no such project is 404 on both, and asks nobody', async () => {
    const made = app();
    const none = '/api/projects/nowhere/tickets';
    for (const res of [
      await made.request(none),
      await made.request(...post('{}', `${none}/read`)),
    ]) {
      expect([res.status, await res.json()]).toEqual([404, { error: 'no such project' }]);
    }
    expect([asked.github, asked.jira, told]).toEqual([[], [], 0]);
  });

  test('a body that is something else is 400, and asks nobody', async () => {
    const made = app();
    for (const body of ['not json', '[]', 'null', '{"now":"yes"}', '{"all":true}']) {
      const res = await made.request(...post(body));
      expect([body, res.status, await res.json()]).toEqual([
        body,
        400,
        { error: 'expected { now?: boolean }' },
      ]);
    }
    expect([asked.github, asked.jira]).toEqual([[], []]);
  });

  test('a Claude Code session may read it and is refused a reading, in words', async () => {
    const guarded = new Hono();
    ownerOnlyRoutes(guarded, async () => ({ sessionId: 's-1', cwd: null, pid: 1 }));
    ticketBoardRoutes(guarded, db, { reader: board, notify: () => told++ });
    const at = (path: string, init?: RequestInit) =>
      guarded.fetch(new Request(`http://localhost${path}`, init), LOOPBACK);
    expect((await at(GET)).status).toBe(200);
    const res = await at(...post('{}'));
    expect([res.status, await res.json()]).toEqual([403, { error: NO_SESSION_ASKS_TRACKERS }]);
    expect([asked.github, asked.jira]).toEqual([[], []]);
    // New session's search asks the trackers too; the project's own tickets are the store's.
    const start = '/api/hosted-sessions/start/:project/tickets';
    expect(sessionRefusal('GET', `${start}/search`)).toBe(NO_SESSION_ASKS_TRACKERS);
    expect(sessionRefusal('GET', start)).toBeNull();
  });

  test('a paired device and a linked computer may do neither', () => {
    expect([macOnlyRoute('GET', GET), macOnlyRoute('POST', POST)]).toEqual([true, true]);
    const levels: ComputerLevel[] = ['look', 'work', 'host'];
    for (const level of levels) {
      for (const may of [relayMay, computerMay]) {
        expect([may(level, 'GET', GET), may(level, 'POST', POST)]).toEqual([false, false]);
      }
    }
  });
});
