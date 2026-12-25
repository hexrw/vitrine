// The data folder's mode. It holds what every session showed, secrets on their screens included, so
// it is made for this account alone (0700). One that exists with a looser mode is tightened as the
// server starts, but only the default one, `data/` in the checkout, which nobody but Vitrine makes:
// a folder VITRINE_HOME names, or a link in the default one's place, may be the person's own and
// shared on purpose, so `vitrine doctor` says it instead. Never anything inside the folder.
import { chmodSync, existsSync, lstatSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homeDir, rootDir } from './paths.ts';

const OWN = 0o700;
/** What the mode lets this account's group and everyone else do. */
const OTHERS = 0o077;

/** The data folder, made when it is not there; one that is keeps its mode. */
export function makeDataFolder(dir = homeDir()): void {
  if (existsSync(dir)) return;
  // The folders above it are not Vitrine's: made as any other.
  mkdirSync(dirname(dir), { recursive: true });
  // Recursive, so that another process making it at the same moment is no error.
  mkdirSync(dir, { recursive: true, mode: OWN });
}

/** Its permission bits; null when it cannot be read. */
function modeOf(dir: string): number | null {
  try {
    return statSync(dir).mode & 0o777;
  } catch {
    return null;
  }
}

/** Whether the folder is the one Vitrine makes by itself: `data/` in the checkout, and no link. */
function madeHere(dir: string, made: string): boolean {
  try {
    return dir === made && lstatSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/** Tightens the default data folder to this account; the mode it had, or null when left alone. */
export function tightenDataFolder(
  dir = homeDir(),
  made = join(rootDir(), 'data'),
): { from: number } | null {
  const mode = modeOf(dir);
  if (mode === null || (mode & OTHERS) === 0 || !madeHere(dir, made)) return null;
  try {
    chmodSync(dir, OWN);
    return { from: mode };
  } catch {
    // Another account's folder: the doctor's line says it.
    return null;
  }
}

/** `vitrine doctor`'s line: where the folder is, and whether other accounts can open it. */
export function dataFolderLine(dir = homeDir()): string {
  const mode = modeOf(dir);
  if (mode === null || (mode & OTHERS) === 0) return dir;
  const octal = mode.toString(8).padStart(3, '0');
  return `${dir} (mode ${octal}, open to other accounts of this computer: chmod 700 it)`;
}
