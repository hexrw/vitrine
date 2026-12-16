// Where each provider's login comes from. Vitrine's own secrets first
// (environment, then data/secrets.env); then the login the owner's own command
// line tools keep: `gh auth token` for a GitHub host and `glab config get
// token` for a GitLab host. A Jira site can also be connected in Settings
// (data/connections.json, see connections.ts), read after the secrets. Tokens are read into
// memory and only ever sent to their own host; they are never printed or logged, and only
// connections.ts stores one. The helpers run as awaited children
// with a deadline: one that does not answer is no credential this time, and is asked again next
// time.
import type { CredentialSource } from '../../shared/types.ts';
import { readConnections } from '../connections.ts';
import { runCommand } from '../run.ts';
import { hostOf, type SecretName, secret, secretStatus, siteSecrets } from '../secrets.ts';

export interface Credential {
  token: string;
  source: CredentialSource;
}

export interface JiraCredential extends Credential {
  /** https://example.atlassian.net, without a trailing slash. */
  base: string;
  host: string;
  email: string;
  /** Connected in Settings: the name Jira answered with then, and when. */
  account?: string | null;
  connectedAt?: number | null;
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
}

const CACHE_MS = 10 * 60_000;
const HELPER_TIMEOUT_MS = 5000;

/** A helper that did not answer in time: nothing found, and nothing kept for next time. */
class NoAnswer extends Error {}

/**
 * Runs a command that prints a token; its output never leaves this function but as the value.
 * Rejects with NoAnswer when it has not finished within `timeoutMs` (it is stopped then).
 */
async function helperToken(cmd: string[], timeoutMs: number): Promise<string | null> {
  if (process.env.VITRINE_TOKEN_HELPERS === 'off') return null;
  const tool = cmd[0];
  if (!tool || !Bun.which(tool, { PATH: process.env.PATH })) return null;
  const ran = await runCommand(cmd, {
    timeoutMs,
    stderr: 'ignore',
    env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' },
  });
  if (ran.timedOut) throw new NoAnswer();
  if (ran.code !== 0) return null;
  const token = ran.out.trim();
  return /^[\w.~+/=-]{8,}$/.test(token) ? token : null;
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
    extra: Pick<JiraCredential, 'account' | 'connectedAt'> = {},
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
    if (site.email) add(site.url, site.email, site.token, site.source);
  }
  for (const site of readConnections().jira) {
    add(site.url, site.email, site.token, 'settings', {
      account: site.account,
      connectedAt: site.connectedAt,
    });
  }
  return sites;
}

/**
 * The credentials of this machine: Vitrine's secrets, then gh and glab. Cached for ten minutes,
 * except a helper that did not answer within `helperTimeoutMs`: that is no credential this time,
 * and the next call asks again. Jira sites are read afresh each time (jiraSites).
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
      later(`github ${host}`, async (): Promise<Credential | null> => {
        const own = host === 'github.com' ? secret('githubToken') : undefined;
        if (own) return { token: own, source: sourceOf('githubToken') ?? 'env' };
        const cmd = ['gh', 'auth', 'token', '--hostname', host];
        const token = await helperToken(cmd, helperTimeoutMs);
        return token ? { token, source: 'gh' as const } : null;
      }),
    gitlab: (host) =>
      later(`gitlab ${host}`, async (): Promise<GitLabCredential | null> => {
        const api = (url: string) => `${url.replace(/\/+$/, '')}/api/v4`;
        const url = secret('gitlabUrl') ?? 'https://gitlab.com';
        const configured = hostOf(url);
        const own = configured === host ? secret('gitlabToken') : undefined;
        if (own) return { token: own, source: sourceOf('gitlabToken') ?? 'env', api: api(url) };
        const site = siteSecrets('gitlab').find((s) => hostOf(s.url) === host);
        if (site) return { token: site.token, source: site.source, api: api(site.url) };
        const cmd = ['glab', 'config', 'get', 'token', '--host', host];
        const token = await helperToken(cmd, helperTimeoutMs);
        return token ? { token, source: 'glab' as const, api: `https://${host}/api/v4` } : null;
      }),
    // Read afresh: a site connected or removed in Settings counts at once.
    jira: (host) => jiraSites().find((s) => s.host === host) ?? null,
    jiraHosts: () => jiraSites().map((s) => s.host),
  };
}
