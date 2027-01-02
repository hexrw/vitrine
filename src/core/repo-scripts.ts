// What a script of a repository runs, read for the heavy slot's hook (slot-config.ts; docs/slot.md,
// "A repository's own scripts"): a package script's text from the nearest package.json, and a shell
// script's from its file. Both are read as shell lines by the patterns that hold for any command, so
// a repository can have a command of its own wait for the slot and nothing else. Nothing is run.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

const MAX_PACKAGE = 256 * 1024;
const MAX_SCRIPT = 32 * 1024;

/** How many files one command line may have read. */
export const MAX_FILES = 12;

/** A file's text; null when it is none, or too large to be one a person wrote. */
function textOf(path: string, limit: number): string | null {
  try {
    const stat = statSync(path);
    return stat.isFile() && stat.size <= limit ? readFileSync(path, 'utf8') : null;
  } catch {
    return null;
  }
}

/** A word as a shell line has it again. */
const quoted = (word: string): string =>
  /^[\w./:=@%+,*{}[\]$-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;

/**
 * The lines a package script runs and the folder they run in: its `pre` script, its own text with
 * `args` after it, its `post` script. Null when the nearest package.json has none of that name.
 */
export function packageScript(
  dir: string,
  name: string,
  args: readonly string[] = [],
): { lines: string[]; dir: string } | null {
  for (let at = dir; ; at = dirname(at)) {
    const path = join(at, 'package.json');
    if (existsSync(path)) {
      let scripts: Record<string, unknown>;
      try {
        scripts = JSON.parse(textOf(path, MAX_PACKAGE) ?? '{}')?.scripts ?? {};
      } catch {
        return null;
      }
      const of = (key: string): string[] => {
        const text = Object.hasOwn(scripts, key) ? scripts[key] : null;
        return typeof text === 'string' ? [text] : [];
      };
      const [main] = of(name);
      if (main === undefined) return null;
      const line = [main, ...args.filter((arg, i) => i > 0 || arg !== '--').map(quoted)].join(' ');
      return { lines: [...of(`pre${name}`), line, ...of(`post${name}`)], dir: at };
    }
    if (dirname(at) === at) return null;
  }
}

/** The text of a shell script: a file whose first line names a shell, or one named `.sh`. */
export function shellScript(path: string): string | null {
  if (/\.(?:[cm]?[jt]sx?|py|rb|pl|php)$/.test(path)) return null;
  const text = textOf(path, MAX_SCRIPT);
  if (text === null) return null;
  const first = text.slice(0, 200).split('\n', 1)[0] ?? '';
  if (first.startsWith('#!')) return /\b(?:ba|da|k|z)?sh\b/.test(first) ? text : null;
  return /\.(?:ba|z)?sh$/.test(path) ? text : null;
}
