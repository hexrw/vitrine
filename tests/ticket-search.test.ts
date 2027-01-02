// The Ticket field's search: each provider against its fake (GitHub's GraphQL answers, a small
// Jira server on this machine), what a project searches by default and as set, and that one
// source's trouble comes back in words without stopping the other; and the same two sources read for
// the board of a project's tickets (docs/tickets-board.md; tests/ticket-board.test.ts has the rest).
// Nothing reaches the network.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import type { Credentials, JiraCredential } from '../src/core/providers/credentials.ts';
import { githubQuery } from '../src/core/providers/github-search.ts';
import { jiraJql, jiraKey, jiraWords } from '../src/core/providers/jira-search.ts';
import * as t from '../src/core/schema.ts';
import { TicketSearch } from '../src/core/ticket-search.ts';
import { parseSources, saveSources, sourcePlan } from '../src/core/ticket-sources.ts';
import { ticketBoard } from '../src/core/tickets/board.ts';
import { TicketReader } from '../src/core/tickets/read.ts';
import { STUB_TOKEN, stubGitHub } from './github-stub.ts';
import { type FakeJira, startFakeJira } from './jira-stub.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-tickets-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');

const JIRA_TOKEN = 'ATATT3xFfGF0_fakeTokenForTests_0123456789abcdef';
const EMAIL = 'me@example.com';
const SHOP = '0190a000-0000-7000-8000-000000000001';
const NOTES = '0190a000-0000-7000-8000-000000000002';

let db: Db;
let jira: FakeJira;
let site: JiraCredential;

const github = stubGitHub({
  login: 'me',
  repositories: [],
  issues: [
    { owner: 'example', name: 'shop', number: 12, title: 'Invoices as CSV', updatedHoursAgo: 2 },
    {
      owner: 'example',
      name: 'shop',
      number: 7,
      title: 'Export invoices faster',
      pull: true,
      state: 'MERGED',
      updatedHoursAgo: 1,
    },
    { owner: 'example', name: 'shop', number: 3, title: 'Coupons vanish', state: 'CLOSED' },
    { owner: 'example', name: 'other', number: 4, title: 'Invoices elsewhere' },
  ],
});
const githubLogin: Credentials = {
  github: (host) => (host === 'github.com' ? { token: STUB_TOKEN, source: 'gh' } : null),
  gitlab: () => null,
  jira: () => null,
};

const search = (options: { sites?: JiraCredential[]; timeoutMs?: number; login?: boolean } = {}) =>
  new TicketSearch({
    credentials: options.login === false ? { ...githubLogin, github: () => null } : githubLogin,
    githubFetch: github.fetch,
    jiraSites: () => options.sites ?? [site],
    ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
  });

const workItem = (
  n: number,
  key: string,
  tracker: string,
  host: string | null,
  project: string,
) => ({
  id: `0190a000-0000-7000-8000-0000000001${String(n).padStart(2, '0')}`,
  ref: key,
  tracker,
  host,
  scope: null,
  key,
  number: null,
  url: null,
  projectId: project,
  title: null,
  state: null,
  stateCategory: null,
  type: null,
  fetchedAt: null,
  createdAt: 1,
  updatedAt: 1,
});

beforeAll(() => {
  db = open();
  jira = startFakeJira({
    email: EMAIL,
    token: JIRA_TOKEN,
    issues: [
      {
        key: 'PRJ-1',
        summary: 'Login page times out',
        status: 'In Progress',
        category: 'indeterminate',
        updatedHoursAgo: 3,
      },
      { key: 'PRJ-2', summary: 'Export invoices', status: 'Done', category: 'done', type: 'Bug' },
      { key: 'PRJ-3', summary: 'Login with a passkey', updatedHoursAgo: 1 },
      { key: 'OPS-9', summary: 'Login alerts' },
    ],
  });
  site = {
    base: jira.url,
    host: jira.host,
    email: EMAIL,
    token: JIRA_TOKEN,
    source: 'settings',
  };
  db.insert(t.projects)
    .values([
      {
        id: SHOP,
        name: 'shop',
        forge: 'github',
        forgeHost: 'github.com',
        repoPath: 'example/shop',
        remoteUrl: 'https://github.com/example/shop.git',
        createdAt: 1,
        updatedAt: 1,
        // WEB-12 is the repository's own issue #12: not a Jira project.
        issueKeyPrefix: 'WEB',
        issueKeyBy: 'owner',
      },
      { id: NOTES, name: 'notes', createdAt: 1, updatedAt: 1 },
    ])
    .run();
  db.insert(t.workItems)
    .values([
      workItem(1, 'PRJ-1', 'jira', jira.host, SHOP),
      workItem(2, 'PRJ-2', 'unknown', null, SHOP),
      workItem(3, 'WEB-12', 'unknown', null, SHOP),
      workItem(4, 'WEB-13', 'unknown', null, SHOP),
      workItem(5, 'WEB-14', 'unknown', null, SHOP),
      workItem(6, 'ENG-4', 'linear', 'linear.app', SHOP),
      workItem(7, 'ENG-5', 'linear', 'linear.app', SHOP),
      workItem(8, 'ENG-6', 'linear', 'linear.app', SHOP),
    ])
    .run();
});

afterAll(() => {
  jira.stop();
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

describe("a project's ticket sources", () => {
  test('a GitHub remote gives GitHub; the keys its tickets share suggest the Jira project, not Linear’s or the repository’s own', () => {
    const plan = sourcePlan(db, SHOP, [site]);
    expect(plan?.view.suggested).toEqual({
      githubRepo: 'example/shop',
      jiraProject: 'PRJ',
      jiraSites: [jira.host],
      jiraSiteNamed: jira.host,
      githubHost: 'github.com',
      gitlabHost: null,
      githubProjects: [],
    });
    expect(plan?.view.sources).toEqual([
      {
        source: 'github',
        on: true,
        set: false,
        label: 'example/shop on GitHub',
        problem: null,
        account: null,
        reason: null,
        connect: null,
      },
      {
        source: 'jira',
        on: true,
        set: false,
        label: `PRJ on ${jira.host}`,
        problem: null,
        account: null,
        reason: null,
        connect: null,
      },
    ]);
  });

  test('no Jira site connected: Jira stays off and says where to connect one; no remote: GitHub says so', () => {
    expect(sourcePlan(db, SHOP, [])?.view.sources[1]).toMatchObject({
      on: false,
      problem: 'No Jira site is connected: connect one in Settings, Connections.',
    });
    const notes = sourcePlan(db, NOTES, [site])?.view.sources;
    expect(notes?.[0]).toMatchObject({
      on: false,
      problem: 'Its folder has no GitHub remote (origin).',
    });
    expect(notes?.[1]).toMatchObject({
      on: false,
      problem: 'No Jira project key is known for it: set one in its Ticket sources.',
    });
    expect(sourcePlan(db, 'no-such-project', [site])).toBeNull();
  });

  test('what the owner set wins, and a value that is not one is refused', () => {
    expect(parseSources({ github: 'yes' })).toBe('github and jira are true, false or null.');
    expect(parseSources({ jiraProject: '12-AB' })).toMatch(/A Jira project key is a letter/);
    const set = parseSources({ github: false, jira: true, jiraProject: 'ops', jiraJql: '' });
    expect(set).toEqual({
      github: false,
      jira: true,
      jiraSite: null,
      jiraProject: 'OPS',
      jiraJql: null,
      githubProject: null,
      gitlab: null,
    });
    if (typeof set === 'string') throw new Error(set);
    saveSources(db, SHOP, set);
    const plan = sourcePlan(db, SHOP, [site]);
    expect(plan?.view.sources.map((s) => [s.source, s.on, s.set, s.label])).toEqual([
      ['github', false, true, 'example/shop on GitHub'],
      ['jira', true, true, `OPS on ${jira.host}`],
    ]);
    saveSources(db, SHOP, {
      github: null,
      jira: null,
      jiraSite: null,
      jiraProject: null,
      jiraJql: null,
    });
    expect(sourcePlan(db, SHOP, [site])?.view.sources.every((s) => s.on && !s.set)).toBe(true);
  });
});

describe('the GitHub provider', () => {
  test('words search the repository’s issues and pull requests, the most recently updated first', async () => {
    github.requests.length = 0;
    const answer = await search().search(db, SHOP, 'github', 'invoices');
    expect(answer).toMatchObject({
      source: 'github',
      label: 'example/shop on GitHub',
      problem: null,
    });
    expect(answer?.hits.map((h) => [h.key, h.title, h.state, h.stateCategory, h.kind])).toEqual([
      ['#7', 'Export invoices faster', 'merged', 'done', 'Pull request'],
      ['#12', 'Invoices as CSV', 'open', 'todo', 'Issue'],
    ]);
    expect(answer?.hits[1]?.url).toBe('https://github.com/example/shop/issues/12');
    expect(answer?.hits[1]?.updatedAt).toBeGreaterThan(0);
    expect(github.requests.map((r) => [r.url, r.token])).toEqual([
      ['https://api.github.com/graphql', true],
    ]);
    expect(JSON.stringify(answer)).not.toContain(STUB_TOKEN);
  });

  test('the search sent stays in the repository; no words: the open ones', () => {
    expect(githubQuery('example/shop', '')).toBe('repo:example/shop is:open sort:updated-desc');
    expect(githubQuery('example/shop', 'repo:other/x org:y csv  export')).toBe(
      'repo:example/shop csv export sort:updated-desc',
    );
  });

  test('a number typed (#12, 12) is that issue; one the repository does not have is no hit', async () => {
    const one = await search().search(db, SHOP, 'github', '#12');
    expect(one?.hits.map((h) => h.key)).toEqual(['#12']);
    expect((await search().search(db, SHOP, 'github', '404'))?.hits).toEqual([]);
    expect(github.requests.at(-1)?.query).toContain('issueOrPullRequest(number: $number)');
  });

  test('no login on this machine: said in words, with what to run', async () => {
    expect(await search({ login: false }).search(db, SHOP, 'github', 'csv')).toEqual({
      source: 'github',
      label: null,
      hits: [],
      problem: 'GitHub is not logged in on this machine: run gh auth login where Vitrine runs.',
    });
  });
});

describe('the Jira provider', () => {
  test('words search the project as JQL with the site’s login, the most recently updated first', async () => {
    jira.requests.length = 0;
    const answer = await search().search(db, SHOP, 'jira', 'login');
    expect(answer).toMatchObject({ source: 'jira', label: `PRJ on ${jira.host}`, problem: null });
    expect(answer?.hits.map((h) => [h.key, h.title, h.state, h.stateCategory, h.kind])).toEqual([
      ['PRJ-3', 'Login with a passkey', 'To Do', 'todo', 'Story'],
      ['PRJ-1', 'Login page times out', 'In Progress', 'in_progress', 'Story'],
    ]);
    expect(answer?.hits[0]?.url).toBe(`${jira.url}/browse/PRJ-3`);
    expect(answer?.hits[0]?.updatedAt).toBeGreaterThan(Date.now() - 2 * 3_600_000);
    expect(jira.requests.map((r) => [r.path, r.jql, r.login])).toEqual([
      ['/rest/api/3/search/jql', 'project = "PRJ" AND text ~ "login*" ORDER BY updated DESC', true],
    ]);
  });

  test('a key typed, or a number with the project key, is that one issue; one Jira lacks is no hit and no problem', async () => {
    jira.requests.length = 0;
    expect((await search().search(db, SHOP, 'jira', 'prj-2'))?.hits).toMatchObject([
      { key: 'PRJ-2', title: 'Export invoices', state: 'Done', stateCategory: 'done', kind: 'Bug' },
    ]);
    expect(await search().search(db, SHOP, 'jira', '40')).toMatchObject({
      hits: [],
      problem: null,
    });
    expect(jira.requests.map((r) => r.path)).toEqual([
      '/rest/api/3/issue/PRJ-2',
      '/rest/api/3/issue/PRJ-40',
    ]);
  });

  test('nothing typed: the project’s unfinished issues', async () => {
    const answer = await search().search(db, SHOP, 'jira', '  ');
    expect(answer?.hits.map((h) => h.key)).toEqual(['PRJ-3', 'PRJ-1']);
    expect(jira.requests.at(-1)?.jql).toBe(
      'project = "PRJ" AND statusCategory != Done ORDER BY updated DESC',
    );
  });

  test('a login Jira refuses says to test the connection, and no answer carries the token', async () => {
    jira.fail = '401';
    try {
      const answer = await search().search(db, SHOP, 'jira', 'login');
      expect(answer).toEqual({
        source: 'jira',
        label: `PRJ on ${jira.host}`,
        hits: [],
        problem: `Jira did not accept the login for ${jira.host} (HTTP 401): test the connection in Settings.`,
      });
      expect(JSON.stringify(answer)).not.toContain(JIRA_TOKEN);
    } finally {
      jira.fail = null;
    }
  });

  test('a site that does not answer in time says so, and the search ends', async () => {
    jira.fail = 'slow';
    jira.slowMs = 1500;
    try {
      const started = Date.now();
      const answer = await search({ timeoutMs: 200 }).search(db, SHOP, 'jira', 'login');
      expect(answer?.problem).toBe(`${jira.host} did not answer in time.`);
      expect(Date.now() - started).toBeLessThan(1200);
    } finally {
      jira.fail = null;
    }
  });

  test('a search cancelled (typed further) stops its request', async () => {
    jira.fail = 'slow';
    jira.slowMs = 1500;
    try {
      const cancel = new AbortController();
      const started = Date.now();
      const asked = search().search(db, SHOP, 'jira', 'login', cancel.signal);
      setTimeout(() => cancel.abort(), 50);
      await asked;
      expect(Date.now() - started).toBeLessThan(1000);
    } finally {
      jira.fail = null;
    }
  });

  test('JQL: a filter is searched in place of the project key, its own order left out; words lose Jira’s operators', () => {
    expect(jiraJql({ project: 'PRJ', jql: 'labels = web ORDER BY rank' }, 'fix "csv"')).toBe(
      '(labels = web) AND text ~ "fix csv*" ORDER BY updated DESC',
    );
    expect(jiraJql({ project: null, jql: null }, 'a+b (c)')).toBe(
      'text ~ "a b c" ORDER BY updated DESC',
    );
    expect(jiraWords('-login? "page"')).toBe('login page*');
    expect(jiraKey('prj-12', null)).toBe('PRJ-12');
    expect(jiraKey('#12', 'OPS')).toBe('OPS-12');
    expect(jiraKey('12', null)).toBeNull();
  });
});

describe('the search layer', () => {
  test('a source the project does not search answers why, with no hits; GitHub still answers', async () => {
    const both = search({ sites: [] });
    expect(await both.search(db, SHOP, 'jira', 'login')).toEqual({
      source: 'jira',
      label: null,
      hits: [],
      problem: 'No Jira site is connected: connect one in Settings, Connections.',
    });
    expect((await both.search(db, SHOP, 'github', 'csv'))?.hits.map((h) => h.key)).toEqual(['#12']);
    // Jira, on Automatic with no site, is listed off with why; GitHub is searched.
    expect(both.sources(db, SHOP)?.map((s) => [s.source, s.on, s.problem])).toEqual([
      ['github', true, null],
      ['jira', false, 'No Jira site is connected: connect one in Settings, Connections.'],
    ]);
    expect(await both.search(db, 'no-such-project', 'github', 'csv')).toBeNull();
  });

  test('a source failing on the provider’s side is a problem in words, the other source unaffected', async () => {
    const layer = search();
    const [broken, fine] = await Promise.all([
      layer.search(db, SHOP, 'jira', 'boom'),
      layer.search(db, SHOP, 'github', 'invoices'),
    ]);
    expect(broken?.problem).toBe(`Jira at ${jira.host} had a problem (HTTP 500).`);
    expect(fine?.hits.length).toBe(2);
  });
});

describe('the board of a project’s tickets, read from both sources', () => {
  /** In hours, as the stubs count. */
  const DAY = 24;
  let at = Date.now();
  let tracker: FakeJira;
  // 120 open issues: two pages of GitHub's hundred.
  const repository = stubGitHub({
    login: 'me',
    repositories: [],
    now: at,
    issues: [
      ...Array.from({ length: 120 }, (_, i) => ({
        owner: 'example',
        name: 'shop',
        number: 100 + i,
        title: `Open issue ${i}`,
        updatedHoursAgo: 1 + i,
        labels: i === 0 ? ['bug', 'export'] : [],
      })),
      {
        owner: 'example',
        name: 'shop',
        number: 7,
        title: 'A pull request',
        pull: true,
        updatedHoursAgo: 1,
      },
      {
        owner: 'example',
        name: 'shop',
        number: 20,
        title: 'Closed this week',
        state: 'CLOSED',
        updatedHoursAgo: 2 * DAY,
      },
      {
        owner: 'example',
        name: 'shop',
        number: 21,
        title: 'Closed long ago, commented on today',
        state: 'CLOSED',
        updatedHoursAgo: 3,
        closedHoursAgo: 40 * DAY,
      },
    ],
  });
  const reader = new TicketReader({
    credentials: githubLogin,
    githubFetch: repository.fetch,
    jiraSites: () => [{ ...site, base: tracker.url, host: tracker.host }],
    now: () => at,
  });

  /** Reads what is due and answers the board; a minute later each time, so that all is due. */
  async function read() {
    at += 60_000;
    const plan = reader.plan(db, SHOP);
    if (!plan) throw new Error('no plan');
    await reader.read(db, SHOP, plan);
    const board = ticketBoard(db, SHOP, plan, at);
    if (!board) throw new Error('no board');
    return board;
  }
  const keys = (board: Awaited<ReturnType<typeof read>>, source: string, column: string) =>
    board.tickets.filter((x) => x.source === source && x.column === column).map((x) => x.key);
  const problems = (board: Awaited<ReturnType<typeof read>>) =>
    board.sources.map((s) => [s.source, s.problem]);

  beforeAll(() => {
    tracker = startFakeJira({
      email: EMAIL,
      token: JIRA_TOKEN,
      now: at,
      issues: [
        ...[1, 2, 3, 4, 5].map((n) => ({
          key: `PRJ-${n}`,
          summary: `Story ${n}`,
          updatedHoursAgo: n,
        })),
        {
          key: 'PRJ-6',
          summary: 'In review',
          status: 'Code review',
          category: 'indeterminate' as const,
        },
        {
          key: 'PRJ-7',
          summary: 'Finished this week',
          status: 'Done',
          category: 'done' as const,
          categoryHoursAgo: 3 * DAY,
        },
        {
          key: 'PRJ-8',
          summary: 'Finished long ago, commented on today',
          status: 'Done',
          category: 'done' as const,
          updatedHoursAgo: 2,
          categoryHoursAgo: 30 * DAY,
        },
        { key: 'OPS-9', summary: 'Another project’s' },
      ],
    });
    // Fewer a page than asked for, as Jira may.
    tracker.pageMax = 2;
  });
  afterAll(() => tracker.stop());

  test('every page of both is read, and what was finished long ago is left out', async () => {
    const board = await read();
    expect(problems(board)).toEqual([
      ['github', null],
      ['jira', null],
    ]);
    expect(keys(board, 'github', 'worked:todo')).toEqual(
      Array.from({ length: 120 }, (_, i) => `#${100 + i}`),
    );
    expect(keys(board, 'github', 'worked:done')).toEqual(['#20']);
    expect(board.tickets.find((x) => x.key === '#100')?.labels).toEqual(['bug', 'export']);
    expect(keys(board, 'jira', 'own:To Do')).toEqual(['PRJ-1', 'PRJ-2', 'PRJ-3', 'PRJ-4', 'PRJ-5']);
    expect(keys(board, 'jira', 'own:Code review')).toEqual(['PRJ-6']);
    expect(keys(board, 'jira', 'own:Done')).toEqual(['PRJ-7']);
    expect(board.sources.map((s) => s.cut)).toEqual([null, null]);
    // Six open ones at two a page, then one page of the finished.
    expect(tracker.requests.map((r) => [r.jql, r.login])).toEqual([
      ...Array(3).fill(['project = "PRJ" AND statusCategory != Done ORDER BY updated DESC', true]),
      [
        'project = "PRJ" AND statusCategory = Done AND statusCategoryChangedDate >= -14d ORDER BY updated DESC',
        true,
      ],
    ]);
    // Whether a GitHub Project is linked, two pages of the open issues, and the closed.
    expect(repository.requests.length).toBe(4);
    expect(JSON.stringify(board)).not.toContain(JIRA_TOKEN);
  });

  test('a source that fails keeps its tickets and says why; the other is read', async () => {
    const before = await read();
    tracker.fail = '500';
    try {
      const board = await read();
      expect(problems(board)).toEqual([
        ['github', null],
        ['jira', `Jira at ${tracker.host} had a problem (HTTP 500).`],
      ]);
      expect(board.tickets).toEqual(before.tickets);
      const [github, jiraSource] = board.sources;
      expect((github?.readAt ?? 0) - (jiraSource?.readAt ?? 0)).toBe(60_000);
    } finally {
      tracker.fail = null;
    }
    expect(problems(await read())).toEqual([
      ['github', null],
      ['jira', null],
    ]);
  });

  test('GitHub’s data with an error beside it is a failure: nothing is gone by it', async () => {
    for (const fail of ['401', '500', 'partial'] as const) {
      repository.fail = fail;
      try {
        const board = await read();
        expect(board.sources[0]?.problem).toMatch(/GitHub/);
        expect(board.sources[1]?.problem).toBeNull();
        expect(keys(board, 'github', 'worked:todo').length).toBe(120);
        expect(board.tickets.some((x) => x.column === 'gone')).toBe(false);
        expect(JSON.stringify(board)).not.toContain(STUB_TOKEN);
      } finally {
        repository.fail = null;
      }
    }
  });

  test('read a moment ago, neither is asked again', async () => {
    await read();
    const asked = [tracker.requests.length, repository.requests.length];
    at += 10_000;
    const plan = reader.plan(db, SHOP);
    if (!plan) throw new Error('no plan');
    expect(await reader.read(db, SHOP, plan)).toBe(false);
    expect([tracker.requests.length, repository.requests.length]).toEqual(asked);
  });
});
