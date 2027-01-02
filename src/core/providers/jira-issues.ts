// A Jira project's issues for the tickets board, through the search of jira-search.ts: the scope
// the project's Ticket sources set (a project key or a JQL filter), two searches with
// GET /rest/api/3/search/jql, each followed by nextPageToken:
//
//   <scope> AND statusCategory != Done ORDER BY updated DESC
//       the unfinished ones, at most 300
//   <scope> AND statusCategory = Done AND statusCategoryChangedDate >= -14d ORDER BY updated DESC
//       those finished in the last 14 days, by when their status went to Done and not by their last
//       change or their resolution, which a project may not have
//
// Jira may give fewer issues a page than asked for, leaves nextPageToken out on the last one, and
// never says how many there are. Labels are not read.
import type { JiraCredential } from './credentials.ts';
import type { HttpClient } from './http.ts';
import {
  bothLists,
  DONE_DAYS,
  type IssueFacts,
  type IssueReading,
  TICKET_LIMIT,
  TICKET_PAGE,
} from './issues.ts';
import {
  JIRA_FIELDS,
  JIRA_UNFINISHED,
  type JiraScope,
  JiraSearchProblem,
  jiraHit,
  jiraIn,
  jiraProblem,
  sendJira,
} from './jira-search.ts';

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null;
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

const FINISHED = `statusCategory = Done AND statusCategoryChangedDate >= -${DONE_DAYS}d`;
/** So many requests for one list, however few issues a page brings. */
const MOST_PAGES = 12;

function issueOf(base: string, issue: Json): IssueFacts | null {
  const hit = jiraHit(base, issue);
  if (!hit) return null;
  const { key, title, url, kind, state, stateCategory, updatedAt } = hit;
  return {
    ref: key,
    key,
    title,
    url,
    kind,
    state,
    stateCategory,
    labels: null,
    updatedAt,
    closedAt: null,
  };
}

/** Every issue in `scope` at the site that the board shows. */
export async function readJiraIssues(
  http: HttpClient,
  site: JiraCredential,
  scope: JiraScope,
): Promise<IssueReading> {
  async function pages(rule: string): Promise<{ issues: IssueFacts[]; more: boolean }> {
    const issues: IssueFacts[] = [];
    let token: string | null = null;
    for (let page = 0; page < MOST_PAGES; page++) {
      const params = new URLSearchParams({
        jql: jiraIn(scope, rule),
        fields: JIRA_FIELDS,
        maxResults: String(TICKET_PAGE),
      });
      if (token) params.set('nextPageToken', token);
      const result = await sendJira(http, site, `/rest/api/3/search/jql?${params}`);
      const problem = jiraProblem(site, result);
      if (problem) throw new JiraSearchProblem(problem);
      const body = obj(result.body);
      if (!Array.isArray(body?.issues)) {
        throw new JiraSearchProblem(`Jira at ${site.host} gave an answer that is no list.`);
      }
      for (const raw of body.issues) {
        const given = obj(raw);
        const issue = given && issueOf(site.base, given);
        if (issue) issues.push(issue);
      }
      token = body.isLast === true ? null : str(body.nextPageToken);
      if (issues.length > TICKET_LIMIT || (token && issues.length === TICKET_LIMIT)) {
        return { issues: issues.slice(0, TICKET_LIMIT), more: true };
      }
      if (!token) return { issues, more: false };
    }
    return { issues, more: true };
  }

  const open = await pages(JIRA_UNFINISHED);
  const done = await pages(FINISHED);
  return {
    tickets: bothLists(open.issues, done.issues),
    total: null,
    cut: open.more,
    full: !open.more && !done.more,
  };
}
