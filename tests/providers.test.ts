// The provider clients against recorded-shape answers: no network. Each fake
// answers the way GitHub's GraphQL API, GitLab's REST v4 and Jira Cloud's
// REST v3 do, including pagination, a 404 and a spent rate limit.
import { describe, expect, test } from 'bun:test';
import { githubProvider } from '../src/core/providers/github.ts';
import { gitlabProvider, projectPath } from '../src/core/providers/gitlab.ts';
import {
  type FetchLike,
  HttpClient,
  HttpError,
  limitReset,
  RateLimits,
  redactUrl,
} from '../src/core/providers/http.ts';
import { jiraProvider, missingKeys } from '../src/core/providers/jira.ts';
import type {
  Outcome,
  PullRequestFacts,
  PullRequestTarget,
  WorkItemFacts,
  WorkItemTarget,
} from '../src/core/providers/types.ts';

interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | null;
}

type Handler = (call: Call) => Response;

/** A fetch that answers from `handler` and keeps every request. */
function fakeFetch(handler: Handler): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((value, key) => {
      headers[key] = value;
    });
    const call: Call = {
      method: init.method ?? 'GET',
      url,
      headers,
      body: typeof init.body === 'string' ? init.body : null,
    };
    calls.push(call);
    return handler(call);
  };
  return { fetch, calls };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });

const NOW = 1_780_000_000_000;
const client = (fetch: FetchLike) => new HttpClient({ fetch, limits: new RateLimits(() => NOW) });

function ok<T>(outcome: Outcome<T> | undefined): T {
  if (outcome?.kind !== 'ok') throw new Error(`expected ok, got ${JSON.stringify(outcome)}`);
  return outcome.facts;
}

const pr = (id: string, repoPath: string, number: number): PullRequestTarget => ({
  id,
  repoPath,
  number,
  etag: null,
  state: null,
});

// ------------------------------------------------------------------- GitHub

/** A GraphQL answer the shape GitHub sends for the batch query. */
function githubAnswer(call: Call): Response {
  const { variables } = JSON.parse(call.body ?? '{}') as { variables: Record<string, string> };
  const data: Record<string, unknown> = { rateLimit: { remaining: 4990, resetAt: '2026-01-01' } };
  const errors: unknown[] = [];
  for (const [key, owner] of Object.entries(variables)) {
    if (!key.endsWith('o')) continue;
    const alias = key.slice(0, -1);
    const name = variables[`${alias}n`];
    if (owner === 'secret') {
      data[alias] = null;
      errors.push({
        type: 'NOT_FOUND',
        path: [alias],
        message: `Could not resolve to a Repository with the name '${owner}/${name}'.`,
      });
    } else if (name === 'shop') {
      data[alias] = {
        pullRequest: {
          title: 'PRJ-12: Recompute the cart total',
          state: 'OPEN',
          isDraft: true,
          merged: false,
          headRefName: 'prj-12-cart-total',
          baseRefName: 'main',
          reviewDecision: 'CHANGES_REQUESTED',
          commits: { nodes: [{ commit: { statusCheckRollup: { state: 'FAILURE' } } }] },
          closingIssuesReferences: { nodes: [{ url: 'https://github.com/acme/shop/issues/3' }] },
        },
      };
    } else if (name === 'api') {
      data[alias] = {
        pullRequest: {
          title: 'Faster search',
          state: 'MERGED',
          isDraft: false,
          merged: true,
          headRefName: 'search',
          baseRefName: 'main',
          reviewDecision: 'APPROVED',
          commits: { nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS' } } }] },
          closingIssuesReferences: { nodes: [] },
        },
      };
    } else {
      data[alias] = {
        issueOrPullRequest: { __typename: 'Issue', title: 'Coupons vanish', state: 'CLOSED' },
      };
    }
  }
  return json({ data, ...(errors.length > 0 ? { errors } : {}) });
}

describe('GitHub', () => {
  test('one GraphQL query reads pull requests across repositories, with checks and reviews', async () => {
    const { fetch, calls } = fakeFetch(githubAnswer);
    const http = client(fetch);
    const provider = githubProvider('github.com', { token: 'gho_test', source: 'gh' });
    const out = await provider.pullRequests!(http, [
      pr('a', 'acme/shop', 7),
      pr('b', 'acme/api', 9),
      pr('c', 'secret/vault', 1),
    ]);
    expect(http.calls).toBe(1);
    expect(calls[0]).toMatchObject({ method: 'POST', url: 'https://api.github.com/graphql' });
    expect(calls[0]?.headers.authorization).toBe('bearer gho_test');
    expect(ok(out.get('a'))).toEqual({
      title: 'PRJ-12: Recompute the cart total',
      state: 'draft',
      ciState: 'failed',
      reviewState: 'changes_requested',
      sourceBranch: 'prj-12-cart-total',
      targetBranch: 'main',
      closes: ['https://github.com/acme/shop/issues/3'],
    } satisfies PullRequestFacts);
    expect(ok(out.get('b'))).toMatchObject({
      state: 'merged',
      ciState: 'passed',
      reviewState: 'approved',
    });
    expect(out.get('c')).toEqual({
      kind: 'missing',
      error: "Could not resolve to a Repository with the name 'secret/vault'.",
    });
  });

  test('batches of 25, issues through issueOrPullRequest, Enterprise hosts at /api/graphql', async () => {
    const { fetch, calls } = fakeFetch(githubAnswer);
    const http = client(fetch);
    const provider = githubProvider('github.example.com', { token: 'x', source: 'gh' });
    const targets: WorkItemTarget[] = Array.from({ length: 30 }, (_, i) => ({
      id: `i${i}`,
      scope: 'acme/web',
      number: i + 1,
      key: `#${i + 1}`,
      etag: null,
    }));
    const out = await provider.workItems!(http, targets);
    expect(calls.map((c) => c.url)).toEqual([
      'https://github.example.com/api/graphql',
      'https://github.example.com/api/graphql',
    ]);
    expect(calls[0]?.body).toContain('issueOrPullRequest(number: 1)');
    expect(calls[0]?.body).not.toContain('mutation');
    expect(ok(out.get('i29'))).toEqual({
      title: 'Coupons vanish',
      state: 'closed',
      stateCategory: 'done',
      type: 'Issue',
    } satisfies WorkItemFacts);
  });

  test('a spent rate limit stops calls to the host until it resets', async () => {
    const reset = Math.floor(NOW / 1000) + 600;
    const { fetch, calls } = fakeFetch(() =>
      json({ message: 'API rate limit exceeded' }, 403, {
        'x-ratelimit-remaining': '0',
        'x-ratelimit-reset': String(reset),
      }),
    );
    const http = client(fetch);
    const provider = githubProvider('github.com', { token: 'x', source: 'env' });
    const first = await provider.pullRequests!(http, [pr('a', 'acme/shop', 1)]);
    expect(first.get('a')).toEqual({ kind: 'limited', until: reset * 1000 });
    const second = await provider.pullRequests!(http, [pr('b', 'acme/shop', 2)]);
    expect(second.get('b')).toEqual({ kind: 'limited', until: reset * 1000 });
    expect(calls).toHaveLength(1);
    expect(http.limits.blockedUntil('api.github.com')).toBe(reset * 1000);
  });
});

// ------------------------------------------------------------------- GitLab

const GITLAB = 'https://git.example.com/api/v4';
const NESTED = 'platform/backend/payments';

describe('GitLab', () => {
  test('a self-hosted merge request in nested groups: path encoding, approvals, pipeline', async () => {
    const mrPath = `/api/v4/projects/${encodeURIComponent(NESTED)}/merge_requests/42`;
    const { fetch, calls } = fakeFetch((call) => {
      const url = new URL(call.url);
      if (url.pathname === mrPath) {
        return json({
          iid: 42,
          title: 'PAY-7: Retry failed captures',
          state: 'opened',
          draft: false,
          source_branch: 'pay-7-retry',
          target_branch: 'develop',
          detailed_merge_status: 'not_approved',
          updated_at: '2026-12-01T10:00:00Z',
          head_pipeline: { id: 5, status: 'running' },
        });
      }
      if (url.pathname === `${mrPath}/approvals`) {
        return json({ approved: false, approvals_required: 1, approvals_left: 1, approved_by: [] });
      }
      if (url.pathname === `${mrPath}/closes_issues`) {
        // Two pages, as GitLab paginates lists.
        const page = url.searchParams.get('page');
        return page === '1'
          ? json([{ iid: 3, web_url: `https://git.example.com/${NESTED}/-/issues/3` }], 200, {
              'x-next-page': '2',
            })
          : json([{ iid: 4, web_url: `https://git.example.com/${NESTED}/-/issues/4` }], 200, {
              'x-next-page': '',
            });
      }
      return json({ message: '404 Not found' }, 404);
    });
    const http = client(fetch);
    const provider = gitlabProvider('git.example.com', {
      token: 'glpat-x',
      source: 'glab',
      api: GITLAB,
    });
    const out = await provider.pullRequests!(http, [pr('m', NESTED, 42)]);
    expect(projectPath(NESTED)).toBe('platform%2Fbackend%2Fpayments');
    expect(calls[0]?.url).toBe(
      `${GITLAB}/projects/platform%2Fbackend%2Fpayments/merge_requests/42`,
    );
    expect(calls[0]?.headers['private-token']).toBe('glpat-x');
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
    expect(out.get('m')).toEqual({
      kind: 'ok',
      etag: 'updated:2026-12-01T10:00:00Z',
      facts: {
        title: 'PAY-7: Retry failed captures',
        state: 'open',
        ciState: 'running',
        reviewState: 'review_required',
        sourceBranch: 'pay-7-retry',
        targetBranch: 'develop',
        closes: [
          `https://git.example.com/${NESTED}/-/issues/3`,
          `https://git.example.com/${NESTED}/-/issues/4`,
        ],
      },
    });
    expect(calls).toHaveLength(4);

    // Unchanged since last time: the closing issues are not asked again.
    calls.length = 0;
    await provider.pullRequests!(http, [
      { ...pr('m', NESTED, 42), etag: 'updated:2026-12-01T10:00:00Z' },
    ]);
    expect(calls.map((c) => new URL(c.url).pathname)).toEqual([mrPath, `${mrPath}/approvals`]);
  });

  test('merged needs no approvals; a 404 is missing; issues answer with their state', async () => {
    const { fetch, calls } = fakeFetch((call) => {
      const path = new URL(call.url).pathname;
      if (path.endsWith('/merge_requests/1')) {
        return json({
          title: 'Done',
          state: 'merged',
          source_branch: 'a',
          target_branch: 'main',
          updated_at: 'x',
          head_pipeline: { status: 'success' },
        });
      }
      if (path.endsWith('/closes_issues')) return json([]);
      if (path.endsWith('/issues/5')) {
        return json(
          { iid: 5, title: 'Broken export', state: 'opened', issue_type: 'incident' },
          200,
          {
            ETag: 'W/"abc"',
          },
        );
      }
      return json({ message: '404 Project Not Found' }, 404);
    });
    const http = client(fetch);
    const provider = gitlabProvider('gitlab.com', {
      token: 't',
      source: 'env',
      api: 'https://gitlab.com/api/v4',
    });
    const pulls = await provider.pullRequests!(http, [
      pr('done', 'g/r', 1),
      pr('gone', 'g/hidden', 2),
    ]);
    expect(ok(pulls.get('done'))).toMatchObject({
      state: 'merged',
      ciState: 'passed',
      reviewState: null,
    });
    expect(calls.some((c) => c.url.includes('/approvals'))).toBe(false);
    expect(pulls.get('gone')).toEqual({
      kind: 'missing',
      error: 'HTTP 404: 404 Project Not Found',
    });
    const items = await provider.workItems!(http, [
      { id: 'i', scope: 'g/r', number: 5, key: '#5', etag: null },
    ]);
    expect(items.get('i')).toEqual({
      kind: 'ok',
      etag: 'W/"abc"',
      facts: { title: 'Broken export', state: 'opened', stateCategory: 'todo', type: 'Incident' },
    });
  });

  test('a conditional request answered 304 is unchanged', async () => {
    const { fetch, calls } = fakeFetch(() => new Response(null, { status: 304 }));
    const provider = gitlabProvider('gitlab.com', {
      token: 't',
      source: 'env',
      api: 'https://gitlab.com/api/v4',
    });
    const out = await provider.workItems!(client(fetch), [
      { id: 'i', scope: 'g/r', number: 5, key: '#5', etag: 'W/"abc"' },
    ]);
    expect(out.get('i')).toEqual({ kind: 'unchanged' });
    expect(calls[0]?.headers['if-none-match']).toBe('W/"abc"');
  });

  test('429 with Retry-After blocks the host', async () => {
    const { fetch } = fakeFetch(() =>
      json({ message: 'Retry later' }, 429, { 'Retry-After': '120' }),
    );
    const http = client(fetch);
    const provider = gitlabProvider('gitlab.com', {
      token: 't',
      source: 'env',
      api: 'https://gitlab.com/api/v4',
    });
    const out = await provider.pullRequests!(http, [pr('a', 'g/r', 1)]);
    expect(out.get('a')).toEqual({ kind: 'limited', until: NOW + 120_000 });
  });
});

// --------------------------------------------------------------------- Jira

const JIRA = {
  token: 'j',
  email: 'me@example.com',
  base: 'https://acme.atlassian.net',
  host: 'acme.atlassian.net',
  source: 'env' as const,
};
const key = (k: string): WorkItemTarget => ({
  id: k,
  scope: null,
  number: null,
  key: k,
  etag: null,
});

describe('Jira', () => {
  test('one JQL search per batch, following nextPageToken, with status categories', async () => {
    const { fetch, calls } = fakeFetch((call) => {
      const url = new URL(call.url);
      const page = url.searchParams.get('nextPageToken');
      const issue = (k: string, status: string, category: string) => ({
        id: '1',
        key: k,
        fields: {
          summary: `Summary of ${k}`,
          status: { name: status, statusCategory: { key: category } },
          issuetype: { name: 'Story' },
        },
      });
      return page === null
        ? json({
            issues: [issue('PRJ-1', 'In Progress', 'indeterminate')],
            nextPageToken: 'p2',
            isLast: false,
          })
        : json({ issues: [issue('PRJ-2', 'Done', 'done')], isLast: true });
    });
    const out = await jiraProvider(JIRA).workItems!(client(fetch), [key('PRJ-1'), key('PRJ-2')]);
    expect(calls).toHaveLength(2);
    const first = new URL(calls[0]!.url);
    expect(first.pathname).toBe('/rest/api/3/search/jql');
    expect(first.searchParams.get('jql')).toBe('key in (PRJ-1,PRJ-2)');
    expect(calls[0]?.method).toBe('GET');
    expect(calls[0]?.headers.authorization).toBe(
      `Basic ${Buffer.from('me@example.com:j').toString('base64')}`,
    );
    expect(ok(out.get('PRJ-1'))).toEqual({
      title: 'Summary of PRJ-1',
      state: 'In Progress',
      stateCategory: 'in_progress',
      type: 'Story',
    });
    expect(ok(out.get('PRJ-2'))).toMatchObject({ state: 'Done', stateCategory: 'done' });
  });

  test('a key Jira refuses is set aside and the rest asked again', async () => {
    const { fetch, calls } = fakeFetch((call) => {
      const jql = new URL(call.url).searchParams.get('jql') ?? '';
      if (jql.includes('PRJ-404')) {
        return json(
          {
            errorMessages: ["An issue with key 'PRJ-404' does not exist for field 'key'."],
            errors: {},
          },
          400,
        );
      }
      return json({
        issues: [
          {
            key: 'PRJ-1',
            fields: {
              summary: 'One',
              status: { name: 'To Do', statusCategory: { key: 'new' } },
              issuetype: { name: 'Bug' },
            },
          },
        ],
        isLast: true,
      });
    });
    const out = await jiraProvider(JIRA).workItems!(client(fetch), [
      key('PRJ-1'),
      key('PRJ-404'),
      key('PRJ-3'),
    ]);
    expect(calls).toHaveLength(2);
    expect(out.get('PRJ-404')).toMatchObject({ kind: 'missing' });
    expect(ok(out.get('PRJ-1'))).toMatchObject({ stateCategory: 'todo', type: 'Bug' });
    // Not refused, not returned: moved to another key or not visible.
    expect(out.get('PRJ-3')).toMatchObject({ kind: 'missing' });
    expect(missingKeys(["An issue with key 'abc-9' does not exist"])).toEqual(['ABC-9']);
  });

  test('401 fails the batch without a retry', async () => {
    const { fetch, calls } = fakeFetch(() => json({ errorMessages: ['Unauthorized'] }, 401));
    const out = await jiraProvider(JIRA).workItems!(client(fetch), [key('PRJ-1')]);
    expect(out.get('PRJ-1')).toEqual({ kind: 'failed', error: 'HTTP 401: Unauthorized' });
    expect(calls).toHaveLength(1);
  });
});

// ---------------------------------------------------------------- the client

describe('the HTTP client', () => {
  test('sends GraphQL queries only, never a mutation', () => {
    const http = client(fakeFetch(() => json({})).fetch);
    expect(() =>
      http.graphql(
        'https://api.github.com/graphql',
        {},
        'mutation { closeIssue(input: {}) { clientMutationId } }',
        {},
      ),
    ).toThrow(HttpError);
    expect(() =>
      http.graphql('https://api.github.com/graphql', {}, 'query { a } mutation { b }', {}),
    ).toThrow(HttpError);
  });

  test('reads reset times in each dialect', () => {
    const h = (o: Record<string, string>) => new Headers(o);
    expect(limitReset(h({ 'retry-after': '30' }), NOW)).toBe(NOW + 30_000);
    expect(limitReset(h({ 'x-ratelimit-reset': '1780000600' }), NOW)).toBe(1_780_000_600_000);
    expect(limitReset(h({ 'ratelimit-reset': '60' }), NOW)).toBe(NOW + 60_000);
    expect(limitReset(h({}), NOW)).toBeNull();
  });

  test('a host nearly out of calls is left alone until its reset', async () => {
    const { fetch } = fakeFetch(() =>
      json({ ok: true }, 200, {
        'ratelimit-remaining': '3',
        'ratelimit-reset': String(NOW / 1000 + 60),
      }),
    );
    const http = client(fetch);
    const result = await http.get('https://gitlab.com/api/v4/x', {});
    expect(result.status).toBe(200);
    expect(http.limits.blockedUntil('gitlab.com')).toBe(NOW + 60_000);
  });

  test('redacts credentials in URLs', () => {
    expect(
      redactUrl('https://oauth2:glpat-secret@gitlab.com/api/v4/x?private_token=abc&page=2'),
    ).toBe('https://gitlab.com/api/v4/x?private_token=x&page=2');
  });
});

describe('a redirect', () => {
  /** Answers each address as given, and keeps what was asked with which login. */
  const site = (answers: Record<string, () => Response>) => {
    const asked: [string, string | null][] = [];
    const fetch: FetchLike = async (url, init) => {
      const at = String(url);
      // The client decides where a login goes, never the fetch under it.
      expect(init?.redirect).toBe('manual');
      asked.push([at, new Headers(init?.headers).get('private-token')]);
      return answers[at]?.() ?? new Response('{}', { status: 404 });
    };
    return { asked, http: client(fetch) };
  };
  const to = (location: string, status = 301) =>
    new Response(null, { status, headers: { Location: location } });
  const login = { 'PRIVATE-TOKEN': 'glpat-example' };

  test('within the same site is followed', async () => {
    const { http, asked } = site({
      'https://git.example.com/old': () => to('/new'),
      'https://git.example.com/new': () => Response.json({ id: 1 }),
    });
    expect(await http.get('https://git.example.com/old', login)).toMatchObject({
      status: 200,
      body: { id: 1 },
    });
    expect(asked.map(([url]) => url)).toEqual([
      'https://git.example.com/old',
      'https://git.example.com/new',
    ]);
  });

  test('to another site is answered as it is, and that site is not asked', async () => {
    for (const location of ['https://other.example.com/new', '//other.example.com/new']) {
      const { http, asked } = site({ 'https://git.example.com/old': () => to(location, 307) });
      expect((await http.get('https://git.example.com/old', login)).status).toBe(307);
      expect(asked).toHaveLength(1);
    }
  });

  test('without an end is given up', async () => {
    const { http, asked } = site({ 'https://git.example.com/a': () => to('/a', 302) });
    expect((await http.get('https://git.example.com/a', login)).status).toBe(302);
    expect(asked.length).toBeLessThan(10);
  });
});

test('an answer longer than any real one is not read to its end', async () => {
  const chunk = new Uint8Array(1024 * 1024).fill(32);
  let sent = 0;
  const http = client(
    async () =>
      new Response(
        new ReadableStream({
          pull: (out) => {
            sent++;
            if (sent > 200) out.close();
            else out.enqueue(chunk);
          },
        }),
      ),
  );
  await expect(http.get('https://api.github.com/x', {})).rejects.toThrow('too long to read');
  expect(sent).toBeLessThan(50);
});
