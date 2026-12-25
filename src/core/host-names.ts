// The names the web server answers to: what a request's Host header must name (the gate,
// src/server/gate.ts) and what `vitrine doctor` lists. A name is compared without its port, in
// lower case and without a trailing dot; an IPv6 address without its brackets, in its shortest
// form. The port does not count: a browser cannot send this machine's name for a page of another
// site, whatever the port, and a development proxy forwards the page's own (Vite's 5173).
import { allowedHostsSetting, listenHost, publicUrl } from './paths.ts';

/** This machine's own names, which every install answers to. */
export const LOOPBACK_NAMES: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '::1']);

/** An address only this machine reaches, as a listen address may be written. */
const LOOPBACK = /^(?:::ffff:)?127(?:\.\d{1,3}){3}$/;
/** Every address of the machine. */
const EVERYWHERE: ReadonlySet<string> = new Set(['0.0.0.0', '::', '0:0:0:0:0:0:0:0']);

/**
 * Said loudly as the server starts and by `vitrine doctor` when it listens beyond this machine
 * (VITRINE_HOST, `host` in config.json, `vitrine serve --host`); null for a loopback address.
 */
export function listenWarning(host: string): string | null {
  const name = host
    .trim()
    .replace(/^\[|\]$/g, '')
    .toLowerCase();
  if (LOOPBACK_NAMES.has(name) || LOOPBACK.test(name)) return null;
  const where = EVERYWHERE.has(name)
    ? `${name}, every network address of this computer`
    : `${name}, beyond this computer`;
  return `THE PAGE HAS NO PASSWORD and listens on ${where}: anyone whose device can reach that address can read what your sessions did. Listen on 127.0.0.1 instead (VITRINE_HOST, or host in config.json) and put something that asks who it is in front`;
}

export interface HostHeader {
  /** Lower case, no trailing dot; an IPv6 address without brackets. */
  name: string;
  port: number | null;
}

/** `name[:port]` or `[IPv6][:port]`; a name of letters, digits, dots, hyphens and underscores. */
const HOST = /^(?:\[([0-9A-Fa-f:.]+)\]|([A-Za-z0-9_.-]+))(?::(\d{1,5}))?$/;

/** An IPv6 address in its shortest form, or null when it is not one. */
function ipv6(text: string): string | null {
  try {
    return new URL(`http://[${text}]/`).hostname.slice(1, -1);
  } catch {
    return null;
  }
}

/**
 * A Host header's name and port; null when there is none, or it is not one host (two joined with
 * a comma, a space, a path, a bad port).
 */
export function parseHost(header: string | null): HostHeader | null {
  if (!header) return null;
  const match = HOST.exec(header);
  if (!match) return null;
  const [, v6, plain, digits] = match;
  const port = digits === undefined ? null : Number(digits);
  if (port !== null && (port < 1 || port > 65_535)) return null;
  const name = v6 !== undefined ? ipv6(v6) : (plain ?? '').toLowerCase().replace(/\.$/, '');
  return name ? { name, port } : null;
}

/** The host name of an address such as VITRINE_URL, or null. */
function urlName(url: string): string | null {
  try {
    return parseHost(new URL(url).host)?.name ?? null;
  } catch {
    return null;
  }
}

export interface ServerNames {
  /** The address the server listens on (VITRINE_HOST, `host` in config.json). */
  listen: string;
  /** The address people open (VITRINE_URL, `url` in config.json): its host name. */
  url?: string | null;
  /** More names (VITRINE_ALLOWED_HOSTS, `allowedHosts` in config.json), as extraHostNames reads them. */
  extra?: readonly string[];
}

/** Every name a request may give in Host. */
export function allowedNames({ listen, url, extra = [] }: ServerNames): ReadonlySet<string> {
  const names = new Set(LOOPBACK_NAMES);
  const bare = listen.includes(':') && !listen.startsWith('[') ? `[${listen}]` : listen;
  const own = parseHost(bare)?.name;
  if (own) names.add(own);
  const opened = url ? urlName(url) : null;
  if (opened) names.add(opened);
  for (const entry of extra) {
    const name = parseHost(entry)?.name;
    if (name) names.add(name);
  }
  return names;
}

/**
 * The extra names an install answers to (behind a proxy of its own), none by default; `ignored`
 * holds entries that are not a host name, as written.
 */
export function extraHostNames(): { names: string[]; ignored: string[] } {
  const names: string[] = [];
  const ignored: string[] = [];
  for (const entry of allowedHostsSetting()) {
    const name = typeof entry === 'string' ? parseHost(entry)?.name : undefined;
    if (!name) ignored.push(String(entry));
    else if (!names.includes(name)) names.push(name);
  }
  return { names, ignored };
}

/** What this install answers to, from its settings; `listen` when the server was given its own. */
export function serverNames(listen = listenHost()): ServerNames {
  return { listen, url: publicUrl(), extra: extraHostNames().names };
}

/** A name as it is written in a URL: an IPv6 address in brackets. */
export const shownName = (name: string): string => (name.includes(':') ? `[${name}]` : name);
