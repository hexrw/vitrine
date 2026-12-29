// This computer as the computers linked with it know it (docs/computers.md): by an id of its own,
// made once and kept in the data folder's `computer.json` (0600), never by its host name, which two
// computers may share. The file is in no backup (src/core/backup.ts takes the store, files/,
// projects/, improvements/ and the vault): a store restored on another computer meets an id that is
// not its own, and every link in it counts as revoked (src/core/computers.ts).
//
// It is made the first time a link is asked for. A computer nobody links has none.
import { randomUUID } from 'node:crypto';
import { linkSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import packageJson from '../../package.json' with { type: 'json' };
import type { Computer } from '../shared/types.ts';
import { makeDataFolder } from './data-folder.ts';
import { HOST, homeDir } from './paths.ts';

export const computerFile = (home = homeDir()): string => join(home, 'computer.json');

/** A computer's id as one is made: what a link's key, a file's name and a path may hold. */
const COMPUTER_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const isComputerId = (value: unknown): value is string =>
  typeof value === 'string' && COMPUTER_ID.test(value);

/** This computer's id, or null while it has none: nothing is made. */
export function knownComputerId(home = homeDir()): string | null {
  let text: string;
  try {
    text = readFileSync(computerFile(home), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  try {
    const { id } = JSON.parse(text) as { id?: unknown };
    return isComputerId(id) ? id : null;
  } catch {
    return null;
  }
}

/** This computer's id, made on first use. A file that holds none is replaced: its links are over. */
export function computerId(home = homeDir()): string {
  const known = knownComputerId(home);
  if (known !== null) return known;
  makeDataFolder(home);
  const path = computerFile(home);
  const own = `${path}.${process.pid}.tmp`;
  writeFileSync(own, `${JSON.stringify({ id: randomUUID() })}\n`, { mode: 0o600 });
  try {
    try {
      // The first of two processes at once makes it; the other reads what that one made.
      linkSync(own, path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (knownComputerId(home) === null) {
        rmSync(path, { force: true });
        linkSync(own, path);
      }
    }
  } finally {
    rmSync(own, { force: true });
  }
  const made = knownComputerId(home);
  if (made === null) throw new Error(`${path} cannot be read back`);
  return made;
}

/**
 * What this computer is called on the pages of the others: its host name, or VITRINE_COMPUTER_NAME
 * where two would be called the same.
 */
export const computerName = (): string => process.env.VITRINE_COMPUTER_NAME?.trim() || HOST;

/** This computer as it tells the others about itself; `url` null: it cannot be reached. */
export const thisComputer = (kind: Computer['kind'], url: string | null): Computer => ({
  id: computerId(),
  name: computerName(),
  kind,
  url,
  vitrine: packageJson.version,
  link: 1,
});

/** Test only (two Vitrines on one machine): a link may go over plain http to 127.0.0.1. */
export const loopbackLinks = (): boolean => process.env.VITRINE_LINK_LOOPBACK === '1';

/**
 * The address of a computer to link with, as typed or as it gave it: `https://<name>`, or null. What
 * crosses the network goes under a certificate that proves the name, so no plain http, no bare IP
 * address and none of this machine's own names; an address of more than a host is no such address.
 */
export function linkAddress(given: string): string | null {
  const text = given.trim();
  if (text === '' || text.length > 300) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') return null;
  const name = url.hostname.toLowerCase().replace(/\.$/, '');
  if (url.protocol === 'http:') {
    return loopbackLinks() && name === '127.0.0.1' && url.port !== '' ? url.origin : null;
  }
  // A public certificate names a host with a dot in it; one of digits alone at its end is an address.
  if (url.protocol !== 'https:' || !/^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/.test(name)) return null;
  if (/\.\d+$/.test(name) || name.endsWith('.localhost')) return null;
  return `https://${name}${url.port === '' ? '' : `:${url.port}`}`;
}

/** Another computer's words as shown here: one line, no control or format characters, clipped. */
export function plainText(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  const line = value
    .slice(0, max * 8)
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/\p{Cf}/gu, '')
    .replace(/ {2,}/g, ' ')
    .trim();
  const chars = [...line];
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : line;
}

/** Another computer's words over several lines: its lines and tabs kept, the rest as above. */
export function blockText(value: unknown, max = 20_000): string | null {
  if (typeof value !== 'string') return null;
  const text = value
    .slice(0, max)
    .replace(/\r\n?/g, '\n')
    .replace(/[^\P{Cc}\n\t]/gu, '')
    .replace(/[^\P{Cf}\u200d]/gu, '');
  return text.trim() === '' ? null : text;
}

/** What another computer says of itself, checked; null when it is not one. */
export function readComputer(value: unknown): Computer | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (!isComputerId(v.id) || typeof v.link !== 'number' || v.link < 1) return null;
  return {
    id: v.id,
    name: plainText(v.name, 80) || 'Computer',
    kind: v.kind === 'server' ? 'server' : 'own',
    url: typeof v.url === 'string' ? linkAddress(v.url) : null,
    vitrine: plainText(v.vitrine, 40),
    link: 1,
  };
}
