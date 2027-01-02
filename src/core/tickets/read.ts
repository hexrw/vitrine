// Asks the trackers for a project's tickets and keeps what they say (docs/tickets-board.md,
// "Reading"). Only when somebody asks, with the board open: nothing here runs by itself. The
// sources are those of the project's Ticket sources (ticket-sources.ts), GitHub and Jira, each read
// with the login its search uses (ticket-search.ts) and kept by itself (keep.ts), so one that fails
// leaves the other alone.
//
// Who asks at the same time shares one reading, and what was read a moment ago is not read again:
// several pages open on one board cost what one does.
import type { TicketSourceName } from '../../shared/types.ts';
import type { Db } from '../db.ts';
import {
  type Credentials,
  type JiraCredential,
  jiraSites,
  machineCredentials,
} from '../providers/credentials.ts';
import { readGitHubIssues } from '../providers/github-issues.ts';
import { SearchProblem } from '../providers/github-search.ts';
import { type FetchLike, HttpClient, RateLimits } from '../providers/http.ts';
import type { IssueReading } from '../providers/issues.ts';
import { readJiraIssues } from '../providers/jira-issues.ts';
import { JiraSearchProblem } from '../providers/jira-search.ts';
import { redact } from '../redact.ts';
import { type SourcePlan, sourcePlan } from '../ticket-sources.ts';
import { keepFailure, keepReading, lastReads } from './keep.ts';

/** Read this lately, a source is not asked again. */
export const FRESH_MS = 20_000;
/** Not even by the Refresh button, nor after a failure. */
export const AGAIN_MS = 5_000;

export interface TicketReaderOptions {
  /** GitHub's logins (the provider sync's by default). */
  credentials?: Credentials;
  /** How GitHub and Jira are reached (tests hand their own answers). */
  githubFetch?: FetchLike;
  jiraFetch?: FetchLike;
  /** The Jira sites with a login (the environment, secrets.env, Settings by default). */
  jiraSites?: () => JiraCredential[];
  timeoutMs?: number;
  now?: () => number;
}

/** The sources a project's board shows, each with what is asked of it: another one starts anew. */
export function scopesOf(plan: SourcePlan): Map<TicketSourceName, string> {
  const scopes = new Map<TicketSourceName, string>();
  const { github, jira } = plan;
  if (github.on && github.host && github.repo) {
    scopes.set('github', `${github.host}/${github.repo}`);
  }
  if (jira.on && jira.site) {
    const what = jira.jql ? `filter ${jira.jql}` : jira.project ? `project ${jira.project}` : 'all';
    scopes.set('jira', `${jira.site.host} ${what}`);
  }
  return scopes;
}

const NAMES: Record<TicketSourceName, string> = { github: 'GitHub', jira: 'Jira' };

/** Why a source could not be read, in words without anything that could be a secret. */
function problemOf(source: TicketSourceName, error: unknown): string {
  const words = redact(error instanceof Error ? error.message : String(error));
  const known = error instanceof SearchProblem || error instanceof JiraSearchProblem;
  return (known ? words : `${NAMES[source]} could not be read: ${words}`).slice(0, 400);
}

export class TicketReader {
  readonly #credentials: Credentials;
  readonly #github: HttpClient;
  readonly #jira: HttpClient;
  readonly #sites: () => JiraCredential[];
  readonly #now: () => number;
  /** The readings under way, by project and what each asks. */
  readonly #running = new Map<string, Promise<boolean>>();

  constructor(options: TicketReaderOptions = {}) {
    this.#credentials = options.credentials ?? machineCredentials();
    this.#now = options.now ?? Date.now;
    const limits = new RateLimits(this.#now);
    const { timeoutMs } = options;
    this.#github = new HttpClient({ fetch: options.githubFetch, limits, timeoutMs });
    // A Jira site's answers are never followed elsewhere: its login stays with it.
    this.#jira = new HttpClient({
      fetch: options.jiraFetch,
      limits,
      timeoutMs,
      redirect: 'manual',
    });
    this.#sites = options.jiraSites ?? jiraSites;
  }

  /** The project's sources as they are set now; null for no such project. Asks nobody. */
  plan(db: Db, projectId: string): SourcePlan | null {
    return sourcePlan(db, projectId, this.#sites());
  }

  /**
   * Reads what is not fresh and keeps it. `now`: the owner pressed Refresh, and what was read a
   * moment ago is read again. Resolves, never rejects, to whether the board changed by it.
   */
  read(
    db: Db,
    projectId: string,
    plan: SourcePlan,
    { now = false }: { now?: boolean } = {},
  ): Promise<boolean> {
    const scopes = scopesOf(plan);
    const key = JSON.stringify([projectId, ...scopes]);
    const running = this.#running.get(key);
    if (running) return running;
    const at = this.#now();
    const last = lastReads(db, projectId);
    const due = [...scopes].filter(([source, scope]) => {
      const row = last.get(source);
      if (!row || row.scope !== scope) return true;
      if (at - row.triedAt < AGAIN_MS) return false;
      return now || row.problem !== null || at - (row.readAt ?? 0) >= FRESH_MS;
    });
    if (due.length === 0) return Promise.resolve(false);
    const reading = Promise.all(
      due.map(([source, scope]) => this.#readOne(db, projectId, plan, source, scope)),
    )
      .then((changed) => changed.includes(true))
      .finally(() => this.#running.delete(key));
    this.#running.set(key, reading);
    return reading;
  }

  async #readOne(
    db: Db,
    projectId: string,
    plan: SourcePlan,
    source: TicketSourceName,
    scope: string,
  ): Promise<boolean> {
    const of = { projectId, source, scope };
    let reading: IssueReading;
    try {
      reading = await (source === 'github' ? this.#askGitHub(plan) : this.#askJira(plan));
    } catch (error) {
      return keepFailure(db, of, problemOf(source, error), this.#now());
    }
    return keepReading(db, of, reading, this.#now());
  }

  async #askGitHub({ github: { host, repo } }: SourcePlan): Promise<IssueReading> {
    if (!host || !repo) throw new SearchProblem('Its repository is not on GitHub.');
    const credential = await this.#credentials.github(host);
    if (!credential) {
      throw new SearchProblem(
        `GitHub is not logged in on this machine for ${host}: connect it in Settings, Connections.`,
      );
    }
    return readGitHubIssues(this.#github, host, credential, repo, this.#now());
  }

  async #askJira({ jira: { site, project, jql } }: SourcePlan): Promise<IssueReading> {
    if (!site) throw new JiraSearchProblem('No Jira site is connected.');
    return readJiraIssues(this.#jira, site, { project, jql });
  }
}
