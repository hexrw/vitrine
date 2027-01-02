// Where each provider's login comes from, the one place each provider resolves it: Vitrine's own
// secrets first (environment, then data/secrets.env); then a login added in Settings, Connections
// (data/connections.json, see connections.ts); then, for GitHub and GitLab, the login the owner's
// own command line tools keep: `gh auth token` for a GitHub host and `glab config get token` for a
// GitLab host. Tokens are read into
// memory and only ever sent to their own host; they are never printed or logged, and only
// connections.ts stores one. The helpers run as awaited children
// with a deadline: one that does not answer is no credential this time, and is asked again next
// time.
import type { CredentialSource } from '../../shared/types.ts';
import { readConnections } from '../connections.ts';
import { isHost } from '../forge.ts';
import { runCommand } from '../run.ts';
import { hostOf, type SecretName, secret, secretStatus, siteSecrets } from '../secrets.ts';

export interface Credential {
  token: string;
  source: CredentialSource;
  /** The label of a labelled group of variables (VITRINE_JIRA_TEAM_URL: TEAM); absent otherwise. */
  label?: string | null;
  /** Added in Settings: the account the provider answered with then, and when. */
  account?: string | null;
  connectedAt?: number | null;
}

export interface JiraCredential extends Credential {
  /** https://example.atlassian.net, without a trailing slash. */
  base: string;
  host: string;
  email: string;
}

export interface GitLabCredential extends Credential {
  /** https://host[/path]/api/v4 */
  api: string;
}

/** A credential found now, or later (a login a command line tool keeps). */
export type Found<T> = T | null | Promise<T | null>;

/** Finds credentials; tests hand the sync their own. Callers await github and gitlab. */
export interface Credentials {
  github(host: string): Found<Credential>;
  gitlab(host: string): Found<GitLabCredential>;
  /** The login of the Jira site at `host`. */
  jira(host: string): JiraCredential | null;
  /** Every Jira site with a login, so the status lists those without work items too. */
  jiraHosts?(): string[];
  /** The GitHub login of `host` lacked a right: what was kept of it is not used again. */
  forgetGithub?(host: string): void;
}

const CACHE_MS = 10 * 60_000;
const HELPER_TIMEOUT_MS = 5000;

/** A helper that did not answer in time: nothing found, and nothing kept for next time. */
class NoAnswer extends Error {}

/**
 * Runs a command that prints a token; its output never leaves this function but as the value.
 * Rejects with NoAnswer when it has not finished within `timeoutMs` (it is stopped then).
 */
async function helperToken(
  cmd: string[],
  timeoutMs: number,
  env: Record<string, string | undefined>,
): Promise<string | null> {
  if (process.env.VITRINE_TOKEN_HELPERS === 'off') return null;
  const tool = cmd[0];
  if (!tool || !Bun.which(tool, { PATH: process.env.PATH })) return null;
  const ran = await runCommand(cmd, {
    timeoutMs,
    stderr: 'ignore',
    env: { ...env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' },
  });
  if (ran.timedOut) throw new NoAnswer();
  if (ran.code !== 0) return null;
  const token = ran.out.trim();
  return /^[\w.~+/=-]{8,}$/.test(token) ? token : null;
}

/** The variables a tool takes a login from for whatever host it is asked about. */
const ANY_HOST = {
  gh: ['GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN'],
  glab: ['GITLAB_TOKEN', 'GITLAB_ACCESS_TOKEN', 'OAUTH_TOKEN'],
};

/**
 * The environment a tool is asked in about `host`: a login in such a variable belongs to one host,
 * the one the tool's own variable names (gitlab.com for glab without it), so for any other host it
 * is left out. A login for another host is connected in Settings, or kept by the tool itself.
 */
function helperEnv(tool: 'gh' | 'glab', host: string): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env };
  const named = tool === 'gh' ? env.GH_HOST : (env.GITLAB_HOST ?? env.GL_HOST ?? 'gitlab.com');
  const own = named
    ?.toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '');
  if (own !== host) for (const name of ANY_HOST[tool]) delete env[name];
  return env;
}

function sourceOf(name: SecretName): CredentialSource | null {
  return secretStatus().find((s) => s.name === name)?.source ?? null;
}

/**
 * Every Jira site with a whole login: the single-site variables first, then each labelled one,
 * then those connected in Settings. A host already found keeps its first login. Read afresh each
 * time (two small files), so a site connected or removed counts at once.
 */
export function jiraSites(): JiraCredential[] {
  const sites: JiraCredential[] = [];
  const add = (
    url: string,
    email: string,
    token: string,
    source: CredentialSource,
    extra: Pick<JiraCredential, 'account' | 'connectedAt' | 'label'> = {},
  ) => {
    const host = hostOf(url);
    if (host && !sites.some((s) => s.host === host)) {
      sites.push({ token, email, host, base: url.replace(/\/+$/, ''), source, ...extra });
    }
  };
  const url = secret('jiraUrl');
  const email = secret('jiraEmail');
  const token = secret('jiraToken');
  if (url && email && token) add(url, email, token, sourceOf('jiraToken') ?? 'env');
  for (const site of siteSecrets('jira')) {
    if (site.email) add(site.url, site.email, site.token, site.source, { label: site.label });
  }
  for (const site of readConnections().jira) {
    add(site.url, site.email, site.token, 'settings', {
      account: site.account,
      connectedAt: site.connectedAt,
    });
  }
  return sites;
}

/** The GitHub login of `host` from Vitrine's secrets (github.com only), else from the file. */
export function githubLogin(host: string): Credential | null {
  const own = host === 'github.com' ? secret('githubToken') : undefined;
  if (own) return { token: own, source: sourceOf('githubToken') ?? 'env' };
  const kept = readConnections().github.find((g) => g.host === host);
  return kept
    ? {
        token: kept.token,
        source: 'settings',
        account: kept.account,
        connectedAt: kept.connectedAt,
      }
    : null;
}

const apiOf = (url: string) => `${url.replace(/\/+$/, '')}/api/v4`;

/**
 * The GitLab login of `host` from Vitrine's secrets (the host of VITRINE_GITLAB_URL, gitlab.com by
 * default, then a labelled group), else from the file.
 */
export function gitlabLogin(host: string): GitLabCredential | null {
  const url = secret('gitlabUrl') ?? 'https://gitlab.com';
  const own = hostOf(url) === host ? secret('gitlabToken') : undefined;
  if (own) return { token: own, source: sourceOf('gitlabToken') ?? 'env', api: apiOf(url) };
  const site = siteSecrets('gitlab').find((s) => hostOf(s.url) === host);
  if (site) {
    return { token: site.token, source: site.source, api: apiOf(site.url), label: site.label };
  }
  const kept = readConnections().gitlab.find((g) => hostOf(g.url) === host);
  return kept
    ? {
        token: kept.token,
        source: 'settings',
        api: apiOf(kept.url),
        account: kept.account,
        connectedAt: kept.connectedAt,
      }
    : null;
}

/**
 * The credentials of this machine: Vitrine's secrets, then the logins added in Settings, then gh
 * and glab. The secrets and the file are read afresh each time (small files), so a login added or
 * removed counts at once; a helper's answer is cached for ten minutes, except one that did not
 * answer within `helperTimeoutMs`: that is no credential this time, and the next call asks again.
 */
export function machineCredentials({
  helperTimeoutMs = HELPER_TIMEOUT_MS,
}: {
  helperTimeoutMs?: number;
} = {}): Credentials {
  const cache = new Map<string, { at: number; value: unknown }>();
  /** An answer found later, kept ten minutes; a helper that did not answer is not kept. */
  const later = <T>(key: string, find: () => Promise<T | null>): Promise<T | null> => {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value as Promise<T | null>;
    const entry: { at: number; value: unknown } = { at: Date.now(), value: null };
    const value = find().catch((error: unknown) => {
      if (cache.get(key) === entry) cache.delete(key);
      if (error instanceof NoAnswer) return null;
      throw error;
    });
    entry.value = value;
    cache.set(key, entry);
    return value;
  };
  return {
    github: (host) =>
      githubLogin(host) ??
      later(`github ${host}`, async (): Promise<Credential | null> => {
        // A host may come from a repository's remote or a link somebody wrote.
        if (!isHost(host)) return null;
        const cmd = ['gh', 'auth', 'token', '--hostname', host];
        const token = await helperToken(cmd, helperTimeoutMs, helperEnv('gh', host));
        return token ? { token, source: 'gh' as const } : null;
      }),
    gitlab: (host) =>
      gitlabLogin(host) ??
      later(`gitlab ${host}`, async (): Promise<GitLabCredential | null> => {
        if (!isHost(host)) return null;
        const cmd = ['glab', 'config', 'get', 'token', '--host', host];
        const token = await helperToken(cmd, helperTimeoutMs, helperEnv('glab', host));
        return token ? { token, source: 'glab' as const, api: `https://${host}/api/v4` } : null;
      }),
    // Read afresh: a site connected or removed in Settings counts at once.
    jira: (host) => jiraSites().find((s) => s.host === host) ?? null,
    jiraHosts: () => jiraSites().map((s) => s.host),
    // gh makes a new token when a right is added to its login, which would count only once the kept
    // one is old.
    forgetGithub: (host) => void cache.delete(`github ${host}`),
  };
}
