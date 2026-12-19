// Logins added in Settings (Connections): Jira sites, GitHub tokens and GitLab hosts, the Composio
// login (its key is checked in composio/client.ts), and the check each login passes: Test, and
// before it is kept. The provider sync and the ticket search
// (src/core/ticket-search.ts) read them through providers/credentials.ts, after the environment
// and secrets.env.
//
// Their logins live in <data>/connections.json, which only this module writes: mode 0600, written
// whole to a new file beside it and renamed over it, so a reader finds the old file or the new one
// and never half of one. It is kept apart from secrets.env, which the Ansible role rewrites from
// its vault on every deploy, so a site connected here outlives a deploy; and out of the database,
// so the Data page, a query or a log never shows the token. Sites set in the
// environment or secrets.env are read first (providers/credentials.ts): a site in both places is
// read with those, and the page says so. Backups do not carry this file, as they do not carry
// secrets.env.
//
// The file, version 1, is JSON:
//
//   {
//     "version": 1,
//     "jira": [
//       {
//         "url": "https://example.atlassian.net",  the site's address: scheme and host only
//         "email": "me@example.com",               the account the API token belongs to
//         "token": "…",                            its API token: sent to `url` only, never shown
//         "account": "Mira Okafor",                the name Jira answered with when checked
//         "connectedAt": 1765000000000             when it was connected, in ms
//       }
//     ],
//     "github": [
//       { "host": "github.com", "token": "…", "account": "octo", "connectedAt": 1765000000000 }
//     ],
//     "gitlab": [
//       { "url": "https://gitlab.example.com", "token": "…", "account": "mira", "connectedAt": … }
//     ],
//     "composio": {
//       "region": "us",                 us or eu: the key works only on its region's host
//       "key": "…",                     the project API key: sent to Composio only, never shown
//       "userId": "vitrine_3f9a0c12b4d7", the Composio user Vitrine acts as
//       "account": "project Agents in Example Org",  who the key answered as at the last test
//       "problem": null,                why the last test failed; null when it passed
//       "checkedAt": 1765000000000,     when the kept key was last tested, in ms
//       "connectedAt": 1765000000000
//     }
//   }
//
// One entry per host and kind, in the order connected; one Composio login at most. An entry
// missing a part is ignored. A file written before GitHub and GitLab could be added has only
// "jira"; the other lists are then empty, and "composio" absent is no Composio login.
import { lookup as dnsLookup } from 'node:dns/promises';
import {
  closeSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeSync,
} from 'node:fs';
import { join } from 'node:path';
import { homeDir } from './paths.ts';
import { type FetchLike, failure, HttpClient, HttpError } from './providers/http.ts';
import { redact } from './redact.ts';
import { hostOf } from './secrets.ts';

export interface StoredJiraSite {
  url: string;
  email: string;
  token: string;
  account: string | null;
  connectedAt: number | null;
}

/** A GitHub token added in Settings: github.com, or a GitHub Enterprise host. */
export interface StoredGitHubLogin {
  host: string;
  token: string;
  /** The login GitHub answered with when it was checked. */
  account: string | null;
  connectedAt: number | null;
}

/** A GitLab host's token added in Settings. */
export interface StoredGitLabLogin {
  /** https://gitlab.example.com: scheme and host only. */
  url: string;
  token: string;
  /** The username GitLab answered with when it was checked. */
  account: string | null;
  connectedAt: number | null;
}

/**
 * The Composio login (docs/composio.md): one project API key, its region and the Composio user
 * Vitrine acts as. Here and not in the vault: every call needs it, and the vault locks.
 */
export interface StoredComposioLogin {
  region: 'us' | 'eu';
  key: string;
  /** vitrine_<random>: never an address, since Composio keeps it as given. */
  userId: string;
  /** Who the key answered as when it was added or last tested. */
  account: string | null;
  /** Why the last test of the kept key failed; null when it passed. */
  problem: string | null;
  checkedAt: number | null;
  connectedAt: number | null;
}

export interface ConnectionsFile {
  version: 1;
  jira: StoredJiraSite[];
  github: StoredGitHubLogin[];
  gitlab: StoredGitLabLogin[];
  composio: StoredComposioLogin | null;
}

export type ConnectionKind = 'jira' | 'github' | 'gitlab';

export const connectionsFile = () => join(homeDir(), 'connections.json');

const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

const listOf = (raw: unknown, key: string): Record<string, unknown>[] => {
  const list = raw && typeof raw === 'object' ? (raw as Record<string, unknown>)[key] : null;
  return Array.isArray(list)
    ? list.filter((e): e is Record<string, unknown> => !!e && typeof e === 'object')
    : [];
};
const stamp = (e: Record<string, unknown>) => ({
  account: text(e.account),
  connectedAt: typeof e.connectedAt === 'number' ? e.connectedAt : null,
});

/** The logins in the file; none when there is no file or it cannot be read. Never logged: tokens. */
export function readConnections(): ConnectionsFile {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(connectionsFile(), 'utf8'));
  } catch {
    return { version: 1, jira: [], github: [], gitlab: [], composio: null };
  }
  const jira: StoredJiraSite[] = [];
  for (const e of listOf(raw, 'jira')) {
    const url = text(e.url);
    const email = text(e.email);
    const token = text(e.token);
    if (!url || !email || !token || !hostOf(url)) continue;
    if (jira.some((s) => hostOf(s.url) === hostOf(url))) continue;
    jira.push({ url, email, token, ...stamp(e) });
  }
  const github: StoredGitHubLogin[] = [];
  for (const e of listOf(raw, 'github')) {
    const host = text(e.host)?.toLowerCase() ?? null;
    const token = text(e.token);
    if (!host || !token || github.some((g) => g.host === host)) continue;
    github.push({ host, token, ...stamp(e) });
  }
  const gitlab: StoredGitLabLogin[] = [];
  for (const e of listOf(raw, 'gitlab')) {
    const url = text(e.url);
    const token = text(e.token);
    if (!url || !token || !hostOf(url)) continue;
    if (gitlab.some((g) => hostOf(g.url) === hostOf(url))) continue;
    gitlab.push({ url, token, ...stamp(e) });
  }
  return { version: 1, jira, github, gitlab, composio: composioOf(raw) };
}

const USER_ID = /^[A-Za-z0-9_.:-]{1,64}$/;

function composioOf(raw: unknown): StoredComposioLogin | null {
  const e = raw && typeof raw === 'object' ? (raw as Record<string, unknown>).composio : null;
  if (!e || typeof e !== 'object' || Array.isArray(e)) return null;
  const c = e as Record<string, unknown>;
  const key = text(c.key);
  const userId = text(c.userId);
  const region = c.region === 'eu' ? 'eu' : c.region === 'us' ? 'us' : null;
  if (!key || !region || !userId || !USER_ID.test(userId)) return null;
  return {
    region,
    key,
    userId,
    problem: text(c.problem),
    checkedAt: typeof c.checkedAt === 'number' ? c.checkedAt : null,
    ...stamp(c),
  };
}

/**
 * Replaces the file: the new content goes to a file of its own beside it (made with mode 0600,
 * flushed to disk), which is then renamed over the old one. When anything fails the old file
 * stays as it was and the new one is removed.
 */
export function writeConnections(data: ConnectionsFile): void {
  const path = connectionsFile();
  const temporary = `${path}.${process.pid}.${Date.now().toString(36)}.tmp`;
  const bytes = `${JSON.stringify(data, null, 2)}\n`;
  let fd: number | null = null;
  try {
    fd = openSync(temporary, 'wx', 0o600);
    writeSync(fd, bytes);
    fsyncSync(fd);
    closeSync(fd);
    fd = null;
    renameSync(temporary, path);
  } catch (error) {
    if (fd !== null) closeSync(fd);
    rmSync(temporary, { force: true });
    throw error;
  }
}

/** Adds a site, or replaces the one with the same host. */
export function saveJiraSite(site: StoredJiraSite): void {
  const data = readConnections();
  const host = hostOf(site.url);
  const at = data.jira.findIndex((s) => hostOf(s.url) === host);
  if (at >= 0) data.jira[at] = site;
  else data.jira.push(site);
  writeConnections(data);
}

/** Adds a GitHub login, or replaces the one for the same host. */
export function saveGitHubLogin(login: StoredGitHubLogin): void {
  const data = readConnections();
  const at = data.github.findIndex((g) => g.host === login.host);
  if (at >= 0) data.github[at] = login;
  else data.github.push(login);
  writeConnections(data);
}

/** Adds a GitLab host's login, or replaces the one for the same host. */
export function saveGitLabLogin(login: StoredGitLabLogin): void {
  const data = readConnections();
  const host = hostOf(login.url);
  const at = data.gitlab.findIndex((g) => hostOf(g.url) === host);
  if (at >= 0) data.gitlab[at] = login;
  else data.gitlab.push(login);
  writeConnections(data);
}

/** Keeps the Composio login, replacing the one kept. */
export function saveComposioLogin(login: StoredComposioLogin): void {
  writeConnections({ ...readConnections(), composio: login });
}

/** The Composio login kept, or null. Never logged: it holds the key. */
export const composioLogin = (): StoredComposioLogin | null => readConnections().composio;

/** Removes the Composio login; false when none is kept. */
export function removeComposioLogin(): boolean {
  const data = readConnections();
  if (!data.composio) return false;
  writeConnections({ ...data, composio: null });
  return true;
}

/** Keeps what a test of the kept Composio key found (never the key's own words), if one is kept. */
export function rememberComposioCheck(result: CheckResult, key: string): void {
  const data = readConnections();
  if (!data.composio || data.composio.key !== key) return;
  writeConnections({
    ...data,
    composio: {
      ...data.composio,
      account: result.ok ? result.account : data.composio.account,
      problem: result.ok ? null : result.problem,
      checkedAt: Date.now(),
    },
  });
}

/** The host of a stored login of any kind. */
const storedHost = (kind: ConnectionKind, entry: { url?: string; host?: string }) =>
  kind === 'github' ? (entry.host ?? null) : hostOf(entry.url ?? '');

/** Removes the login of `kind` at `host`; false when the file has none. */
export function removeLogin(kind: ConnectionKind, host: string): boolean {
  const data = readConnections();
  const list: { url?: string; host?: string }[] = data[kind];
  const kept = list.filter((e) => storedHost(kind, e) !== host);
  if (kept.length === list.length) return false;
  writeConnections({ ...data, [kind]: kept });
  return true;
}

/** Whether the file keeps a login of `kind` at `host`. */
export function keptHere(kind: ConnectionKind, host: string): boolean {
  const list: { url?: string; host?: string }[] = readConnections()[kind];
  return list.some((e) => storedHost(kind, e) === host);
}

/** Removes the site at `host`; false when the file has none. */
export const removeJiraSite = (host: string): boolean => removeLogin('jira', host);

/** The permission bits of connections.json, or null when there is no such file. */
export function connectionsFileMode(): number | null {
  try {
    return statSync(connectionsFile()).mode & 0o777;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------- the site's address

/**
 * VITRINE_TEST_JIRA_HTTP=1 lets a site on this machine be reached over plain http
 * (http://127.0.0.1:<port>), for the tests' fake Jira. Never set in a normal run: a real site's
 * API token goes over https only.
 */
export const loopbackHttpAllowed = () => process.env.VITRINE_TEST_JIRA_HTTP === '1';

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

export type ConnectField = 'site' | 'email' | 'token';

export type SiteAddress = { url: string; host: string } | { problem: string };

/**
 * A Jira site's address from what was typed: example.atlassian.net, https://example.atlassian.net, or
 * any page of the site (a board, an issue) are all https://example.atlassian.net. A single word is
 * taken as an Atlassian site name (example: https://example.atlassian.net).
 */
export function jiraSiteAddress(input: string, loopbackHttp = loopbackHttpAllowed()): SiteAddress {
  const typed = input.trim();
  if (!typed)
    return { problem: 'Enter the address of your Jira site, such as example.atlassian.net.' };
  const schemed = /^[a-z][a-z0-9+.-]*:\/\//i.test(typed);
  let url: URL;
  try {
    url = new URL(schemed ? typed : `https://${typed}`);
  } catch {
    return { problem: 'That is not a web address. Enter it as example.atlassian.net.' };
  }
  const name = url.hostname.toLowerCase();
  if (url.protocol === 'http:') {
    if (!(loopbackHttp && LOOPBACK.has(name))) {
      return {
        problem: "Use the site's https address: Vitrine sends the API token over https only.",
      };
    }
  } else if (url.protocol !== 'https:') {
    return { problem: 'That is not a web address. Enter it as example.atlassian.net.' };
  }
  let host = url.host.toLowerCase();
  if (!name.includes('.') && !LOOPBACK.has(name)) {
    if (schemed || url.port || !/^[a-z0-9][a-z0-9-]*$/.test(name)) {
      return { problem: 'That is not a web address. Enter it as example.atlassian.net.' };
    }
    host = `${name}.atlassian.net`;
  }
  return { url: `${url.protocol}//${host}`, host };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface JiraLogin {
  url: string;
  host: string;
  email: string;
  token: string;
}

export type LoginInput = { login: JiraLogin } | { problem: string; field: ConnectField };

/** The site, email and token of a connect request, checked for form; whitespace is trimmed. */
export function jiraLoginInput(body: Record<string, unknown>): LoginInput {
  const site = jiraSiteAddress(typeof body.site === 'string' ? body.site : '');
  if ('problem' in site) return { problem: site.problem, field: 'site' };
  const email = typeof body.email === 'string' ? body.email.trim() : '';
  if (!EMAIL.test(email) || email.length > 320) {
    return {
      problem: 'Enter the email of your Atlassian account: the one the API token was made with.',
      field: 'email',
    };
  }
  // A token pasted from a wrapped line may carry a line break or spaces: tokens have none.
  const token = typeof body.token === 'string' ? body.token.replace(/\s+/g, '') : '';
  if (!token)
    return { problem: "Paste the API token you made on Atlassian's page.", field: 'token' };
  if (token.length > 2000 || !/^[\x21-\x7e]+$/.test(token)) {
    return { problem: 'That is not an API token: copy it again from Atlassian.', field: 'token' };
  }
  return { login: { url: site.url, host: site.host, email, token } };
}

/** The Authorization header of a login: Basic, email and token. */
export const basicAuth = (login: { email: string; token: string }) =>
  `Basic ${Buffer.from(`${login.email}:${login.token}`).toString('base64')}`;

/** Text that may hold a secret, without it: each value given (a token, its Basic login), then redact(). */
export function scrub(text: string, ...secrets: (string | null | undefined)[]): string {
  let out = text;
  for (const secret of secrets) if (secret) out = out.split(secret).join('[redacted]');
  return redact(out);
}

// --------------------------------------------------------------------- the check

export interface CheckOptions {
  fetch?: FetchLike;
  /** How long Jira has to answer. */
  timeoutMs?: number;
  /** Looks a host name up, to tell a name that does not exist from a site that does not answer. */
  lookup?: (hostname: string) => Promise<unknown>;
}

export type CheckResult =
  | { ok: true; account: string }
  | { ok: false; problem: string; field: ConnectField | null };

const obj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

type Reached =
  | { result: Awaited<ReturnType<HttpClient['get']>> }
  | { problem: string; field: ConnectField | null };

/**
 * One read-only request to a provider, and in words why it could not be made: limited, a name
 * that does not exist, a host that does not answer. Its answer, whatever the status, otherwise.
 */
async function reach(
  http: HttpClient,
  url: string,
  headers: Record<string, string>,
  login: { url: string; host: string },
  name: string,
  options: CheckOptions,
): Promise<Reached> {
  const { host } = login;
  try {
    return { result: await http.get(url, headers) };
  } catch (error) {
    if (error instanceof HttpError && error.kind === 'rate-limited') {
      return {
        problem: `${name} is limiting requests from this machine. Try again in a minute.`,
        field: null,
      };
    }
    if (error instanceof HttpError && error.kind === 'network' && !error.timedOut) {
      const hostname = new URL(login.url).hostname.replace(/^\[|\]$/g, '');
      const found = await (options.lookup ?? dnsLookup)(hostname).then(
        () => true,
        (e: unknown) => !(obj(e)?.code === 'ENOTFOUND' || obj(e)?.code === 'ENODATA'),
      );
      if (!found) {
        return {
          problem: `${host} does not exist: no site has that name. Check the address for a typo.`,
          field: 'site',
        };
      }
    }
    const timedOut = error instanceof HttpError && error.timedOut;
    return {
      problem:
        `${host} could not be reached (${timedOut ? 'it did not answer in time' : 'the connection failed'}). ` +
        "Check this machine's network or VPN, then try again.",
      field: null,
    };
  }
}

/**
 * Asks the site who the login is (GET /rest/api/3/myself, read-only) and says, in plain words,
 * why it was not accepted: a wrong token or email (Jira answers both with 401), an account the
 * site will not let in (403), no Jira at that address (404, a name that does not exist, a page
 * that is not Jira's), or a site that cannot be reached. A redirect is not followed, so the token
 * never goes anywhere but the address given.
 */
export async function checkJiraLogin(
  login: JiraLogin,
  options: CheckOptions = {},
): Promise<CheckResult> {
  const { host } = login;
  const http = new HttpClient({
    ...(options.fetch ? { fetch: options.fetch } : {}),
    timeoutMs: options.timeoutMs ?? 15_000,
    redirect: 'manual',
  });
  const auth = basicAuth(login);
  const fail = (problem: string, field: ConnectField | null): CheckResult => ({
    ok: false,
    problem: scrub(problem, login.token, auth),
    field,
  });
  const reached = await reach(
    http,
    `${login.url}/rest/api/3/myself`,
    { Authorization: auth },
    login,
    'Jira',
    options,
  );
  if ('problem' in reached) return fail(reached.problem, reached.field);
  const result = reached.result;
  const { status } = result;
  if (status >= 300 && status < 400) {
    const location = result.headers.get('location');
    const target = location ? hostOf(new URL(location, login.url).toString()) : null;
    if (target && target !== host) {
      return fail(
        `${host} sends Jira's requests on to ${target}. If that is your Jira site, connect https://${target}; otherwise check the address.`,
        'site',
      );
    }
    return fail(`${host} answered with a redirect, not as Jira does. Check the address.`, 'site');
  }
  if (status === 401) {
    return fail(
      'Jira did not accept this API token for this email. Check that the token was copied whole and ' +
        'has not been revoked, and that the email is the one of the account that made it.',
      'token',
    );
  }
  if (status === 403) {
    if (/AUTHENTICATION_DENIED/i.test(result.headers.get('x-seraph-loginreason') ?? '')) {
      return fail(
        `Jira wants a CAPTCHA after failed attempts. Log in to ${host} in the browser once, then try again.`,
        null,
      );
    }
    return fail(
      `Jira knows this login but will not let it in on ${host}. Check that the email is the one you use on this site.`,
      'email',
    );
  }
  if (status === 404) {
    return fail(
      `There is no Jira site at ${host}. Check the address: Jira Cloud sites end in .atlassian.net.`,
      'site',
    );
  }
  if (status >= 500) {
    return fail(`Jira at ${host} had a problem (HTTP ${status}). Try again shortly.`, null);
  }
  const me = obj(result.body);
  if (status !== 200 || !me) {
    return status === 200
      ? fail(
          `${host} answered, but not the way Jira does. Check that this is your Jira site's address.`,
          'site',
        )
      : fail(`Jira at ${host} answered ${failure(result)}.`, null);
  }
  const account = text(me.displayName) ?? text(me.emailAddress) ?? text(me.accountId);
  if (!account) {
    return fail(
      `${host} answered, but not the way Jira does. Check that this is your Jira site's address.`,
      'site',
    );
  }
  return { ok: true, account };
}

// ------------------------------------------------------- GitHub and GitLab logins

export type ForgeKind = 'github' | 'gitlab';

const FORGE: Record<ForgeKind, { name: string; host: string }> = {
  github: { name: 'GitHub', host: 'github.com' },
  gitlab: { name: 'GitLab', host: 'gitlab.com' },
};

/**
 * A GitHub or GitLab host's address from what was typed: empty is github.com or gitlab.com; a host
 * (github.example.com), its https address or any page of it (a repository) is its https address.
 */
export function forgeAddress(
  kind: ForgeKind,
  input: string,
  loopbackHttp = loopbackHttpAllowed(),
): SiteAddress {
  const { name, host: fallback } = FORGE[kind];
  const typed = input.trim() || fallback;
  const bad = { problem: `That is not a web address. Enter the host, such as ${fallback}.` };
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`);
  } catch {
    return bad;
  }
  const hostname = url.hostname.toLowerCase();
  if (url.protocol === 'http:') {
    if (!(loopbackHttp && LOOPBACK.has(hostname))) {
      return { problem: `Use the https address: Vitrine sends the ${name} token over https only.` };
    }
  } else if (url.protocol !== 'https:') return bad;
  if (!hostname.includes('.') && !LOOPBACK.has(hostname)) return bad;
  const host = url.host.toLowerCase();
  return { url: `${url.protocol}//${host}`, host };
}

export interface TokenLogin {
  kind: ForgeKind;
  url: string;
  host: string;
  token: string;
}

export type TokenLoginInput = { login: TokenLogin } | { problem: string; field: ConnectField };

/** The host and token of a GitHub or GitLab connect request, checked for form. */
export function tokenLoginInput(kind: ForgeKind, body: Record<string, unknown>): TokenLoginInput {
  const site = forgeAddress(kind, typeof body.site === 'string' ? body.site : '');
  if ('problem' in site) return { problem: site.problem, field: 'site' };
  const token = typeof body.token === 'string' ? body.token.replace(/\s+/g, '') : '';
  const { name } = FORGE[kind];
  if (!token) return { problem: `Paste the token you made on ${name}.`, field: 'token' };
  if (token.length > 2000 || !/^[\x21-\x7e]+$/.test(token)) {
    return { problem: `That is not a token: copy it again from ${name}.`, field: 'token' };
  }
  return { login: { kind, url: site.url, host: site.host, token } };
}

/** Where a host's API answers who a token belongs to, and the header the token goes in. */
export function whoAmI(login: TokenLogin): { url: string; headers: Record<string, string> } {
  if (login.kind === 'github') {
    const api = login.host === 'github.com' ? 'https://api.github.com' : `${login.url}/api/v3`;
    return {
      url: `${api}/user`,
      headers: { Authorization: `Bearer ${login.token}`, Accept: 'application/vnd.github+json' },
    };
  }
  return { url: `${login.url}/api/v4/user`, headers: { 'PRIVATE-TOKEN': login.token } };
}

/**
 * Asks GitHub (GET /user) or GitLab (GET /api/v4/user), read-only, who the token belongs to, and
 * says in plain words why it was not accepted. A redirect is not followed: the token goes to the
 * host given only.
 */
export async function checkTokenLogin(
  login: TokenLogin,
  options: CheckOptions = {},
): Promise<CheckResult> {
  const { host } = login;
  const { name } = FORGE[login.kind];
  const http = new HttpClient({
    ...(options.fetch ? { fetch: options.fetch } : {}),
    timeoutMs: options.timeoutMs ?? 15_000,
    redirect: 'manual',
  });
  const ask = whoAmI(login);
  const fail = (problem: string, field: ConnectField | null): CheckResult => ({
    ok: false,
    problem: scrub(problem, login.token),
    field,
  });
  const reached = await reach(http, ask.url, ask.headers, login, name, options);
  if ('problem' in reached) return fail(reached.problem, reached.field);
  const { status } = reached.result;
  const said = text(obj(reached.result.body)?.message);
  if (status >= 300 && status < 400) {
    return fail(
      `${host} answered with a redirect, not as ${name} does. Check the address.`,
      'site',
    );
  }
  if (status === 401) {
    return fail(
      `${name} did not accept this token${said ? ` (${said})` : ''}. Check that it was copied whole and has not expired or been revoked.`,
      'token',
    );
  }
  if (status === 403) {
    return fail(
      login.kind === 'github'
        ? `GitHub knows this token but refused it${said ? ` (${said})` : ''}. If your organization uses single sign-on, authorize the token for it on GitHub.`
        : `GitLab knows this token but will not let it read your account${said ? ` (${said})` : ''}. Make one with the read_api scope.`,
      'token',
    );
  }
  if (status === 404) {
    return fail(`There is no ${name} at ${host}. Check the address.`, 'site');
  }
  if (status >= 500) {
    return fail(`${name} at ${host} had a problem (HTTP ${status}). Try again shortly.`, null);
  }
  const me = obj(reached.result.body);
  const account = me
    ? login.kind === 'github'
      ? text(me.login)
      : (text(me.username) ?? text(me.name))
    : null;
  if (status !== 200 || !account) {
    return status === 200
      ? fail(`${host} answered, but not the way ${name} does. Check the address.`, 'site')
      : fail(`${name} at ${host} answered ${failure(reached.result)}.`, null);
  }
  return { ok: true, account };
}

// ------------------------------------------------------ what the last test found

export interface LastCheck {
  account: string | null;
  problem: string | null;
  at: number;
}

/** The last Test of each login since the server started, kept in memory only (never a token). */
const checks = new Map<string, LastCheck>();

export function rememberCheck(kind: ConnectionKind, host: string, result: CheckResult): void {
  checks.set(`${kind} ${host}`, {
    account: result.ok ? result.account : null,
    problem: result.ok ? null : result.problem,
    at: Date.now(),
  });
}

export const lastCheck = (kind: ConnectionKind, host: string): LastCheck | null =>
  checks.get(`${kind} ${host}`) ?? null;
