// GitLab's issues on a project's tickets board and in the Ticket field (docs/tickets-board.md;
// src/core/providers/gitlab-issues.ts): what is asked, the columns worked out, what is cut or gone,
// and a login or a project that is not there. The answers are those of tests/fixtures/tickets;
// nothing reaches the network.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import { HOST } from '../src/core/paths.ts';
import type { Credentials } from '../src/core/providers/credentials.ts';
import type { FetchLike } from '../src/core/providers/http.ts';
import * as t from '../src/core/schema.ts';
import { ensureSession, setSession } from '../src/core/store.ts';
import { TicketSearch } from '../src/core/ticket-search.ts';
import { AUTOMATIC, saveSources, sourcePlan } from '../src/core/ticket-sources.ts';
import { ticketBoard } from '../src/core/tickets/board.ts';
import { TicketReader } from '../src/core/tickets/read.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-ticket-gitlab-')));
process.env.VITRINE_HOME = join(root, 'data');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
const db = open();
afterAll(() => {
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

const SHOP = '0190a000-0000-7000-8000-000000000001';
const FOLDER = '/srv/work/shop';
const THEN = Date.parse('2026-12-20T12:00:00Z');
const MINUTE = 60_000;
const TOKEN = 'glpat-recordedTokenForTests01';
const ISSUES = '/api/v4/projects/example%2Fweb%2Fshop/issues';

const recorded = (name: string): Record<string, unknown>[] =>
  JSON.parse(readFileSync(join(import.meta.dir, 'fixtures/tickets', `${name}.json`), 'utf8'));
/** A page of issues as GitLab sends it. */
const page = (body: unknown, { total = '', next = '', status = 200 } = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'x-total': total, 'x-next-page': next },
  });

let answer: (url: URL) => Response;
let asked: URL[];
let now = THEN;
const gitlabFetch: FetchLike = async (address, init) => {
  const url = new URL(address);
  expect([init.method, url.origin, init.redirect]).toEqual([
    'GET',
    'https://gitlab.example.com',
    'manual',
  ]);
  expect(new Headers(init.headers).get('private-token')).toBe(TOKEN);
  asked.push(url);
  return answer(url);
};
const credentials: Credentials = {
  github: () => null,
  gitlab: (host) =>
    host === 'gitlab.example.com'
      ? { token: TOKEN, source: 'settings', api: 'https://gitlab.example.com/api/v4' }
      : null,
  jira: () => null,
};
const options = { credentials, gitlabFetch, jiraSites: () => [] };
const reader = new TicketReader({ ...options, now: () => now });
const search = new TicketSearch(options);

const planNow = () => {
  const plan = reader.plan(db, SHOP);
  if (!plan) throw new Error('no such project');
  return plan;
};
async function read(): Promise<boolean> {
  now += 2 * MINUTE;
  asked = [];
  return reader.read(db, SHOP, planNow());
}
const shown = () => {
  const board = ticketBoard(db, SHOP, planNow(), now);
  const [source] = board?.sources ?? [];
  if (!board || !source) throw new Error('GitLab is not read');
  const keys = (id: string) => board.tickets.filter((x) => x.column === id).map((x) => x.key);
  return { board, source, keys };
};

beforeEach(() => {
  db.sqlite.exec(
    `DELETE FROM board_tickets; DELETE FROM board_reads; DELETE FROM sessions;
     DELETE FROM work_items; DELETE FROM project_ticket_sources; DELETE FROM projects;`,
  );
  db.insert(t.projects)
    .values({
      id: SHOP,
      name: 'shop',
      forge: 'gitlab',
      forgeHost: 'gitlab.example.com',
      repoPath: 'example/web/shop',
      createdAt: 1,
      updatedAt: 1,
    })
    .run();
  db.insert(t.projectRoots)
    .values({ host: HOST, path: FOLDER, projectId: SHOP, worktree: false, createdAt: 1 })
    .run();
  asked = [];
  now = THEN;
  answer = (url) =>
    url.searchParams.get('state') === 'closed'
      ? page(recorded('gitlab-closed'), { total: '2' })
      : url.searchParams.get('page') === '2'
        ? page(recorded('gitlab-open-2'), { total: '3' })
        : page(recorded('gitlab-open-1'), { total: '3', next: '2' });
});

describe('the board', () => {
  test('asks for the open issues page by page, then for those closed in 14 days', async () => {
    await read();
    expect(asked.map((u) => u.pathname)).toEqual([ISSUES, ISSUES, ISSUES]);
    const said = (u: URL | undefined) => Object.fromEntries(u?.searchParams ?? []);
    const order = { order_by: 'updated_at', sort: 'desc', per_page: '100' };
    expect(said(asked[0])).toEqual({ state: 'opened', page: '1', ...order });
    expect(said(asked[1])).toEqual({ state: 'opened', page: '2', ...order });
    expect(said(asked[2])).toEqual({
      state: 'closed',
      updated_after: '2026-12-06T12:02:00.000Z',
      page: '1',
      ...order,
    });
  });

  test('its columns are worked out, with the labels and the kind of each issue', async () => {
    ensureSession(db, 's-umlauts', { cwd: FOLDER, name: 's-umlauts' });
    setSession(db, 's-umlauts', { ticket: '#41' });
    expect(await read()).toBe(true);
    const { board, source, keys } = shown();
    expect(board.sources).toHaveLength(1);
    expect(source).toMatchObject({
      source: 'gitlab',
      label: 'example/web/shop on gitlab.example.com',
      columnsFrom: 'worked',
      problem: null,
      cut: null,
    });
    expect(keys('worked:work')).toEqual(['#41']);
    expect(keys('worked:todo')).toEqual(['#38', '#30']);
    // One closed long ago and written to since is not among those finished lately.
    expect(keys('worked:done')).toEqual(['#29']);
    const [first, second, third] = ['#41', '#38', '#30'].map((key) =>
      board.tickets.find((x) => x.key === key),
    );
    expect(first).toMatchObject({
      ref: 'gitlab.example.com/example/web/shop#41',
      url: 'https://gitlab.example.com/example/web/shop/-/issues/41',
      kind: 'Issue',
      labels: ['bug', 'search'],
      session: { id: 's-umlauts' },
    });
    expect(second?.kind).toBe('Incident');
    expect(third?.labels).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  test('one that is missing from a full answer is gone; from a cut one nothing is known', async () => {
    await read();
    const whole = answer;
    answer = (url) =>
      url.searchParams.get('state') === 'closed' || url.searchParams.get('page') === '1'
        ? url.searchParams.get('state') === 'closed'
          ? whole(url)
          : page(recorded('gitlab-open-1'), { total: '2' })
        : whole(url);
    await read();
    expect(shown().keys('gone')).toEqual(['#30']);

    answer = (url) =>
      url.searchParams.get('state') === 'closed'
        ? whole(url)
        : page(recorded('gitlab-open-1'), {
            total: '900',
            next: String(Number(url.searchParams.get('page')) + 1),
          });
    await read();
    expect(shown().source.cut).toEqual({ limit: 300, total: 900 });
    expect(asked.filter((u) => u.searchParams.get('state') === 'opened')).toHaveLength(3);
  });

  test.each([
    [401, {}, 'GitLab did not accept the login (HTTP 401)'],
    [404, { message: '404 Project Not Found' }, 'GitLab has no project example/web/shop'],
    [301, {}, 'GitLab says that example/web/shop moved'],
    [500, { message: 'broken' }, 'GitLab answered HTTP 500: broken.'],
  ])('HTTP %d keeps the last tickets and says why', async (status, body, words) => {
    await read();
    answer = () => page(body, { status });
    await read();
    const { source, board } = shown();
    expect(source.problem).toContain(words);
    expect(board.tickets).toHaveLength(4);
  });

  test('without a login it says where to connect one', async () => {
    db.sqlite.run("UPDATE projects SET forge_host = 'git.example.org'");
    await read();
    expect(asked).toEqual([]);
    expect(shown().source.problem).toContain('GitLab is not logged in on this machine');
  });

  test('turned off in Ticket sources it is not read', () => {
    saveSources(db, SHOP, { ...AUTOMATIC, gitlab: false });
    const board = ticketBoard(db, SHOP, planNow(), now);
    expect(board?.sources).toEqual([]);
    expect(board?.missing).toContain('GitLab is turned off in the project’s Ticket sources.');
  });
});

describe('the Ticket field', () => {
  test('GitLab is a source of a repository there, after the two others, and of no other', () => {
    expect(planNow().view.sources.map((s) => [s.source, s.on])).toEqual([
      ['github', false],
      ['jira', false],
      ['gitlab', true],
    ]);
    db.sqlite.run("UPDATE projects SET forge = 'github', forge_host = 'github.com'");
    expect(planNow().view.sources.map((s) => s.source)).toEqual(['github', 'jira']);
  });

  test('without a login its Ticket sources say so, and offer to connect one', () => {
    const lab = (login: { found: boolean; account: string | null }) =>
      sourcePlan(db, SHOP, [], login)?.view.sources.find((s) => s.source === 'gitlab');
    expect(lab({ found: false, account: null })).toMatchObject({
      on: false,
      reason: 'no GitLab login is set up for gitlab.example.com',
      problem:
        'GitLab is not logged in on this machine for gitlab.example.com: connect it in Settings, Connections.',
      connect: 'gitlab',
    });
    expect(lab({ found: true, account: 'octo' })).toMatchObject({
      on: true,
      account: 'octo',
      connect: null,
    });
  });

  test('finds issues by words, and one by its number', async () => {
    const found = await search.search(db, SHOP, 'gitlab', ' umlauts ');
    expect(asked[0]?.searchParams.get('search')).toBe('umlauts');
    expect(found?.hits[0]).toEqual({
      key: '#41',
      title: 'Search finds nothing for umlauts',
      state: 'open',
      stateCategory: 'todo',
      kind: 'Issue',
      url: 'https://gitlab.example.com/example/web/shop/-/issues/41',
      updatedAt: Date.parse('2026-12-19T09:00:00Z'),
    });

    answer = (url) =>
      url.pathname === `${ISSUES}/29`
        ? page(recorded('gitlab-closed')[0])
        : page({ message: '404 Not found' }, { status: 404 });
    expect((await search.get(db, SHOP, 'gitlab', '#29'))?.hits).toMatchObject([
      { key: '#29', state: 'closed', stateCategory: 'done' },
    ]);
    expect(await search.get(db, SHOP, 'gitlab', '#77')).toMatchObject({ hits: [], problem: null });
  });
});
