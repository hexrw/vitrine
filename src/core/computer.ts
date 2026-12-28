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
