// Jira without Jira, for the ticket search and the Jira connection (server tests, e2e): a small
// HTTP server on this machine answering the three REST v3 calls Vitrine makes, shaped as Jira
// Cloud's documentation shows them (developer.atlassian.com, Jira REST v3):
//   GET /rest/api/3/myself                 who the login is (401 for any other login)
//   GET /rest/api/3/search/jql?jql=&fields=&maxResults=&nextPageToken=
//                                          issues for a JQL of the forms Vitrine sends:
//                                          project = "KEY" or (filter), then text ~ "words*" or
//                                          statusCategory != Done, or statusCategory = Done AND
//                                          statusCategoryChangedDate >= -14d, ORDER BY updated DESC;
//                                          at most `pageMax` a page (Jira may give fewer than
//                                          asked), with isLast, and nextPageToken on every page but
//                                          the last. It never says how many there are
//   GET /rest/api/3/issue/{key}?fields=    one issue; 404 with Jira's message when there is none
// Every request is recorded with whether it carried the login. `fail` makes the next answers
// fail: 401 (a wrong login), 500, or slow (answers after `slowMs`). A search whose words include
// "boom" answers 500, so a page can show one source failing beside another.

import type { FakeIssue, FakeJiraFail } from './jira-issue.ts';

export type { FakeIssue };

export interface FakeJira {
  /** http://127.0.0.1:<port> */
  url: string;
  host: string;
  requests: { path: string; jql: string | null; login: boolean; auth: string | null }[];
  fail: FakeJiraFail;
  slowMs: number;
  /** At most this many issues a page, whatever is asked for. */
  pageMax: number;
  stop(): void;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** Jira's time format: 2024-05-02T10:01:00.000+0000. */
const jiraTime = (ms: number) => new Date(ms).toISOString().replace('Z', '+0000');

export function startFakeJira({
  email,
  token,
  account = 'Mira Okafor',
  issues,
  now = Date.now(),
}: {
  email: string;
  token: string;
  account?: string;
  issues: FakeIssue[];
  now?: number;
}): FakeJira {
  const login = `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`;
  const fields = (i: FakeIssue) => ({
    summary: i.summary,
    status: {
      name: i.status ?? 'To Do',
      statusCategory: { key: i.category ?? 'new' },
    },
    issuetype: { name: i.type ?? 'Story' },
    updated: jiraTime(now - (i.updatedHoursAgo ?? 1) * 3_600_000),
  });
  const issue = (i: FakeIssue) => ({
    id: String(10_000 + issues.indexOf(i)),
    key: i.key,
    self: `${fake.url}/rest/api/3/issue/${i.key}`,
    fields: fields(i),
  });
  const fake: FakeJira = {
    url: '',
    host: '',
    requests: [],
    fail: null,
    slowMs: 1000,
    pageMax: 100,
    stop: () => server.stop(true),
  };
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req) {
      const u = new URL(req.url);
      const auth = req.headers.get('authorization');
      const jql = u.searchParams.get('jql');
      fake.requests.push({ path: u.pathname, jql, login: auth === login, auth });
      if (req.method !== 'GET') return json({ errorMessages: ['Only GET here.'] }, 405);
      if (fake.fail === 'slow') await Bun.sleep(fake.slowMs);
      if (fake.fail === '401' || auth !== login) {
        return json({ errorMessages: ['You are not authenticated.'] }, 401);
      }
      if (fake.fail === '500') return json({ errorMessages: ['Internal server error'] }, 500);
      if (u.pathname === '/rest/api/3/myself') {
        return json({ accountId: '5b10ac8d82e05b22cc7d4ef5', displayName: account, active: true });
      }
      const one = /^\/rest\/api\/3\/issue\/([^/]+)$/.exec(u.pathname);
      if (one?.[1]) {
        const found = issues.find((i) => i.key === decodeURIComponent(one[1] ?? '').toUpperCase());
        return found
          ? json(issue(found))
          : json(
              {
                errorMessages: ['Issue does not exist or you do not have permission to see it.'],
                errors: {},
              },
              404,
            );
      }
      if (u.pathname === '/rest/api/3/search/jql' && jql) {
        const project = /project = "([^"]+)"/.exec(jql)?.[1] ?? null;
        const words = (/text ~ "((?:[^"\\]|\\.)*)"/.exec(jql)?.[1] ?? '')
          .replace(/\*/g, '')
          .toLowerCase()
          .split(/\s+/)
          .filter(Boolean);
        if (words.includes('boom')) return json({ errorMessages: ['Internal server error'] }, 500);
        const open = /statusCategory != Done/.test(jql);
        const finished = /statusCategory = Done/.test(jql);
        const days = /statusCategoryChangedDate >= -(\d+)d/.exec(jql)?.[1];
        const changed = (i: FakeIssue) => i.categoryHoursAgo ?? i.updatedHoursAgo ?? 1;
        const found = issues
          .filter((i) => !project || i.key.startsWith(`${project}-`))
          .filter((i) => !open || i.category !== 'done')
          .filter((i) => !finished || i.category === 'done')
          .filter((i) => !days || changed(i) <= Number(days) * 24)
          .filter((i) => words.every((w) => i.summary.toLowerCase().includes(w)))
          .sort((a, b) => (a.updatedHoursAgo ?? 1) - (b.updatedHoursAgo ?? 1));
        const max = Math.min(Number(u.searchParams.get('maxResults') ?? 50), fake.pageMax);
        const token = u.searchParams.get('nextPageToken');
        const start = token === null ? 0 : Number(/^page-(\d+)$/.exec(token)?.[1] ?? Number.NaN);
        if (!Number.isFinite(start)) {
          return json({ errorMessages: ['The provided next page token is invalid.'] }, 400);
        }
        const end = start + max;
        const isLast = end >= found.length;
        return json({
          issues: found.slice(start, end).map(issue),
          isLast,
          ...(isLast ? {} : { nextPageToken: `page-${end}` }),
        });
      }
      return json({ errorMessages: ['Not found'] }, 404);
    },
  });
  fake.url = `http://127.0.0.1:${server.port}`;
  fake.host = `127.0.0.1:${server.port}`;
  return fake;
}
