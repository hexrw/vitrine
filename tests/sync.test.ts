// The provider sync over a real store: what it asks for, what it stores, the
// links it adds, the sessions it reports changed, and its schedule. The
// providers answer from fakes; nothing reaches the network.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { type Db, open } from '../src/core/db.ts';
import { type Credentials, machineCredentials } from '../src/core/providers/credentials.ts';
import type { FetchLike } from '../src/core/providers/http.ts';
import { removeWorkItem } from '../src/core/removal.ts';
import * as t from '../src/core/schema.ts';
import * as store from '../src/core/store.ts';
import { COLD_MS, dueAt, HOT_MS, ProviderSync } from '../src/core/sync.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import type {
  ProviderSyncResponse,
  ProvidersResponse,
  PullRequestResponse,
} from '../src/shared/types.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-sync-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');

let db: Db;
let clock = Date.now();
const requests: string[] = [];
let failGitLab = false;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const PULL = {
  title: 'Recompute the cart total',
  state: 'OPEN',
  isDraft: false,
  merged: false,
  headRefName: 'prj-99-cart',
  baseRefName: 'main',
  reviewDecision: 'REVIEW_REQUIRED',
  commits: { nodes: [{ commit: { statusCheckRollup: { state: 'PENDING' } } }] },
  closingIssuesReferences: { nodes: [{ url: 'https://github.com/acme/shop/issues/3' }] },
};

const fetch: FetchLike = async (url, init) => {
  const u = new URL(url);
  requests.push(`${init.method ?? 'GET'} ${u.host}${u.pathname}`);
  if (u.host === 'api.github.com') {
    const { query, variables } = JSON.parse(String(init.body)) as {
      query: string;
      variables: Record<string, string>;
    };
    const data: Record<string, unknown> = {};
    for (const key of Object.keys(variables).filter((k) => k.endsWith('o'))) {
      const alias = key.slice(0, -1);
      data[alias] = query.includes(
        `${alias}: repository(owner: $${alias}o, name: $${alias}n) { pullRequest`,
      )
        ? { pullRequest: PULL }
        : { issueOrPullRequest: { __typename: 'Issue', title: 'Coupons vanish', state: 'OPEN' } };
    }
    return json({ data });
  }
  if (u.host === 'git.example.com') {
    if (failGitLab) return json({ message: '404 Project Not Found' }, 404);
    if (u.pathname.endsWith('/approvals')) {
      return json({ approved: true, approvals_left: 0, approved_by: [{ user: { id: 1 } }] });
    }
    if (u.pathname.endsWith('/closes_issues')) return json([]);
    return json({
      title: 'PAY-7: Retry failed captures',
      state: 'opened',
      draft: true,
      source_branch: 'pay-7',
      target_branch: 'develop',
      updated_at: '2026-12-01T10:00:00Z',
      head_pipeline: { status: 'success' },
    });
  }
  if (u.host === 'acme.atlassian.net') {
    const jql = u.searchParams.get('jql') ?? '';
    const issues = [...jql.matchAll(/PRJ-\d+/g)].map((m) => ({
      key: m[0],
      fields: {
        summary: `Summary of ${m[0]}`,
        status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
        issuetype: { name: 'Story' },
      },
    }));
    return json({ issues, isLast: true });
  }
  return json({ message: 'unexpected' }, 500);
};

const credentials: Credentials = {
  github: (host) => (host === 'github.com' ? { token: 'gho_x', source: 'gh' } : null),
  gitlab: (host) =>
    host === 'git.example.com'
      ? { token: 'glpat-x', source: 'glab', api: 'https://git.example.com/api/v4' }
      : null,
  jira: () => ({
    token: 'j',
    email: 'me@example.com',
    base: 'https://acme.atlassian.net',
    host: 'acme.atlassian.net',
    source: 'file',
  }),
};

const changed: string[][] = [];
let sync: ProviderSync;

beforeAll(() => {
  db = open();
  store.ensureSession(db, 'shop');
  store.setSession(db, 'shop', {
    prUrl: 'https://github.com/acme/shop/pull/7',
    ticket: 'https://acme.atlassian.net/browse/PRJ-12',
  });
  store.ensureSession(db, 'other');
  store.setSession(db, 'other', { ticket: 'https://acme.atlassian.net/browse/PRJ-99' });
  store.ensureSession(db, 'pay');
  store.setSession(db, 'pay', {
    prUrl: 'https://git.example.com/platform/backend/payments/-/merge_requests/42',
  });
  store.ensureSession(db, 'loose');
  store.setSession(db, 'loose', {
    ticket: 'ZZZ-1',
    prUrl: 'https://github.example.com/corp/app/pull/5',
  });
  sync = new ProviderSync(db, {
    credentials,
    fetch,
    now: () => clock,
    onChange: (ids) => changed.push(ids),
    log: () => {},
  });
});

afterAll(() => {
  sync.stop();
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

const pull = (number: number) =>
  db.select().from(t.pullRequests).where(eq(t.pullRequests.number, number)).get()!;
const item = (ref: string) => db.select().from(t.workItems).where(eq(t.workItems.ref, ref)).get();
const links = () =>
  db
    .select({
      ref: t.workItems.ref,
      number: t.pullRequests.number,
      source: t.workItemPullRequests.source,
    })
    .from(t.workItemPullRequests)
    .innerJoin(t.workItems, eq(t.workItems.id, t.workItemPullRequests.workItemId))
    .innerJoin(t.pullRequests, eq(t.pullRequests.id, t.workItemPullRequests.pullRequestId))
    .all()
    .map((l) => `${l.ref} ~ ${l.number} (${l.source})`)
    .sort();

describe('a run', () => {
  test('fills pull requests and work items from each provider', async () => {
    const run = await sync.run();
    expect(run).toMatchObject({
      trigger: 'manual',
      pullRequests: { checked: 2, changed: 2, failed: 0 },
      workItems: { checked: 2, changed: 2, failed: 0 },
      // github.example.com has no credential
      skipped: 1,
      errors: [],
    });
    // One GraphQL query, GitLab's merge request with approvals and closing issues, one Jira search.
    expect(run.calls).toBe(5);
    expect(pull(7)).toMatchObject({
      title: 'Recompute the cart total',
      state: 'open',
      ciState: 'pending',
      reviewState: 'review_required',
      sourceBranch: 'prj-99-cart',
      targetBranch: 'main',
      fetchedAt: clock,
      syncError: null,
    });
    expect(pull(42)).toMatchObject({
      state: 'draft',
      ciState: 'passed',
      reviewState: 'approved',
      syncEtag: 'updated:2026-12-01T10:00:00Z',
    });
    expect(item('PRJ-12')).toMatchObject({
      title: 'Summary of PRJ-12',
      state: 'In Progress',
      stateCategory: 'in_progress',
      type: 'Story',
    });
    expect(item('ZZZ-1')).toMatchObject({
      tracker: 'unknown',
      fetchedAt: null,
      syncAttemptAt: null,
    });
    expect(pull(5)).toMatchObject({ title: null, syncAttemptAt: null });
  });

  test('links the issues a pull request closes and the keys its branch names', () => {
    expect(links()).toEqual([
      'PRJ-12 ~ 7 (session)',
      'PRJ-99 ~ 7 (title)',
      'ZZZ-1 ~ 5 (session)',
      'github.com/acme/shop#3 ~ 7 (provider)',
    ]);
    expect(item('github.com/acme/shop#3')).toMatchObject({ tracker: 'github', title: null });
  });

  test('says which sessions changed', () => {
    expect(changed).toEqual([['other', 'pay', 'shop']]);
  });

  test('the issue it learned is read on the next run; nothing else is due', async () => {
    requests.length = 0;
    const run = await sync.run();
    expect(run.workItems.checked).toBe(1);
    expect(item('github.com/acme/shop#3')).toMatchObject({
      title: 'Coupons vanish',
      stateCategory: 'todo',
    });
    expect(requests).toEqual(['POST api.github.com/graphql']);
    requests.length = 0;
    expect((await sync.run()).calls).toBe(0);
  });

  test('open work of recent sessions is due after five minutes, the rest after a day', async () => {
    clock += HOT_MS + 1000;
    requests.length = 0;
    const run = await sync.run();
    expect(run.pullRequests.checked).toBe(2);
    // The closed issue's work item belongs to no session: it waits a day.
    expect(run.workItems.checked).toBe(2);
    expect(run.pullRequests.changed + run.workItems.changed).toBe(0);
    expect(dueAt({ syncAttemptAt: 0, syncFailures: 0 }, false)).toBe(COLD_MS);
    expect(dueAt({ syncAttemptAt: null, syncFailures: 0 }, false)).toBe(0);
  });

  test('a failure is recorded and backs off', async () => {
    failGitLab = true;
    clock += HOT_MS + 1000;
    const run = await sync.run({ pullRequestIds: [pull(42).id] });
    expect(run.errors).toEqual([
      'git.example.com platform/backend/payments!42: HTTP 404: 404 Project Not Found',
    ]);
    expect(pull(42)).toMatchObject({
      syncError: 'HTTP 404: 404 Project Not Found',
      syncFailures: 9,
    });
    // Its earlier facts stay.
    expect(pull(42).title).toBe('PAY-7: Retry failed captures');
    clock += HOT_MS + 1000;
    requests.length = 0;
    await sync.run();
    expect(requests.some((r) => r.includes('git.example.com'))).toBe(false);
    failGitLab = false;
  });
});

describe('status', () => {
  test('every host, configured or not, with its records', async () => {
    const status = await sync.status();
    expect(
      status.hosts.map((h) => [
        h.provider,
        h.host,
        h.configured,
        h.source,
        h.pullRequests,
        h.workItems,
        h.failing,
      ]),
    ).toEqual([
      ['github', 'github.com', true, 'gh', 1, 1, 0],
      ['github', 'github.example.com', false, null, 1, 0, 0],
      ['gitlab', 'git.example.com', true, 'glab', 1, 0, 1],
      ['jira', 'acme.atlassian.net', true, 'file', 0, 2, 0],
    ]);
    expect(status).toMatchObject({ untouched: 1, background: false, running: false });
    expect(status.lastRun?.trigger).toBe('manual');
  });

  test('a gh that does not answer is stopped: no credential this time, asked again the next', async () => {
    // A gh that never answers and a glab that knows nothing, alone on PATH with the system's tools.
    const bin = mkdtempSync(join(HOME, 'bin-'));
    const gh = join(bin, 'gh');
    const pids = join(bin, 'pids');
    writeFileSync(gh, `#!/bin/sh\necho $$ >> "${pids}"\nexec sleep 600\n`, { mode: 0o755 });
    writeFileSync(join(bin, 'glab'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    const path = process.env.PATH;
    const helpers = process.env.VITRINE_TOKEN_HELPERS;
    process.env.PATH = `${bin}:/usr/bin:/bin`;
    delete process.env.VITRINE_TOKEN_HELPERS;
    try {
      const machine = new ProviderSync(db, {
        credentials: machineCredentials({ helperTimeoutMs: 300 }),
        fetch,
        now: () => clock,
        log: () => {},
      });
      const host = async () =>
        (await machine.status()).hosts.find((h) => h.host === 'github.example.com');
      expect(await host()).toMatchObject({ configured: false, source: null });
      const asked = readFileSync(pids, 'utf8').trim().split('\n').map(Number);
      expect(asked.length).toBeGreaterThan(0);
      for (const pid of asked) expect(() => process.kill(pid, 0)).toThrow();
      writeFileSync(gh, '#!/bin/sh\necho gho_from_the_gh_cli\n', { mode: 0o755 });
      expect(await host()).toMatchObject({ configured: true, source: 'gh' });
    } finally {
      process.env.PATH = path;
      if (helpers === undefined) delete process.env.VITRINE_TOKEN_HELPERS;
      else process.env.VITRINE_TOKEN_HELPERS = helpers;
    }
  });

  test('a login a tool keeps is asked for a plain host, one in a variable only for its own', async () => {
    const bin = mkdtempSync(join(HOME, 'bin-'));
    const asked = join(bin, 'asked');
    const tool = (name: string, variable: string) =>
      writeFileSync(
        join(bin, name),
        `#!/bin/sh\necho "$*" >> "${asked}"\necho "\${${variable}:-}"\n`,
        { mode: 0o755 },
      );
    tool('gh', 'GH_ENTERPRISE_TOKEN');
    tool('glab', 'GITLAB_TOKEN');
    const before = { ...process.env };
    Object.assign(process.env, {
      PATH: `${bin}:/usr/bin:/bin`,
      GH_ENTERPRISE_TOKEN: 'example-github-login',
      GH_HOST: 'github.example.com',
      GITLAB_TOKEN: 'example-gitlab-login',
    });
    delete process.env.GITLAB_HOST;
    delete process.env.GL_HOST;
    delete process.env.VITRINE_TOKEN_HELPERS;
    try {
      const { github, gitlab } = machineCredentials();
      expect(await github('github.example.com')).toMatchObject({ token: 'example-github-login' });
      expect(await github('github.example.org')).toBeNull();
      expect(await gitlab('gitlab.com')).toMatchObject({ token: 'example-gitlab-login' });
      expect(await gitlab('git.example.org')).toBeNull();
      const count = () => readFileSync(asked, 'utf8').trim().split('\n').length;
      expect(count()).toBe(4);
      for (const host of ['a.example#.github.com', 'a.example\\.github.com', 'me@a.example', '']) {
        expect(await github(host)).toBeNull();
        expect(await gitlab(host)).toBeNull();
      }
      expect(count()).toBe(4);
    } finally {
      for (const name of Object.keys(process.env)) {
        if (!(name in before)) delete process.env[name];
      }
      Object.assign(process.env, before);
    }
  });
});

describe('the endpoints', () => {
  const post = (
    app: ReturnType<typeof createApp>,
    body?: unknown,
    headers: Record<string, string> = {},
  ) =>
    app.request('/api/providers/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  test('status, a run of named records, what is due, and bad requests', async () => {
    const hub = new ChangeHub(1);
    const app = createApp({ db, hub, webRoot: join(HOME, 'web'), sync });
    const status = (await (await app.request('/api/providers')).json()) as ProvidersResponse;
    expect(status.hosts.map((h) => h.host)).toContain('github.example.com');
    const named = await post(app, { pullRequestIds: [pull(7).id] });
    expect(named.status).toBe(200);
    const { run } = (await named.json()) as ProviderSyncResponse;
    expect(run).toMatchObject({ trigger: 'manual', pullRequests: { checked: 1 }, calls: 1 });
    expect((await post(app)).status).toBe(200);
    for (const bad of [{ all: 'yes' }, { pullRequestIds: ['../x'] }, { other: true }, [1]]) {
      expect((await post(app, bad)).status).toBe(400);
    }
    const evil = await post(app, {}, { Origin: 'http://evil.example', Host: 'localhost:4747' });
    expect(evil.status).toBe(403);
    const one = (await (
      await app.request(`/api/pull-requests/${pull(42).id}`)
    ).json()) as PullRequestResponse;
    expect(one.pullRequest).toMatchObject({
      syncError: 'HTTP 404: 404 Project Not Found',
      syncAttemptAt: expect.any(Number),
    });
    hub.close();
  });

  test('409 while a run is going', async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = () => resolve();
    });
    const slow = new ProviderSync(db, {
      credentials,
      fetch: async (url, init) => {
        await gate;
        return fetch(url, init);
      },
      now: () => clock,
      log: () => {},
    });
    const hub = new ChangeHub(1);
    const app = createApp({ db, hub, webRoot: join(HOME, 'web'), sync: slow });
    const running = slow.run({ all: true });
    expect(slow.running).toBe(true);
    expect((await post(app)).status).toBe(409);
    release();
    await running;
    expect(slow.running).toBe(false);
    hub.close();
  });
});

describe('more than one Jira site', () => {
  test('each site syncs with its own login, and every site with one is listed', async () => {
    store.ensureSession(db, 'team');
    store.setSession(db, 'team', { ticket: 'https://team.atlassian.net/browse/OPS-3' });
    const sites = new Map([
      ['acme.atlassian.net', 'https://acme.atlassian.net'],
      ['team.atlassian.net', 'https://team.atlassian.net'],
    ]);
    const auth: string[] = [];
    const twoSites = new ProviderSync(db, {
      credentials: {
        ...credentials,
        jira: (host) => {
          const base = sites.get(host);
          return base
            ? { token: `t-${host}`, email: 'me@example.com', base, host, source: 'file' }
            : null;
        },
        jiraHosts: () => [...sites.keys()],
      },
      fetch: async (url, init) => {
        const u = new URL(url);
        if (u.host !== 'team.atlassian.net') return fetch(url, init);
        auth.push(new Headers(init.headers).get('Authorization') ?? '');
        const issues = [...(u.searchParams.get('jql') ?? '').matchAll(/OPS-\d+/g)].map((m) => ({
          key: m[0],
          fields: {
            summary: `Summary of ${m[0]}`,
            status: { name: 'To Do', statusCategory: { key: 'new' } },
            issuetype: { name: 'Task' },
          },
        }));
        return json({ issues, isLast: true });
      },
      now: () => clock,
      log: () => {},
    });
    await twoSites.run({ all: true });
    const item = db.select().from(t.workItems).where(eq(t.workItems.ref, 'OPS-3')).get();
    expect(item).toMatchObject({ host: 'team.atlassian.net', title: 'Summary of OPS-3' });
    expect(auth[0]).toBe(`Basic ${btoa('me@example.com:t-team.atlassian.net')}`);
    const jira = (await twoSites.status()).hosts.filter((h) => h.provider === 'jira');
    expect(jira.map((h) => [h.host, h.configured, h.workItems])).toEqual([
      ['acme.atlassian.net', true, 2],
      ['team.atlassian.net', true, 1],
    ]);
  });
});

describe('a work item removed for good', () => {
  test('the pull request that closes it does not make it again', async () => {
    const closed = item('github.com/acme/shop#3');
    expect(closed).toBeDefined();
    expect(removeWorkItem(db, closed?.id ?? '')).toMatchObject({ pullRequests: 1 });
    clock += HOT_MS + 1000;
    const run = await sync.run({ pullRequestIds: [pull(7).id] });
    expect(run.pullRequests.checked).toBe(1);
    expect(item('github.com/acme/shop#3')).toBeUndefined();
    expect(links().some((l) => l.startsWith('github.com/acme/shop#3'))).toBe(false);
  });
});
