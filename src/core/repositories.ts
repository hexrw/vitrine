// GitHub for the New session dialog: whether this machine can clone from it (the GitHub CLI, the
// hosts it is logged in to, as which account, with which scopes), the account's repositories to
// choose from, what a repository typed is and where it is already, and the clone itself. Listing
// reads GitHub with the login the provider sync uses (src/core/providers/credentials.ts: Vitrine's
// own secret, else `gh auth token`), read-only, through the provider http layer; cloning runs gh
// (src/core/clone.ts). The token never leaves this process but to its own host's API.

import { join } from 'node:path';
import type {
  HostedForgeAccount,
  HostedGitHubResponse,
  HostedRepositoriesResponse,
  HostedRepositoryRef,
  HostedRepositoryResponse,
} from '../shared/types.ts';
import {
  CloneError,
  Clones,
  type ClonesOptions,
  clonesHere,
  freeFolder,
  parseRepository,
  usualParent,
} from './clone.ts';
import type { Db } from './db.ts';
import {
  type CloneTool,
  type CommandRunner,
  GH,
  spawnCommand,
  type ToolLogin,
  toolLogins,
} from './forge-cli.ts';
import { type Credential, type Credentials, machineCredentials } from './providers/credentials.ts';
import {
  ForgeReadError,
  githubRepositories,
  githubRepository,
  githubViewer,
} from './providers/github-repos.ts';
import { type FetchLike, HttpClient, RateLimits } from './providers/http.ts';

/** How long what gh says of its logins is kept. */
const STATUS_MS = 30_000;
/** How long an account's organisations are kept. */
const ORGS_MS = 10 * 60_000;
const CURSOR = /^[A-Za-z0-9+/=_:-]{1,200}$/;

export interface GitHubAccessOptions extends ClonesOptions {
  credentials?: Credentials;
  fetch?: FetchLike;
  /** The gh executable; null when it is not installed. Looked up on the PATH by default. */
  gh?: () => string | null;
  /** Runs gh (its status and its clones). */
  run?: CommandRunner;
  now?: () => number;
}

export class GitHubAccess {
  readonly clones: Clones;
  readonly tool: CloneTool = GH;
  readonly #credentials: Credentials;
  readonly #http: HttpClient;
  readonly #gh: () => string | null;
  readonly #run: CommandRunner;
  readonly #now: () => number;
  #status: { at: number; logins: Promise<ToolLogin[] | null>; path: string | null } | null = null;
  readonly #orgs = new Map<
    string,
    { at: number; value: Promise<{ login: string | null; organizations: string[] }> }
  >();

  constructor(options: GitHubAccessOptions = {}) {
    this.#credentials = options.credentials ?? machineCredentials();
    this.#now = options.now ?? Date.now;
    this.#http = new HttpClient({ fetch: options.fetch, limits: new RateLimits(this.#now) });
    this.#gh = options.gh ?? (() => Bun.which(GH.command));
    this.#run = options.run ?? spawnCommand;
    this.clones = new Clones({ ...options, run: this.#run });
    // What clones a stopped server left behind goes as this one starts.
    void this.clones.sweep().catch(() => 0);
  }

  /** The gh executable, or why there is none. */
  #command(): string {
    const path = this.#gh();
    if (!path) {
      const install = this.tool.install();
      throw new CloneError(
        `${capital(this.tool.label)} is not installed where Vitrine runs${install ? `: install it (${install}), then run gh auth login` : ''}.`,
        503,
      );
    }
    return path;
  }

  /** gh's logins, asked again after STATUS_MS (or when gh appeared or went). */
  #logins(): { path: string | null; logins: Promise<ToolLogin[] | null> } {
    const path = this.#gh();
    const now = this.#now();
    if (!this.#status || this.#status.path !== path || now - this.#status.at > STATUS_MS) {
      const logins = path
        ? toolLogins(this.tool, path, this.#run).catch(() => null)
        : Promise.resolve([]);
      this.#status = { at: now, logins, path };
    }
    return { path, logins: this.#status.logins };
  }

  /** The account's login and organisations, from GitHub; nothing known when it cannot be read. */
  #viewer(host: string): Promise<{ login: string | null; organizations: string[] }> {
    const hit = this.#orgs.get(host);
    const now = this.#now();
    if (hit && now - hit.at < ORGS_MS) return hit.value;
    const nobody: { login: string | null; organizations: string[] } = {
      login: null,
      organizations: [],
    };
    const value = Promise.resolve(this.#credentials.github(host))
      .then((credential) => (credential ? githubViewer(this.#http, host, credential) : nobody))
      .catch(() => nobody);
    this.#orgs.set(host, { at: now, value });
    return value;
  }

  /**
   * Whether repositories can be cloned here, from which hosts, as whom; and where they go. `fresh`
   * asks gh again now (Check again, after a login), whatever was asked lately.
   */
  async status(db: Db, fresh = false): Promise<HostedGitHubResponse> {
    if (fresh) {
      this.#status = null;
      this.#orgs.clear();
    }
    const parent = usualParent(db);
    const { path, logins } = this.#logins();
    if (!path) {
      const install = this.tool.install();
      return {
        cli: false,
        accounts: [],
        problem: `${capital(this.tool.label)} is not installed where Vitrine runs.`,
        fix: install,
        parent,
      };
    }
    const found = await logins;
    if (found === null) {
      return {
        cli: true,
        accounts: [],
        problem: 'gh could not say which hosts it is logged in to: update it, then try again.',
        fix: process.platform === 'darwin' ? 'brew upgrade gh' : null,
        parent,
      };
    }
    const accounts = await Promise.all(
      found
        .sort((a, b) =>
          a.host === 'github.com' ? -1 : b.host === 'github.com' ? 1 : a.host.localeCompare(b.host),
        )
        .map(async (login): Promise<HostedForgeAccount> => {
          const viewer = await this.#viewer(login.host);
          const broken = login.state === 'error';
          const listsPrivate =
            login.scopes === null || login.scopes.includes(this.tool.privateScope ?? 'repo');
          return {
            forge: 'github',
            host: login.host,
            login: login.login ?? viewer.login,
            organizations: viewer.organizations,
            scopes: login.scopes,
            privateRepositories: listsPrivate,
            protocol: login.protocol,
            problem: broken
              ? `gh’s login to ${login.host} no longer works${login.error ? `: ${login.error}` : ''}.`
              : null,
            fix: broken
              ? this.tool.login(login.host)
              : listsPrivate
                ? null
                : this.tool.addScope(login.host),
          };
        }),
    );
    const usable = accounts.some((a) => !a.problem);
    return {
      cli: true,
      accounts,
      problem:
        accounts.length === 0
          ? 'gh is not logged in to GitHub.'
          : usable
            ? null
            : (accounts[0]?.problem ?? null),
      fix: accounts.length === 0 ? this.tool.login() : usable ? null : (accounts[0]?.fix ?? null),
      parent,
    };
  }

  /** The hosts gh is logged in to, whose login works. */
  async #hosts(): Promise<string[]> {
    const { path, logins } = this.#logins();
    if (!path) return [];
    return ((await logins) ?? []).filter((l) => l.state !== 'error').map((l) => l.host);
  }

  async #credential(host: string): Promise<Credential> {
    const credential = await this.#credentials.github(host);
    if (!credential) {
      throw new CloneError(
        `Vitrine has no GitHub login for ${host}: run ${this.tool.login(host)}.`,
        503,
      );
    }
    return credential;
  }

  /** One page of the account's repositories on a host gh is logged in to. */
  async repositories(host: string, after: string | null): Promise<HostedRepositoriesResponse> {
    const wanted = host.trim().toLowerCase() || 'github.com';
    if (!(await this.#hosts()).includes(wanted)) {
      throw new CloneError(
        `gh is not logged in to ${wanted}: run ${this.tool.login(wanted)}.`,
        503,
      );
    }
    if (after !== null && !CURSOR.test(after)) throw new CloneError('Not a page of repositories.');
    try {
      const credential = await this.#credential(wanted);
      const page = await githubRepositories(this.#http, wanted, credential, after);
      return { host: wanted, ...page };
    } catch (error) {
      if (error instanceof ForgeReadError) throw new CloneError(error.message, 503);
      throw error;
    }
  }

  /** A repository typed or chosen: what it reads as, what GitHub says of it, where it is already. */
  async repository(db: Db, input: string): Promise<HostedRepositoryResponse> {
    const parsed = parseRepository(input, await this.#hosts());
    const repository = parsed.repository;
    if (!repository) {
      return {
        repository: null,
        found: null,
        problem: parsed.problem,
        own: null,
        here: [],
        destination: null,
      };
    }
    let found: HostedRepositoryResponse['found'] = null;
    let problem: string | null = null;
    try {
      found = await githubRepository(
        this.#http,
        repository.host,
        await this.#credential(repository.host),
        repository.owner,
        repository.name,
      );
      if (!found) {
        problem = `${repository.host} has no repository ${repository.owner}/${repository.name}, or this login cannot see it.`;
      }
    } catch (error) {
      if (!(error instanceof ForgeReadError || error instanceof CloneError)) throw error;
      problem = error.message;
    }
    // GitHub's own spelling of it, when it answered.
    const ref: HostedRepositoryRef = found
      ? { forge: 'github', host: found.host, owner: found.owner, name: found.name }
      : repository;
    const usual = join(usualParent(db), ref.name);
    const viewer = await this.#viewer(ref.host);
    const mine = [viewer.login, ...viewer.organizations]
      .filter((x): x is string => !!x)
      .map((x) => x.toLowerCase());
    return {
      repository: ref,
      found,
      problem,
      own: mine.length > 0 ? mine.includes(ref.owner.toLowerCase()) : null,
      here: clonesHere(db, ref, usual),
      // Where it would go, free: beside a copy already there (or anything else) when that is taken.
      destination: freeFolder(usual),
    };
  }

  /** What a clone request reads as, refused before anything runs when it may not go ahead. */
  async prepare(input: string): Promise<{ command: string; repository: HostedRepositoryRef }> {
    const command = this.#command();
    const hosts = await this.#hosts();
    if (hosts.length === 0) {
      throw new CloneError(`gh is not logged in to GitHub: run ${this.tool.login()}.`, 503);
    }
    const parsed = parseRepository(input, hosts);
    if (!parsed.repository) {
      const problem = parsed.problem ?? 'Not a repository.';
      throw new CloneError(problem, problem.startsWith('gh is not logged in') ? 503 : 400);
    }
    return { command, repository: parsed.repository };
  }
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
