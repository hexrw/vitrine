// The provider sync: fills in the pull requests and work items the work model
// only knows by address (title, state, CI, review, branches; title, state and
// type) from GitHub, GitLab and Jira, and links the work items a pull request
// closes or names. Cheap and polite: only what is due is asked (open pull
// requests and unfinished work items of recently active sessions every five
// minutes, the rest once a day, failures later each time), GitHub in batches
// of 25 per GraphQL query, conditional requests where the API has ETags, and a
// host whose rate limit is spent is left alone until it resets. In the
// background it runs only while a browser is connected (serve.ts).
import { and, eq, inArray, like } from 'drizzle-orm';
import type {
  LinkSource,
  ProviderHost,
  ProviderName,
  ProviderRun,
  ProviderRunCounts,
  ProviderSyncRequest,
  ProvidersResponse,
} from '../shared/types.ts';
import { atomic, type Db } from './db.ts';
import { keysIn, parseWorkItemUrl } from './forge.ts';
import { inferIssueKeys } from './issue-keys.ts';
import { type Credential, type Credentials, machineCredentials } from './providers/credentials.ts';
import { githubProvider } from './providers/github.ts';
import { gitlabProvider } from './providers/gitlab.ts';
import { type FetchLike, HttpClient, RateLimits } from './providers/http.ts';
import { jiraProvider } from './providers/jira.ts';
import type {
  Outcome,
  Provider,
  PullRequestFacts,
  PullRequestTarget,
  WorkItemFacts,
  WorkItemTarget,
} from './providers/types.ts';
import { workItemRemoved } from './removed.ts';
import * as t from './schema.ts';
import { timed } from './timed.ts';
import { linkWorkItemPullRequest, upsertWorkItem } from './work.ts';

type PullRow = typeof t.pullRequests.$inferSelect;
type ItemRow = typeof t.workItems.$inferSelect;

/** Open work of a recently active session. */
export const HOT_MS = 5 * 60_000;
/** Everything else. */
export const COLD_MS = 24 * 3_600_000;
/** A session counts as recently active this long after its last activity. */
export const RECENT_MS = 3 * 86_400_000;
/** At most this many records per run; the rest wait for the next one. */
export const MAX_PER_RUN = 300;
const TICK_MS = 60_000;
const FIRST_TICK_MS = 5_000;
const MAX_ERRORS = 10;

/** When a record is due: never tried at once; failures back off from 5 minutes to a day. */
export function dueAt(
  row: { syncAttemptAt: number | null; syncFailures: number },
  hot: boolean,
): number {
  if (row.syncAttemptAt === null) return 0;
  if (row.syncFailures > 0) {
    return row.syncAttemptAt + Math.min(COLD_MS, HOT_MS * 2 ** (row.syncFailures - 1));
  }
  return row.syncAttemptAt + (hot ? HOT_MS : COLD_MS);
}

/** A missing record (or one the token cannot see) is tried again about once a day. */
const MISSING_FAILURES = 9;

/** What a read that brought no facts leaves on a record. */
interface Attempt {
  fetchedAt?: number;
  syncAttemptAt: number;
  syncError: string | null;
  syncFailures: number;
}

/** The host a provider's API answers on, where its rate limit is kept. */
const apiHost = (provider: ProviderName, host: string) =>
  provider === 'github' && host === 'github.com' ? 'api.github.com' : host;

const emptyCounts = (): ProviderRunCounts => ({ checked: 0, changed: 0, failed: 0 });

export interface SyncOptions {
  credentials?: Credentials;
  fetch?: FetchLike;
  now?: () => number;
  /** Told which sessions a run changed something for. */
  onChange?: (sessionIds: string[]) => void;
  log?: (line: string) => void;
}

interface Group {
  provider: ProviderName;
  host: string;
  pulls: PullRow[];
  items: ItemRow[];
}

export class ProviderSync {
  readonly #db: Db;
  readonly #credentials: Credentials;
  readonly #limits: RateLimits;
  readonly #fetch: FetchLike | undefined;
  readonly #now: () => number;
  readonly #onChange: (sessionIds: string[]) => void;
  readonly #log: (line: string) => void;
  #running: Promise<ProviderRun> | null = null;
  #lastRun: ProviderRun | null = null;
  #clients = 0;
  #timer: ReturnType<typeof setInterval> | null = null;
  #first: ReturnType<typeof setTimeout> | null = null;
  #stopped = false;

  constructor(db: Db, options: SyncOptions = {}) {
    this.#db = db;
    this.#credentials = options.credentials ?? machineCredentials();
    this.#now = options.now ?? Date.now;
    this.#limits = new RateLimits(this.#now);
    this.#fetch = options.fetch;
    this.#onChange = options.onChange ?? (() => {});
    this.#log = options.log ?? ((line) => console.error(line));
  }

  get running(): boolean {
    return this.#running !== null;
  }

  get lastRun(): ProviderRun | null {
    return this.#lastRun;
  }

  /** Runs one refresh; while one is going, answers that one. */
  run(
    request: ProviderSyncRequest = {},
    trigger: ProviderRun['trigger'] = 'manual',
  ): Promise<ProviderRun> {
    if (this.#running) return this.#running;
    const running = this.#run(request, trigger).finally(() => {
      this.#running = null;
    });
    this.#running = running;
    return running;
  }

  /** The number of connected browsers: the background schedule runs only while there are some. */
  setClients(clients: number): void {
    this.#clients = clients;
    if (clients > 0 && !this.#timer && !this.#stopped) {
      const tick = () => {
        if (this.#running || this.#stopped) return;
        this.run({}, 'background').catch((error) => this.#log(`vitrine: provider sync: ${error}`));
      };
      this.#first = setTimeout(tick, FIRST_TICK_MS);
      this.#timer = setInterval(() => timed('provider sync', tick), TICK_MS);
    } else if (clients === 0) this.#clear();
  }

  stop(): void {
    this.#stopped = true;
    this.#clear();
  }

  #clear(): void {
    if (this.#timer) clearInterval(this.#timer);
    if (this.#first) clearTimeout(this.#first);
    this.#timer = null;
    this.#first = null;
  }

  // ------------------------------------------------------------- selection

  /** Sessions with activity in the last RECENT_MS, or still running. */
  #recentSessions(): Set<string> {
    const since = this.#now() - RECENT_MS;
    const rows = this.#db
      .select({
        id: t.sessions.id,
        status: t.sessions.status,
        updatedAt: t.sessions.updatedAt,
        statusAt: t.sessions.statusAt,
        endedAt: t.sessions.endedAt,
      })
      .from(t.sessions)
      .all();
    return new Set(
      rows
        .filter(
          (r) =>
            r.status !== 'ended' ||
            Math.max(r.updatedAt ?? 0, r.statusAt ?? 0, r.endedAt ?? 0) >= since,
        )
        .map((r) => r.id),
    );
  }

  /** The provider that reads this work item, or null when none does (unknown tracker, Linear). */
  #itemProvider(row: ItemRow): { provider: ProviderName; host: string } | null {
    if ((row.tracker === 'github' || row.tracker === 'gitlab') && row.host && row.scope) {
      return row.number === null ? null : { provider: row.tracker, host: row.host };
    }
    if (row.tracker === 'jira' && row.host) return { provider: 'jira', host: row.host };
    return null;
  }

  #select(request: ProviderSyncRequest): { pulls: PullRow[]; items: ItemRow[] } {
    const db = this.#db;
    const byIds = request.pullRequestIds !== undefined || request.workItemIds !== undefined;
    let pulls = db.select().from(t.pullRequests).all();
    let items = db
      .select()
      .from(t.workItems)
      .all()
      .filter((row) => this.#itemProvider(row) !== null);
    if (byIds) {
      const p = new Set(request.pullRequestIds ?? []);
      const w = new Set(request.workItemIds ?? []);
      return { pulls: pulls.filter((r) => p.has(r.id)), items: items.filter((r) => w.has(r.id)) };
    }
    if (request.all) return { pulls, items };
    const recent = this.#recentSessions();
    const linked = (rows: { sessionId: string; id: string }[]) =>
      new Set(rows.filter((r) => recent.has(r.sessionId)).map((r) => r.id));
    const hotPulls = linked(
      db
        .select({
          sessionId: t.sessionPullRequests.sessionId,
          id: t.sessionPullRequests.pullRequestId,
        })
        .from(t.sessionPullRequests)
        .all(),
    );
    const hotItems = linked(
      db
        .select({ sessionId: t.sessionWorkItems.sessionId, id: t.sessionWorkItems.workItemId })
        .from(t.sessionWorkItems)
        .all(),
    );
    const now = this.#now();
    const order = (a: { due: number; hot: boolean }, b: { due: number; hot: boolean }) =>
      Number(b.hot) - Number(a.hot) || a.due - b.due;
    const duePulls = pulls
      .map((row) => {
        const hot =
          hotPulls.has(row.id) &&
          (row.state === null || row.state === 'open' || row.state === 'draft');
        return { row, hot, due: dueAt(row, hot) };
      })
      .filter((c) => c.due <= now)
      .sort(order);
    const dueItems = items
      .map((row) => {
        const hot = hotItems.has(row.id) && row.stateCategory !== 'done';
        return { row, hot, due: dueAt(row, hot) };
      })
      .filter((c) => c.due <= now)
      .sort(order);
    pulls = duePulls.slice(0, MAX_PER_RUN).map((c) => c.row);
    items = dueItems.slice(0, Math.max(0, MAX_PER_RUN - pulls.length)).map((c) => c.row);
    return { pulls, items };
  }

  #groups(pulls: PullRow[], items: ItemRow[]): Map<string, Group> {
    const groups = new Map<string, Group>();
    const group = (provider: ProviderName, host: string) => {
      const key = `${provider} ${host}`;
      let g = groups.get(key);
      if (!g) {
        g = { provider, host, pulls: [], items: [] };
        groups.set(key, g);
      }
      return g;
    };
    for (const row of pulls) {
      if (row.forge === 'github' || row.forge === 'gitlab')
        group(row.forge, row.host).pulls.push(row);
    }
    for (const row of items) {
      const where = this.#itemProvider(row);
      if (where) group(where.provider, where.host).items.push(row);
    }
    return groups;
  }

  async #provider(name: ProviderName, host: string): Promise<Provider | null> {
    if (name === 'github') {
      const credential = await this.#credentials.github(host);
      return credential ? githubProvider(host, credential) : null;
    }
    if (name === 'gitlab') {
      const credential = await this.#credentials.gitlab(host);
      return credential ? gitlabProvider(host, credential) : null;
    }
    const credential = this.#credentials.jira(host);
    return credential && credential.host === host ? jiraProvider(credential) : null;
  }

  // ------------------------------------------------------------------- run

  async #run(request: ProviderSyncRequest, trigger: ProviderRun['trigger']): Promise<ProviderRun> {
    const run: ProviderRun = {
      startedAt: this.#now(),
      finishedAt: null,
      trigger,
      calls: 0,
      pullRequests: emptyCounts(),
      workItems: emptyCounts(),
      skipped: 0,
      errors: [],
    };
    const http = new HttpClient({
      limits: this.#limits,
      ...(this.#fetch ? { fetch: this.#fetch } : {}),
    });
    const changedPulls = new Set<string>();
    const changedItems = new Set<string>();
    // Keys that turn out to be a repository's own issues (issue-keys.ts) sync as those issues.
    try {
      for (const project of inferIssueKeys(this.#db)) {
        this.#log(`issue keys: ${project.issueKeyPrefix}-<n> are ${project.repoPath}'s issues`);
      }
    } catch (error) {
      this.#log(`issue keys: ${error instanceof Error ? error.message : String(error)}`);
    }
    const { pulls, items } = this.#select(request);
    for (const group of this.#groups(pulls, items).values()) {
      const provider = await this.#provider(group.provider, group.host);
      if (!provider || this.#limits.blockedUntil(apiHost(group.provider, group.host)) !== null) {
        run.skipped += group.pulls.length + group.items.length;
        continue;
      }
      if (group.pulls.length > 0 && provider.pullRequests) {
        const targets: PullRequestTarget[] = group.pulls.map((r) => ({
          id: r.id,
          repoPath: r.repoPath,
          number: r.number,
          etag: r.syncEtag,
          state: r.state,
        }));
        const outcomes = await provider.pullRequests(http, targets);
        for (const row of group.pulls) {
          const outcome = outcomes.get(row.id);
          if (!outcome) continue;
          const label = `${group.host} ${row.repoPath}${row.forge === 'gitlab' ? '!' : '#'}${row.number}`;
          this.#count(run, run.pullRequests, outcome, label);
          if (this.#applyPull(row, outcome)) {
            changedPulls.add(row.id);
            run.pullRequests.changed++;
          }
        }
      }
      if (group.items.length > 0 && provider.workItems) {
        const targets: WorkItemTarget[] = group.items.map((r) => ({
          id: r.id,
          scope: r.scope,
          number: r.number,
          key: r.key,
          etag: r.syncEtag,
        }));
        const outcomes = await provider.workItems(http, targets);
        for (const row of group.items) {
          const outcome = outcomes.get(row.id);
          if (!outcome) continue;
          const label = `${group.host} ${row.scope ? `${row.scope}${row.key}` : row.key}`;
          this.#count(run, run.workItems, outcome, label);
          if (this.#applyItem(row, outcome)) {
            changedItems.add(row.id);
            run.workItems.changed++;
          }
        }
      }
    }
    run.calls = http.calls;
    run.finishedAt = this.#now();
    this.#lastRun = run;
    const sessions = this.#sessionsOf(changedPulls, changedItems);
    if (changedPulls.size + changedItems.size > 0) this.#onChange(sessions);
    return run;
  }

  #count(
    run: ProviderRun,
    counts: ProviderRunCounts,
    outcome: Outcome<unknown>,
    label: string,
  ): void {
    if (outcome.kind === 'limited') {
      run.skipped++;
      return;
    }
    if (outcome.kind === 'missing' || outcome.kind === 'failed') {
      counts.failed++;
      if (run.errors.length < MAX_ERRORS) run.errors.push(`${label}: ${outcome.error}`);
      return;
    }
    counts.checked++;
  }

  /** What a failed or unchanged read leaves on the record. Null for a skipped one. */
  #attempt(
    row: { syncFailures: number; fetchedAt: number | null },
    outcome: Outcome<unknown>,
  ): Attempt | null {
    const now = this.#now();
    switch (outcome.kind) {
      case 'limited':
        return null;
      case 'unchanged':
        return { fetchedAt: now, syncAttemptAt: now, syncError: null, syncFailures: 0 };
      case 'missing':
        return {
          syncAttemptAt: now,
          syncError: outcome.error.slice(0, 300),
          syncFailures: Math.max(row.syncFailures + 1, MISSING_FAILURES),
        };
      case 'failed':
        return {
          syncAttemptAt: now,
          syncError: outcome.error.slice(0, 300),
          syncFailures: row.syncFailures + 1,
        };
      case 'ok':
        return null;
    }
  }

  /** Stores what was read of a pull request; true when something the board shows changed. */
  #applyPull(row: PullRow, outcome: Outcome<PullRequestFacts>): boolean {
    const db = this.#db;
    if (outcome.kind !== 'ok') {
      const set = this.#attempt(row, outcome);
      if (set) db.update(t.pullRequests).set(set).where(eq(t.pullRequests.id, row.id)).run();
      return false;
    }
    const now = this.#now();
    const f = outcome.facts;
    return atomic(db, () => {
      const changed =
        f.title !== row.title ||
        f.state !== row.state ||
        f.ciState !== row.ciState ||
        f.reviewState !== row.reviewState ||
        f.sourceBranch !== row.sourceBranch ||
        f.targetBranch !== row.targetBranch;
      db.update(t.pullRequests)
        .set({
          title: f.title,
          state: f.state,
          ciState: f.ciState,
          reviewState: f.reviewState,
          sourceBranch: f.sourceBranch,
          targetBranch: f.targetBranch,
          fetchedAt: now,
          syncAttemptAt: now,
          syncError: null,
          syncFailures: 0,
          syncEtag: outcome.etag ?? row.syncEtag,
          ...(changed ? { updatedAt: now } : {}),
        })
        .where(eq(t.pullRequests.id, row.id))
        .run();
      let linked = 0;
      for (const url of f.closes ?? []) {
        const address = parseWorkItemUrl(url);
        if (address && !workItemRemoved(db, address.ref)) {
          linked += this.#link(upsertWorkItem(db, address).id, row.id, 'provider');
        }
      }
      linked += this.#linkKeys(row.id, f.title, f.sourceBranch);
      return changed || linked > 0;
    });
  }

  /** Links the work items whose keys a pull request's title or source branch names. */
  #linkKeys(pullId: string, title: string | null, branch: string | null): number {
    const keys = new Set(keysIn(title));
    // Branches are often lower case (prj-1176-fix-cart): any case, but only keys already known.
    for (const key of keysIn(branch?.toUpperCase() ?? null)) keys.add(key);
    if (keys.size === 0) return 0;
    const known = this.#db
      .select({ id: t.workItems.id })
      .from(t.workItems)
      .where(inArray(t.workItems.ref, [...keys]))
      .all();
    let linked = 0;
    for (const item of known) linked += this.#link(item.id, pullId, 'title');
    return linked;
  }

  /** 1 when the link is new. */
  #link(workItemId: string, pullRequestId: string, source: LinkSource): number {
    const before = this.#db
      .select({ id: t.workItemPullRequests.workItemId })
      .from(t.workItemPullRequests)
      .where(
        and(
          eq(t.workItemPullRequests.workItemId, workItemId),
          eq(t.workItemPullRequests.pullRequestId, pullRequestId),
        ),
      )
      .get();
    if (before) return 0;
    linkWorkItemPullRequest(this.#db, workItemId, pullRequestId, source);
    return 1;
  }

  /** Stores what was read of a work item; true when something the board shows changed. */
  #applyItem(row: ItemRow, outcome: Outcome<WorkItemFacts>): boolean {
    const db = this.#db;
    if (outcome.kind !== 'ok') {
      const set = this.#attempt(row, outcome);
      if (set) db.update(t.workItems).set(set).where(eq(t.workItems.id, row.id)).run();
      return false;
    }
    const now = this.#now();
    const f = outcome.facts;
    const changed =
      f.title !== row.title ||
      f.state !== row.state ||
      f.stateCategory !== row.stateCategory ||
      f.type !== row.type;
    db.update(t.workItems)
      .set({
        title: f.title,
        state: f.state,
        stateCategory: f.stateCategory,
        type: f.type,
        fetchedAt: now,
        syncAttemptAt: now,
        syncError: null,
        syncFailures: 0,
        syncEtag: outcome.etag ?? row.syncEtag,
        ...(changed ? { updatedAt: now } : {}),
      })
      .where(eq(t.workItems.id, row.id))
      .run();
    if (changed && f.title && row.title === null && /^[A-Z]/.test(row.key)) {
      // A work item learning its title can also be named by pull requests already known.
      const pulls = db
        .select({ id: t.pullRequests.id, title: t.pullRequests.title })
        .from(t.pullRequests)
        .where(like(t.pullRequests.title, `%${row.key}%`))
        .all();
      for (const pull of pulls)
        if (keysIn(pull.title).includes(row.key)) this.#link(row.id, pull.id, 'title');
    }
    return changed;
  }

  /** The sessions linked to these pull requests and work items, or to pull requests carrying them. */
  #sessionsOf(changedPulls: Set<string>, items: Set<string>): string[] {
    const ids = new Set<string>();
    const pulls = new Set(changedPulls);
    if (items.size > 0) {
      for (const r of this.#db
        .select({ id: t.workItemPullRequests.pullRequestId })
        .from(t.workItemPullRequests)
        .where(inArray(t.workItemPullRequests.workItemId, [...items]))
        .all()) {
        pulls.add(r.id);
      }
    }
    if (pulls.size > 0) {
      for (const r of this.#db
        .select({ id: t.sessionPullRequests.sessionId })
        .from(t.sessionPullRequests)
        .where(inArray(t.sessionPullRequests.pullRequestId, [...pulls]))
        .all()) {
        ids.add(r.id);
      }
    }
    if (items.size > 0) {
      for (const r of this.#db
        .select({ id: t.sessionWorkItems.sessionId })
        .from(t.sessionWorkItems)
        .where(inArray(t.sessionWorkItems.workItemId, [...items]))
        .all()) {
        ids.add(r.id);
      }
    }
    return [...ids].sort();
  }

  // ---------------------------------------------------------------- status

  async status(): Promise<ProvidersResponse> {
    const db = this.#db;
    const hosts = new Map<string, ProviderHost>();
    // Each host's credential, asked for as the host is first seen and awaited together below (a
    // login gh or glab keeps is a child process).
    const credentials = new Map<ProviderHost, Promise<Credential | null>>();
    const entry = (provider: ProviderName, host: string) => {
      const key = `${provider} ${host}`;
      let h = hosts.get(key);
      if (!h) {
        h = {
          provider,
          host,
          configured: false,
          source: null,
          pullRequests: 0,
          workItems: 0,
          failing: 0,
          rateLimitedUntil: this.#limits.blockedUntil(apiHost(provider, host)),
        };
        hosts.set(key, h);
        credentials.set(
          h,
          Promise.resolve(
            provider === 'github'
              ? this.#credentials.github(host)
              : provider === 'gitlab'
                ? this.#credentials.gitlab(host)
                : this.#credentials.jira(host),
          ),
        );
      }
      return h;
    };
    for (const row of db.select().from(t.pullRequests).all()) {
      if (row.forge !== 'github' && row.forge !== 'gitlab') continue;
      const h = entry(row.forge, row.host);
      h.pullRequests++;
      if (row.syncError !== null) h.failing++;
    }
    let untouched = 0;
    for (const row of db.select().from(t.workItems).all()) {
      const where = this.#itemProvider(row);
      if (!where) {
        untouched++;
        continue;
      }
      const h = entry(where.provider, where.host);
      h.workItems++;
      if (row.syncError !== null) h.failing++;
    }
    for (const host of this.#credentials.jiraHosts?.() ?? []) entry('jira', host);
    await Promise.all(
      [...credentials].map(async ([h, credential]) => {
        const found = await credential;
        h.configured =
          found !== null &&
          (h.provider !== 'jira' || this.#credentials.jira(h.host)?.host === h.host);
        h.source = h.configured ? (found?.source ?? null) : null;
      }),
    );
    return {
      hosts: [...hosts.values()].sort(
        (a, b) => a.provider.localeCompare(b.provider) || a.host.localeCompare(b.host),
      ),
      untouched,
      background: this.#clients > 0 && !this.#stopped,
      running: this.running,
      lastRun: this.#lastRun,
      now: this.#now(),
    };
  }
}

/** One line per host for `vitrine doctor` and `vitrine sync --providers`. */
export function hostLine(h: ProviderHost): string {
  const records = [
    h.pullRequests > 0 ? `${h.pullRequests} pull requests` : '',
    h.workItems > 0 ? `${h.workItems} work items` : '',
    h.failing > 0 ? `${h.failing} failing` : '',
  ]
    .filter(Boolean)
    .join(', ');
  const how = h.configured ? `configured (${h.source})` : 'not configured';
  return `${h.provider} ${h.host}: ${how}${records ? `; ${records}` : ''}`;
}
