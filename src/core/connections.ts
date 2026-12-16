// Jira sites connected from Settings (Pull requests and tickets, Jira), and the check a site's
// login passes: Test connection, and before it is kept. The provider sync and the ticket search
// (src/core/ticket-search.ts) read them through providers/credentials.ts.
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
//     ]
//   }
//
// One entry per host, in the order connected. An entry missing a part is ignored.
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

export interface ConnectionsFile {
  version: 1;
  jira: StoredJiraSite[];
}

export const connectionsFile = () => join(homeDir(), 'connections.json');

const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

/** The sites in the file; none when there is no file or it cannot be read. Never logged: tokens. */
export function readConnections(): ConnectionsFile {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(connectionsFile(), 'utf8'));
  } catch {
    return { version: 1, jira: [] };
  }
  const list =
    raw && typeof raw === 'object' && Array.isArray((raw as { jira?: unknown }).jira)
      ? (raw as { jira: unknown[] }).jira
      : [];
  const jira: StoredJiraSite[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    const url = text(e.url);
    const email = text(e.email);
    const token = text(e.token);
    if (!url || !email || !token || !hostOf(url)) continue;
    if (jira.some((s) => hostOf(s.url) === hostOf(url))) continue;
    jira.push({
      url,
      email,
      token,
      account: text(e.account),
      connectedAt: typeof e.connectedAt === 'number' ? e.connectedAt : null,
    });
  }
  return { version: 1, jira };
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

/** Removes the site at `host`; false when the file has none. */
export function removeJiraSite(host: string): boolean {
  const data = readConnections();
  const kept = data.jira.filter((s) => hostOf(s.url) !== host);
  if (kept.length === data.jira.length) return false;
  writeConnections({ ...data, jira: kept });
  return true;
}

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
  let result: Awaited<ReturnType<HttpClient['get']>>;
  try {
    result = await http.get(`${login.url}/rest/api/3/myself`, { Authorization: auth });
  } catch (error) {
    if (error instanceof HttpError && error.kind === 'rate-limited') {
      return fail('Jira is limiting requests from this machine. Try again in a minute.', null);
    }
    if (error instanceof HttpError && error.kind === 'network' && !error.timedOut) {
      const hostname = new URL(login.url).hostname.replace(/^\[|\]$/g, '');
      const found = await (options.lookup ?? dnsLookup)(hostname).then(
        () => true,
        (e: unknown) => !(obj(e)?.code === 'ENOTFOUND' || obj(e)?.code === 'ENODATA'),
      );
      if (!found) {
        return fail(
          `${host} does not exist: no site has that name. Check the address for a typo.`,
          'site',
        );
      }
    }
    const timedOut = error instanceof HttpError && error.timedOut;
    return fail(
      `${host} could not be reached (${timedOut ? 'it did not answer in time' : 'the connection failed'}). ` +
        "Check this machine's network or VPN, then try again.",
      null,
    );
  }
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
