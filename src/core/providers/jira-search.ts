// Jira Cloud issues for the Ticket field, through REST v3 and the provider http layer, with a
// site's login (credentials.ts): words typed are one JQL search (GET /rest/api/3/search/jql) in the
// project or the JQL filter set, the most recently updated first; with no words, its unfinished
// ones; a key (PRJ-12), or a number when the project key is known, is that one issue
// (GET /rest/api/3/issue/{key}, which answers 404 for one that does not exist or the account
// cannot see). GETs only; the token goes only to the site.
import type { TicketHit } from '../../shared/types.ts';
import type { JiraCredential } from './credentials.ts';
import { type HttpClient, HttpError, type HttpResult } from './http.ts';
import { jiraFacts } from './jira.ts';

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null;
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

const HITS = 20;
export const JIRA_FIELDS = 'summary,status,issuetype,updated';

/** Why Jira could not be searched, in words. */
export class JiraSearchProblem extends Error {}

/** What Jira's search is limited to: a project key, a JQL filter, or neither (the whole site). */
export interface JiraScope {
  project: string | null;
  jql: string | null;
}

/** Jira's time (2024-05-02T10:01:00.000+0200) in ms; null when it is not one. */
export function jiraTime(value: string | null): number | null {
  if (!value) return null;
  const at = Date.parse(value.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return Number.isFinite(at) ? at : null;
}

/** An issue of a search or a get as a hit; null when it has no key. */
export function jiraHit(base: string, issue: Json): TicketHit | null {
  const key = str(issue.key)?.toUpperCase();
  const fields = obj(issue.fields);
  if (!key || !fields) return null;
  const facts = jiraFacts(fields);
  return {
    key,
    title: facts.title?.trim() || null,
    state: facts.state,
    stateCategory: facts.stateCategory,
    kind: facts.type,
    url: `${base}/browse/${key}`,
    updatedAt: jiraTime(str(fields.updated)),
  };
}

/** A key typed (prj-12), or a number with the project key known (12, #12): the key; else null. */
export function jiraKey(text: string, project: string | null): string | null {
  const typed = text.trim();
  const key = /^([A-Za-z][A-Za-z0-9_]{0,9})-(\d{1,9})$/.exec(typed);
  if (key) return `${key[1]?.toUpperCase()}-${Number(key[2])}`;
  const number = /^#?(\d{1,9})$/.exec(typed);
  return number && project ? `${project}-${Number(number[1])}` : null;
}

/** Words as Jira's text search takes them: its operators and quotes left out, the last a prefix. */
export function jiraWords(text: string): string {
  const words = text
    .replace(/[^\p{L}\p{N}_.\s'-]+/gu, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^[-'.]+|[-'.]+$/g, ''))
    .filter(Boolean);
  if (words.length === 0) return '';
  const last = words.length - 1;
  return words.map((w, i) => (i === last && w.length > 1 ? `${w}*` : w)).join(' ');
}

const quoted = (value: string) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** The issues of the scope (its filter, else its project, else the whole site) that fit `rule`. */
export function jiraIn(scope: JiraScope, rule: string): string {
  const parts: string[] = [];
  const filter = scope.jql?.replace(/\s+order\s+by\s[\s\S]*$/i, '').trim();
  if (filter) parts.push(`(${filter})`);
  else if (scope.project) parts.push(`project = ${quoted(scope.project)}`);
  return `${[...parts, rule].join(' AND ')} ORDER BY updated DESC`;
}

export const JIRA_UNFINISHED = 'statusCategory != Done';

/** The JQL a search sends: the scope, the words (or its unfinished issues), the newest first. */
export function jiraJql(scope: JiraScope, text: string): string {
  const words = jiraWords(text);
  return jiraIn(scope, words ? `text ~ ${quoted(words)}` : JIRA_UNFINISHED);
}

/** Jira's own words from a refused answer (errorMessages, errors), short. */
function jiraSays(result: HttpResult): string | null {
  const body = obj(result.body);
  const messages = Array.isArray(body?.errorMessages)
    ? body.errorMessages.filter((m): m is string => typeof m === 'string')
    : [];
  const errors = obj(body?.errors);
  if (errors) for (const v of Object.values(errors)) if (typeof v === 'string') messages.push(v);
  const text = messages.join(' ').trim();
  return text ? text.slice(0, 240) : null;
}

/** Why an answer is no result, in words; null when it is one. */
export function jiraProblem(site: JiraCredential, result: HttpResult): string | null {
  if (result.status === 200) return null;
  if (result.status === 401) {
    return `Jira did not accept the login for ${site.host} (HTTP 401): test the connection in Settings.`;
  }
  if (result.status === 403) {
    return `Jira will not let this login search ${site.host} (HTTP 403).`;
  }
  if (result.status === 400) {
    return `Jira refused the search: ${jiraSays(result) ?? 'HTTP 400'}`;
  }
  if (result.status >= 500) return `Jira at ${site.host} had a problem (HTTP ${result.status}).`;
  return `Jira at ${site.host} answered HTTP ${result.status}${jiraSays(result) ? `: ${jiraSays(result)}` : '.'}`;
}

/** One GET of the site's API with its login; a failure to reach it in words. */
export async function sendJira(
  http: HttpClient,
  site: JiraCredential,
  path: string,
  signal?: AbortSignal,
): Promise<HttpResult> {
  const auth = `Basic ${Buffer.from(`${site.email}:${site.token}`).toString('base64')}`;
  try {
    return await http.get(`${site.base}${path}`, { Authorization: auth }, null, signal);
  } catch (error) {
    if (error instanceof HttpError && error.kind === 'rate-limited') {
      throw new JiraSearchProblem(
        `Jira is limiting requests from this machine: try again shortly.`,
      );
    }
    if (error instanceof HttpError && error.timedOut) {
      throw new JiraSearchProblem(`${site.host} did not answer in time.`);
    }
    if (signal?.aborted) throw error;
    throw new JiraSearchProblem(`${site.host} could not be reached: check the network or VPN.`);
  }
}

/** One issue by its key; null when Jira has none the login can see. */
export async function getJira(
  http: HttpClient,
  site: JiraCredential,
  key: string,
  signal?: AbortSignal,
): Promise<TicketHit | null> {
  const result = await sendJira(
    http,
    site,
    `/rest/api/3/issue/${encodeURIComponent(key)}?fields=${JIRA_FIELDS}`,
    signal,
  );
  if (result.status === 404) return null;
  const problem = jiraProblem(site, result);
  if (problem) throw new JiraSearchProblem(problem);
  const issue = obj(result.body);
  return issue ? jiraHit(site.base, issue) : null;
}

/** The issues in `scope` matching what was typed, the most recently updated first. */
export async function searchJira(
  http: HttpClient,
  site: JiraCredential,
  scope: JiraScope,
  text: string,
  signal?: AbortSignal,
): Promise<TicketHit[]> {
  const key = jiraKey(text, scope.project);
  if (key) {
    const hit = await getJira(http, site, key, signal);
    return hit ? [hit] : [];
  }
  const params = new URLSearchParams({
    jql: jiraJql(scope, text),
    fields: JIRA_FIELDS,
    maxResults: String(HITS),
  });
  const result = await sendJira(http, site, `/rest/api/3/search/jql?${params}`, signal);
  const problem = jiraProblem(site, result);
  if (problem) throw new JiraSearchProblem(problem);
  const issues = obj(result.body)?.issues;
  return (Array.isArray(issues) ? issues : [])
    .map(obj)
    .filter((i) => i !== null)
    .map((i) => jiraHit(site.base, i))
    .filter((h): h is TicketHit => h !== null);
}
