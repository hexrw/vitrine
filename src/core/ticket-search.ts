// The issue search behind the New session dialog's Ticket field: one interface, a provider per
// ticket source behind it.
//
//   search(project, source, text) -> the source's issues matching the text (its recent open ones
//                                    when there is none; that one issue when it is a key)
//   get(project, source, key)     -> one issue by its key, or nothing
//
// Each answer carries the source's label (what it searched) and, when it could not be searched,
// the reason in words instead of throwing: the dialog shows one source's trouble beside the other
// source's results and never stops a key from being typed by hand. Which sources a project has
// is ticket-sources.ts; the providers are providers/github-search.ts (GraphQL, the provider sync's
// GitHub login) and providers/jira-search.ts (REST v3, a connected site's login). Every request has
// a deadline and stops when the page's request is cancelled (a search typed further).
import type {
  HostedTicketSearchResponse,
  TicketHit,
  TicketSourceName,
  TicketSourceState,
} from '../shared/types.ts';
import type { Db } from './db.ts';
import {
  type Credentials,
  type JiraCredential,
  jiraSites,
  machineCredentials,
} from './providers/credentials.ts';
import { getGitHub, githubNumber, SearchProblem, searchGitHub } from './providers/github-search.ts';
import { GitLabProblem, getGitLab, searchGitLab } from './providers/gitlab-issues.ts';
import { type FetchLike, HttpClient, RateLimits } from './providers/http.ts';
import { getJira, JiraSearchProblem, jiraKey, searchJira } from './providers/jira-search.ts';
import { redact } from './redact.ts';
import { type SourcePlan, sourcePlan } from './ticket-sources.ts';

/** How long a provider has to answer one search. */
const SEARCH_TIMEOUT_MS = 8000;

/** One ticket source of one project, as the layer asks it. */
export interface TicketProvider {
  source: TicketSourceName;
  /** What it searches, in words. */
  label: string;
  search(text: string, signal?: AbortSignal): Promise<TicketHit[]>;
  get(key: string, signal?: AbortSignal): Promise<TicketHit | null>;
}

export interface TicketSearchOptions {
  /** GitHub's and GitLab's logins (the provider sync's by default). */
  credentials?: Credentials;
  /** How GitHub is reached (tests hand their own answers). */
  githubFetch?: FetchLike;
  /** How GitLab is reached. */
  gitlabFetch?: FetchLike;
  /** How Jira is reached. */
  jiraFetch?: FetchLike;
  /** The Jira sites with a login (the environment, secrets.env, Settings by default). */
  jiraSites?: () => JiraCredential[];
  timeoutMs?: number;
}

/** A provider's failure in words, without anything that could be a secret. */
const said = (error: unknown) => redact(error instanceof Error ? error.message : String(error));

export class TicketSearch {
  readonly #credentials: Credentials;
  readonly #github: HttpClient;
  readonly #gitlab: HttpClient;
  readonly #jira: HttpClient;
  readonly #sites: () => JiraCredential[];

  constructor(options: TicketSearchOptions = {}) {
    this.#credentials = options.credentials ?? machineCredentials();
    const limits = new RateLimits();
    const timeoutMs = options.timeoutMs ?? SEARCH_TIMEOUT_MS;
    this.#github = new HttpClient({ fetch: options.githubFetch, limits, timeoutMs });
    // Their answers are never followed elsewhere: a login stays with its own host.
    const own = { limits, timeoutMs, redirect: 'manual' } as const;
    this.#gitlab = new HttpClient({ fetch: options.gitlabFetch, ...own });
    this.#jira = new HttpClient({ fetch: options.jiraFetch, ...own });
    this.#sites = options.jiraSites ?? jiraSites;
  }

  /** What the project's sources are, and why one cannot be searched; null for no such project. */
  plan(db: Db, projectId: string): SourcePlan | null {
    return sourcePlan(db, projectId, this.#sites());
  }

  /**
   * The sources for the tickets answer: those the dialog searches, and those left on Automatic
   * that cannot be searched, with why (no GitHub remote, no Jira site connected), so the field
   * says where its list could come from. One the owner turned off is left out.
   */
  sources(db: Db, projectId: string): TicketSourceState[] | null {
    const plan = this.plan(db, projectId);
    return plan ? plan.view.sources.filter((s) => s.on || (!s.set && s.problem)) : null;
  }

  /** The provider of one source of the project; why not, in words, when it has none. */
  async provider(plan: SourcePlan, source: TicketSourceName): Promise<TicketProvider | string> {
    const state = plan.view.sources.find((s) => s.source === source);
    if (!state?.on) return state?.problem ?? `${label(source)} is not searched for this project.`;
    if (source === 'github') {
      const { host, repo } = plan.github;
      if (!host || !repo) return 'Its repository is not on GitHub.';
      const credential = await this.#credentials.github(host);
      if (!credential) {
        return `GitHub is not logged in on this machine: run gh auth login where Vitrine runs.`;
      }
      const http = this.#github;
      return {
        source,
        label: state.label ?? repo,
        search: (text, signal) => searchGitHub(http, host, credential, repo, text, signal),
        get: async (key, signal) => {
          const number = githubNumber(key);
          return number === null ? null : getGitHub(http, host, credential, repo, number, signal);
        },
      };
    }
    if (source === 'gitlab') {
      const { host, repo } = plan.gitlab;
      if (!host || !repo) return 'Its repository is not on GitLab.';
      const credential = await this.#credentials.gitlab(host);
      if (!credential) {
        return `GitLab is not logged in on this machine for ${host}: connect it in Settings, Connections.`;
      }
      const of = { http: this.#gitlab, host, credential, repo };
      return {
        source,
        label: state.label ?? repo,
        search: (text, signal) => searchGitLab(of, text, signal),
        get: async (key, signal) => {
          const number = githubNumber(key);
          return number === null ? null : getGitLab(of, number, signal);
        },
      };
    }
    const { site, project, jql } = plan.jira;
    if (!site) return state.problem ?? 'No Jira site is connected.';
    const http = this.#jira;
    return {
      source,
      label: state.label ?? site.host,
      search: (text, signal) => searchJira(http, site, { project, jql }, text, signal),
      get: async (key, signal) => {
        const wanted = jiraKey(key, project);
        return wanted ? getJira(http, site, wanted, signal) : null;
      },
    };
  }

  /** One source's issues matching `text` (or the key typed); null for no such project. */
  async search(
    db: Db,
    projectId: string,
    source: TicketSourceName,
    text: string,
    signal?: AbortSignal,
  ): Promise<HostedTicketSearchResponse | null> {
    const plan = this.plan(db, projectId);
    if (!plan) return null;
    return this.#ask(plan, source, (p) => p.search(text.trim().slice(0, 200), signal));
  }

  /** One issue of one source by its key; null for no such project. */
  async get(
    db: Db,
    projectId: string,
    source: TicketSourceName,
    key: string,
    signal?: AbortSignal,
  ): Promise<HostedTicketSearchResponse | null> {
    const plan = this.plan(db, projectId);
    if (!plan) return null;
    return this.#ask(plan, source, async (p) => {
      const hit = await p.get(key.trim(), signal);
      return hit ? [hit] : [];
    });
  }

  async #ask(
    plan: SourcePlan,
    source: TicketSourceName,
    run: (provider: TicketProvider) => Promise<TicketHit[]>,
  ): Promise<HostedTicketSearchResponse> {
    const provider = await this.provider(plan, source);
    if (typeof provider === 'string') return { source, label: null, hits: [], problem: provider };
    try {
      const hits = await run(provider);
      return { source, label: provider.label, hits, problem: null };
    } catch (error) {
      const known =
        error instanceof SearchProblem ||
        error instanceof GitLabProblem ||
        error instanceof JiraSearchProblem;
      return {
        source,
        label: provider.label,
        hits: [],
        problem: known ? said(error) : `${label(source)} could not be searched: ${said(error)}`,
      };
    }
  }
}

const NAMES: Record<TicketSourceName, string> = {
  github: 'GitHub',
  gitlab: 'GitLab',
  jira: 'Jira',
};
const label = (source: TicketSourceName) => NAMES[source];
