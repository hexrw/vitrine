// Where each provider's login comes from. Vitrine's own secrets first
// (environment, then data/secrets.env); then the login the owner's own command
// line tools keep: `gh auth token` for a GitHub host and `glab config get
// token` for a GitLab host. Tokens are read into memory and only ever sent to
// their own host; they are never printed, logged or stored.
import type { CredentialSource } from '../../shared/types.ts';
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
}

export interface GitLabCredential extends Credential {
  /** https://host[/path]/api/v4 */
  api: string;
}

/** Finds credentials; tests hand the sync their own. */
export interface Credentials {
  github(host: string): Credential | null;
  gitlab(host: string): GitLabCredential | null;
  /** The login of the Jira site at `host`. */
  jira(host: string): JiraCredential | null;
  /** Every Jira site with a login, so the status lists those without work items too. */
  jiraHosts?(): string[];
}

const CACHE_MS = 10 * 60_000;

/** Runs a command that prints a token; its output never leaves this function but as the value. */
function helperToken(cmd: string[]): string | null {
  if (process.env.VITRINE_TOKEN_HELPERS === 'off') return null;
  const tool = cmd[0];
  if (!tool || !Bun.which(tool)) return null;
  try {
    const proc = Bun.spawnSync(cmd, {
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'ignore',
      timeout: 5000,
      env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' },
    });
    if (proc.exitCode !== 0) return null;
    const token = proc.stdout.toString().trim();
    return /^[\w.~+/=-]{8,}$/.test(token) ? token : null;
  } catch {
    return null;
  }
}

function sourceOf(name: SecretName): CredentialSource | null {
  return secretStatus().find((s) => s.name === name)?.source ?? null;
}

/** Every Jira site with a whole login: the single-site variables first, then each labelled one. */
function jiraSites(): JiraCredential[] {
  const sites: JiraCredential[] = [];
  const add = (url: string, email: string, token: string, source: CredentialSource) => {
    const host = hostOf(url);
    if (host && !sites.some((s) => s.host === host)) {
      sites.push({ token, email, host, base: url.replace(/\/+$/, ''), source });
    }
  };
  const url = secret('jiraUrl');
  const email = secret('jiraEmail');
  const token = secret('jiraToken');
  if (url && email && token) add(url, email, token, sourceOf('jiraToken') ?? 'env');
  for (const site of siteSecrets('jira')) {
    if (site.email) add(site.url, site.email, site.token, site.source);
  }
  return sites;
}

/** The credentials of this machine: Vitrine's secrets, then gh and glab. Cached for ten minutes. */
export function machineCredentials(): Credentials {
  const cache = new Map<string, { at: number; value: unknown }>();
  const cached = <T>(key: string, find: () => T): T => {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value as T;
    const value = find();
    cache.set(key, { at: Date.now(), value });
    return value;
  };
  return {
    github: (host) =>
      cached(`github ${host}`, () => {
        const own = host === 'github.com' ? secret('githubToken') : undefined;
        if (own) return { token: own, source: sourceOf('githubToken') ?? 'env' };
        const token = helperToken(['gh', 'auth', 'token', '--hostname', host]);
        return token ? { token, source: 'gh' as const } : null;
      }),
    gitlab: (host) =>
      cached(`gitlab ${host}`, (): GitLabCredential | null => {
        const api = (url: string) => `${url.replace(/\/+$/, '')}/api/v4`;
        const url = secret('gitlabUrl') ?? 'https://gitlab.com';
        const configured = hostOf(url);
        const own = configured === host ? secret('gitlabToken') : undefined;
        if (own) return { token: own, source: sourceOf('gitlabToken') ?? 'env', api: api(url) };
        const site = siteSecrets('gitlab').find((s) => hostOf(s.url) === host);
        if (site) return { token: site.token, source: site.source, api: api(site.url) };
        const token = helperToken(['glab', 'config', 'get', 'token', '--host', host]);
        return token ? { token, source: 'glab' as const, api: `https://${host}/api/v4` } : null;
      }),
    jira: (host) => cached(`jira ${host}`, () => jiraSites().find((s) => s.host === host) ?? null),
    jiraHosts: () => cached('jira hosts', () => jiraSites().map((s) => s.host)),
  };
}
