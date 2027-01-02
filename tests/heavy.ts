// Which test files are heavy, and whether one may run now (docs/testing.md, "Heavy test files").
//
// A test file is heavy when its own code, or a helper of tests/ it takes something from, starts a
// process or opens a port. Comments and type imports do not count, and neither does what the code
// under test starts by itself (a `git` it asks).
//
// Two things read this: tests/heavy-preload.ts, before any test file runs, and
// tests/heavy-tests.test.ts, which keeps .vitrine/heavy-tests.txt (what the slot's hook reads) true.
//
//   scripts/pinned-bun tests/heavy.ts            print the heavy test files
//   scripts/pinned-bun tests/heavy.ts --write    write them to .vitrine/heavy-tests.txt
//
// Nothing of src/ is imported: the preload runs before a test has set its environment, and a module
// it loaded would be the one the test gets.
import { Database } from 'bun:sqlite';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';

export const ROOT = resolve(import.meta.dir, '..');
export const LIST = '.vitrine/heavy-tests.txt';

/** Calls that start a process or open a port, as they stand once comments and types are gone. */
const STARTS =
  /\bBun\.(?:serve|listen|spawn\w*)\(|(?<![.#\w])(?:serve|spawn|runCommand|createServer|tcpServer|tlsServer)\(/;

const transpilers = {
  ts: new Bun.Transpiler({ loader: 'ts' }),
  tsx: new Bun.Transpiler({ loader: 'tsx' }),
};

/** The call that makes a test file heavy and the file it stands in, or null for a light one. */
export interface Reason {
  call: string;
  file: string;
}

/** Why `file` (an absolute path) is heavy, or null. `seen` holds what was already read. */
export function heavyReason(file: string, root = ROOT, seen = new Set<string>()): Reason | null {
  seen.add(file);
  const transpiler = transpilers[file.endsWith('x') ? 'tsx' : 'ts'];
  const code = transpiler.transformSync(readFileSync(file, 'utf8'));
  const call = STARTS.exec(code)?.[0];
  if (call) return { call: `${call})`, file: relative(root, file) };
  for (const { path } of transpiler.scanImports(code)) {
    if (!path.startsWith('.')) continue;
    const helper = resolve(dirname(file), path);
    if (seen.has(helper) || !/\.tsx?$/.test(helper) || !existsSync(helper)) continue;
    if (!helper.startsWith(join(root, 'tests/'))) continue;
    const reason = heavyReason(helper, root, seen);
    if (reason) return reason;
  }
  return null;
}

/** Every heavy test file under tests/, from the repository's root, in order. */
export const heavyFiles = (root = ROOT): string[] =>
  [...new Bun.Glob('tests/**/*.test.{ts,tsx}').scanSync({ cwd: root })]
    .filter((path) => heavyReason(join(root, path), root))
    .sort();

/** Files that are no tests and heavy to run: a release, and a demo store with its videos. */
export const SCRIPTS = ['scripts/release.ts', 'tests/e2e/seed.ts'];

export const listText = (files: readonly string[]): string =>
  `# Test files that start a process or open a port: a run of one takes the heavy slot (docs/slot.md).
# Written by scripts/pinned-bun tests/heavy.ts --write; tests/heavy-tests.test.ts keeps it true.
${files.join('\n')}
# Scripts as heavy as those.
${SCRIPTS.join('\n')}
`;

type Env = Record<string, string | undefined>;

/**
 * Where the installed Vitrine keeps its slot, or null without one: $VITRINE_HOME, else the data
 * folder beside the `vitrine` command. A $VITRINE_HOME with no slot in it (a test's temporary
 * folder) does not hide the installed one.
 */
export function slotFolder(env: Env): string | null {
  const command =
    Bun.which('vitrine', { PATH: env.PATH ?? '' }) ??
    join(env.HOME || homedir(), '.local/bin/vitrine');
  const homes = [
    env.VITRINE_HOME,
    existsSync(command) ? join(dirname(dirname(realpathSync(command))), 'data') : undefined,
  ];
  for (const home of homes) {
    if (home && existsSync(join(home, 'slot/config.json'))) return join(home, 'slot');
  }
  return null;
}

/** Whether the owner's slot is on and counts test runs. One that is not JSON is off to Vitrine too. */
function guards(folder: string): boolean {
  const text = readFileSync(join(folder, 'config.json'), 'utf8');
  try {
    const config = JSON.parse(text);
    return config?.enabled === true && config.kinds?.tests?.on !== false;
  } catch {
    return false;
  }
}

/** Whether `session` holds a slot. Opened to read only: a checkout never upgrades a live file. */
function holds(folder: string, session: string): boolean {
  const path = join(folder, 'slot.db');
  if (!existsSync(path)) return false;
  const db = new Database(path, { readonly: true });
  try {
    db.exec('PRAGMA busy_timeout = 1000');
    return db.query('SELECT 1 FROM holds WHERE session = ?').get(session) !== null;
  } finally {
    db.close();
  }
}

/** Who runs this, as `vitrine slot` names them (src/cli/slot.ts): the session, else the shell. */
const whoOf = (env: Env, shell: number) =>
  env.VITRINE_SESSION || env.CLAUDE_CODE_SESSION_ID || `manual-${shell}`;

/** Whether heavy test files may run here. */
export interface Answer {
  run: boolean;
  /** Why the slot could not be read, after every try; then they may not. */
  unreadable?: string;
}

/** How often the slot is read before it counts as unreadable, and the wait between two tries. */
export const TRIES = 5;
const PAUSE_MS = 400;

/**
 * Heavy test files may run in CI, where a person said so, where no slot is installed or it is off,
 * and where this session holds it. A slot that is there and cannot be read (locked, half written, no
 * permission) is most often in use at that moment: it is read again for a few seconds, and then they
 * may not. What it would have said is not known, and another session may be at its heavy work.
 */
export function askSlot(
  env: Env = process.env,
  shell = process.ppid,
  pause: (ms: number) => void = Bun.sleepSync,
): Answer {
  if (env.CI && !/^(0|false)$/i.test(env.CI)) return { run: true };
  if (/^(light|off|0)$/.test(env.VITRINE_SLOT ?? '')) return { run: true };
  for (let tries = 1; ; tries++) {
    try {
      const folder = slotFolder(env);
      return { run: !folder || !guards(folder) || holds(folder, whoOf(env, shell)) };
    } catch (error) {
      if (tries >= TRIES) return { run: false, unreadable: (error as Error).message };
      pause(PAUSE_MS);
    }
  }
}

export const mayRunHeavy = (env: Env = process.env, shell = process.ppid): boolean =>
  askSlot(env, shell).run;

/** What a person or an agent reads in place of the run. */
export const refusal = (
  file: string,
  { call, file: where }: Reason,
  unreadable?: string,
): string => {
  const needs = `${file} was not run. This test file starts processes or opens a port (${call} in ${where}), so it needs this machine's heavy slot`;
  if (unreadable !== undefined) {
    return `${needs}, and whether this session holds it could not be read, in ${TRIES} tries: ${unreadable}
  See what the slot says, which also sets a broken file aside:  vitrine slot status
  Then take the slot and run the file again:                    vitrine slot acquire
  Or leave the file to CI, and say that it was not run here.
VITRINE_SLOT=light runs it without the slot; that is for the machine's owner to decide.`;
  }
  return `${needs}, which this session does not hold.
  Take the slot, then run the file again:  vitrine slot acquire
  Give it back when the last one is done:  vitrine slot release
  Or leave the file to CI, and say that it was not run here.
VITRINE_SLOT=light runs it without the slot; that is for the machine's owner to decide.`;
};

if (import.meta.main) {
  const text = listText(heavyFiles());
  if (process.argv.includes('--write')) writeFileSync(join(ROOT, LIST), text);
  else process.stdout.write(text);
}
