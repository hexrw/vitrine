// Every login Vitrine reads for GitHub, GitLab and Jira, wherever it comes from, and the Composio
// login (docs/composio.md), for Settings'
// Connections, `vitrine connections` and `vitrine doctor`: where it comes from (the variables by
// name, never their values), who it is (the account it was added with, or the last Test), and
// which projects use it (their repository's host, or their ticket sources' Jira site). The logins
// themselves are resolved in providers/credentials.ts; this only lists them. A view never carries
// a token.
import type {
  Connection,
  ConnectionProject,
  ConnectionProvider,
  ConnectionVariable,
} from '../shared/types.ts';
import { checkComposioKey } from './composio/client.ts';
import { composioHost, keyHint } from './composio/login.ts';
import {
  type CheckOptions,
  type CheckResult,
  checkJiraLogin,
  checkTokenLogin,
  keptHere,
  lastCheck,
  readConnections,
  type StoredComposioLogin,
  saveGitHubLogin,
  saveGitLabLogin,
  saveJiraSite,
} from './connections.ts';
import type { Db } from './db.ts';
import {
  type Credential,
  type Credentials,
  githubLogin,
  gitlabLogin,
  type JiraCredential,
  jiraSites,
} from './providers/credentials.ts';
import * as t from './schema.ts';
import { hostOf, secret, secretKeySource, siteSecrets } from './secrets.ts';
import { sourcePlan } from './ticket-sources.ts';

/** One login as it is read: with its token, for testing and moving it; never answered as is. */
export interface Login {
  provider: ConnectionProvider;
  host: string;
  /** https://example.atlassian.net, https://github.com, https://gitlab.example.com */
  url: string;
  /** Jira only. */
  email: string | null;
  credential: Credential;
  /** Composio only: its region, the user Vitrine acts as, and what the last test found. */
  composio?: {
    region: 'us' | 'eu';
    userId: string;
    check: { account: string | null; problem: string | null; at: number } | null;
  };
}

const DEFAULT_HOST = { github: 'github.com', gitlab: 'gitlab.com' } as const;

/** The variables that hold a login from the environment or secrets.env, and where each is set. */
export function variablesOf(
  provider: ConnectionProvider,
  credential: Pick<Credential, 'source' | 'label'>,
): ConnectionVariable[] {
  if (credential.source !== 'env' && credential.source !== 'file') return [];
  const kind = provider.toUpperCase();
  const names =
    provider === 'github'
      ? ['VITRINE_GITHUB_TOKEN']
      : credential.label
        ? [...(provider === 'jira' ? ['URL', 'EMAIL'] : ['URL']), 'TOKEN'].map(
            (part) => `VITRINE_${kind}_${credential.label}_${part}`,
          )
        : provider === 'jira'
          ? ['VITRINE_JIRA_URL', 'VITRINE_JIRA_EMAIL', 'VITRINE_JIRA_TOKEN']
          : ['VITRINE_GITLAB_URL', 'VITRINE_GITLAB_TOKEN'];
  return names.flatMap((name) => {
    const where = secretKeySource(name);
    return where ? [{ name, where }] : [];
  });
}

type ProjectRow = { id: string; name: string; forge: string | null; forgeHost: string | null };

const projectRows = (db: Db | null): ProjectRow[] =>
  db
    ? db
        .select({
          id: t.projects.id,
          name: t.projects.name,
          forge: t.projects.forge,
          forgeHost: t.projects.forgeHost,
        })
        .from(t.projects)
        .all()
    : [];

const forgeHost = (p: ProjectRow, forge: 'github' | 'gitlab') =>
  p.forge === forge ? (p.forgeHost ?? DEFAULT_HOST[forge]) : null;

/**
 * Every login read now: Jira sites, then GitHub hosts, then GitLab hosts. A GitHub or GitLab host
 * is looked for when a secret, the file or a project's repository names it; gh's and glab's
 * logins are asked through `credentials` (none when it is null).
 */
export async function allLogins(db: Db | null, credentials: Credentials | null): Promise<Login[]> {
  const out: Login[] = jiraSites().map((s) => ({
    provider: 'jira' as const,
    host: s.host,
    url: s.base,
    email: s.email,
    credential: s,
  }));
  const file = readConnections();
  const projects = projectRows(db);
  const github = new Set<string>([
    'github.com',
    ...file.github.map((g) => g.host),
    ...projects.flatMap((p) => forgeHost(p, 'github') ?? []),
  ]);
  for (const host of github) {
    const credential = githubLogin(host) ?? (credentials ? await credentials.github(host) : null);
    if (credential)
      out.push({ provider: 'github', host, url: `https://${host}`, email: null, credential });
  }
  const gitlab = new Set<string>(
    [
      hostOf(secret('gitlabUrl') ?? 'https://gitlab.com'),
      ...siteSecrets('gitlab').map((s) => hostOf(s.url)),
      ...file.gitlab.map((g) => hostOf(g.url)),
      ...projects.map((p) => forgeHost(p, 'gitlab')),
    ].filter((h): h is string => !!h),
  );
  for (const host of gitlab) {
    const credential = gitlabLogin(host) ?? (credentials ? await credentials.gitlab(host) : null);
    if (credential) {
      const url = credential.api.replace(/\/api\/v4$/, '');
      out.push({ provider: 'gitlab', host, url, email: null, credential });
    }
  }
  if (file.composio) out.push(composioLoginOf(file.composio));
  return out;
}

/** The Composio login kept, as a login: listed under its region's API host. */
export function composioLoginOf(kept: StoredComposioLogin): Login {
  const host = composioHost(kept.region);
  return {
    provider: 'composio',
    host,
    url: `https://${host}`,
    email: null,
    credential: {
      token: kept.key,
      source: 'settings',
      account: kept.account,
      connectedAt: kept.connectedAt,
    },
    composio: {
      region: kept.region,
      userId: kept.userId,
      check: kept.checkedAt
        ? { account: kept.account, problem: kept.problem, at: kept.checkedAt }
        : null,
    },
  };
}

/** Which projects use each login: by their repository's host, or their Jira source's site. */
export function projectsUsing(
  db: Db | null,
  sites: readonly JiraCredential[] = jiraSites(),
): (provider: ConnectionProvider, host: string) => ConnectionProject[] {
  const projects = projectRows(db);
  const jira = new Map<string, string | null>();
  return (provider, host) =>
    projects
      .filter((p) => {
        // Composio is not per project yet: its apps come in a later stage (docs/composio.md).
        if (provider === 'composio') return false;
        if (provider !== 'jira') return forgeHost(p, provider) === host;
        if (!jira.has(p.id) && db) {
          const plan = sourcePlan(db, p.id, sites);
          jira.set(p.id, plan?.jira.on ? (plan.jira.site?.host ?? null) : null);
        }
        return jira.get(p.id) === host;
      })
      .map((p) => ({ id: p.id, name: p.name }));
}

/** A login as the page, the command and the doctor show it: never its token. */
export function connectionView(
  login: Login,
  using: (provider: ConnectionProvider, host: string) => ConnectionProject[],
): Connection {
  const { provider, host, credential: c } = login;
  const check = login.composio
    ? login.composio.check
    : provider === 'composio'
      ? null
      : lastCheck(provider, host);
  const outside = c.source === 'env' || c.source === 'file';
  const kept = outside && provider !== 'composio' && keptHere(provider, host);
  const composio = login.composio
    ? { region: login.composio.region, userId: login.composio.userId, keyHint: keyHint(c.token) }
    : {};
  return {
    provider,
    host,
    url: login.url,
    source: c.source,
    variables: variablesOf(provider, c),
    email: login.email,
    account: check ? check.account : (c.account ?? null),
    problem: check?.problem ?? null,
    testedAt: check?.at ?? null,
    connectedAt: c.connectedAt ?? null,
    removable: c.source === 'settings',
    movable: outside && !kept,
    copied: kept,
    projects: using(provider, host),
    ...composio,
  };
}

/** Every connection, as Settings lists it. */
export async function listConnections(
  db: Db | null,
  credentials: Credentials | null,
): Promise<Connection[]> {
  const using = projectsUsing(db);
  return (await allLogins(db, credentials)).map((login) => connectionView(login, using));
}

/** Tests a login as it is read (any source), with its own token. */
export function checkLogin(login: Login, options: CheckOptions = {}): Promise<CheckResult> {
  const { token } = login.credential;
  if (login.provider === 'composio') {
    const region = login.composio?.region ?? 'us';
    return checkComposioKey({ region, key: token }, options);
  }
  if (login.provider === 'jira') {
    const email = login.email ?? '';
    return checkJiraLogin({ url: login.url, host: login.host, email, token }, options);
  }
  return checkTokenLogin(
    { kind: login.provider, url: login.url, host: login.host, token },
    options,
  );
}

/** Keeps a login that passed a test in connections.json (Move into Vitrine), with the account. */
export function keepLogin(login: Login, account: string): void {
  // The Composio login is only ever added here: there is nothing to move.
  if (login.provider === 'composio') return;
  const stamp = { token: login.credential.token, account, connectedAt: Date.now() };
  if (login.provider === 'jira')
    saveJiraSite({ url: login.url, email: login.email ?? '', ...stamp });
  else if (login.provider === 'github') saveGitHubLogin({ host: login.host, ...stamp });
  else saveGitLabLogin({ url: login.url, ...stamp });
}

/** Where a login comes from, for the command and the doctor: never a value. */
export function whereText(c: Pick<Connection, 'source' | 'variables'>): string {
  const names = c.variables.map((v) => v.name).join(', ');
  switch (c.source) {
    case 'env':
      return `environment: ${names}`;
    case 'file':
      return `secrets.env: ${names}`;
    case 'settings':
      return 'added in Vitrine';
    default:
      return `${c.source}'s login`;
  }
}
