// The test files a repository itself says are heavy: `.vitrine/heavy-tests.txt`, one path from the
// repository's root a line, `#` starting a comment. A test runner's command names a file, not what
// the file starts, so the heavy slot's hook cannot tell `bun test tests/server.test.ts` from a unit
// test by its text (docs/slot.md, "A repository's own heavy tests"). A script of its own in the list
// (`bun tests/seed.ts`, `scripts/load`) is heavy when it is run.
//
// Read by the hook, only for a command that runs tests or a file of a repository: the list is looked for from the command's
// folder up to the repository's root, and read once. The list holds paths and never patterns, so a
// repository cannot make the hook slow or have it do anything.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';

export const HEAVY_TESTS = '.vitrine/heavy-tests.txt';
const MAX_BYTES = 256 * 1024;

/** A command that runs tests, as `normalisations` leaves it (slot-config.ts). */
const RUNNER =
  /^(?:(?:npm|pnpm|yarn|bun|deno|node) (?:run )?(?:--)?test(?::\S+)?|vitest(?: run)?|jest|mocha|pytest|python3? -m pytest)(?= |$)/;

/** What a package script's name says it runs, when its text is not read. */
const SCRIPT = '(?:run )?(?:test|e2e)(?::\\S+)?';
const LISTING = '--(?:collect-only|co|listTests|list)(?= |$)';

/**
 * Commands of test runners that list what would run and run none of it, each by that runner's own
 * option. Not here, because they have none: `bun test`, `node --test`, `cypress run`. Nor what
 * compiles the project before it lists: `cargo test -- --list`, `swift test list`.
 */
const LISTS: readonly RegExp[] = [
  /^(?:pytest|python3? -m pytest)(?= ).* --(?:collect-?only|co|setup-plan|fixtures|fixtures-per-test|markers)(?= |$)/,
  /^jest(?= ).* --(?:listTests|showConfig)(?= |$)/,
  /^vitest list(?= |$)/,
  /^mocha(?= ).* --dry-run(?= |$)/,
  /^playwright test(?= ).* --list(?= |$)/,
  /^deno test(?= ).* --no-run(?= |$)/,
  // What follows `-args` is the tests' own.
  /^go test(?= )(?:(?! -args ).)* (?:-n|--?list(?:=\S+)?)(?= |$)/,
  /^gradlew?(?= ).* (?:-m|--dry-run)(?= |$)/,
  // A package script hands its options on; npm only those after `--`. The script's own text, where
  // it can be read, still decides (repo-scripts.ts). `bun test` is Bun's runner, not a script.
  new RegExp(`^npm ${SCRIPT} (?:.* )?-- (?:.* )?${LISTING}`),
  new RegExp(`^(?:pnpm|yarn|bun(?! test )) ${SCRIPT} (?:.* )?${LISTING}`),
];

/** Whether a command, as `normalise` leaves it, only lists tests. */
export const onlyLists = (command: string): boolean => LISTS.some((rule) => rule.test(command));

/** Runners' options whose value is the next word, which is no file. */
const VALUED = new Set(
  (
    '-t --test-name-pattern --testNamePattern --timeout --testTimeout --rerun-each --retry --seed ' +
    '--reporter --reporter-outfile --coverage-reporter --coverage-dir --max-concurrency ' +
    '--maxWorkers --preload -r --require --env-file --config -c --project -k -m -g --grep'
  ).split(' '),
);

/** The list that holds for `dir`: absolute paths; null when its repository has none. */
function listFor(dir: string): string[] | null {
  for (let at = dir; ; at = dirname(at)) {
    const path = join(at, HEAVY_TESTS);
    if (existsSync(path)) {
      if (statSync(path).size > MAX_BYTES) return null;
      const lines = readFileSync(path, 'utf8').split('\n');
      return lines
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('#'))
        .map((line) => resolve(at, line));
    }
    if (existsSync(join(at, '.git')) || dirname(at) === at) return null;
  }
}

/**
 * Whether a simple command, run in `dir`, runs a test file its repository lists as heavy: one it
 * names, one its filter or folder takes in (`bun test gate`, `bun test tests`, `tests/link-*`), or
 * any below `dir` when it names none.
 */
export function runsHeavyTest(command: string, dir: string): boolean {
  const runner = RUNNER.exec(command)?.[0];
  if (runner === undefined) return false;
  const named: string[] = [];
  const words = command.slice(runner.length).split(' ').filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    const word = words[i] ?? '';
    if (VALUED.has(word)) i++;
    else if (!word.startsWith('-')) named.push(word.replace(/[*?[{$].*$/, '').replace(/^\.\//, ''));
  }
  // A file named by its whole path, or through `..`, may be another repository's.
  const folders = named.filter((name) => /^(?:\/|\.\.\/)/.test(name));
  const lists = [dir, ...folders.map((name) => dirname(resolve(dir, name)))].map(listFor);
  const heavy = new Set(lists.flatMap((list) => list ?? []));
  // None named, or only what a variable or a wildcard stands for: any below the folder.
  const any = named.length === 0 || named.includes('');
  const places = any ? [] : named.map((name) => ({ name, path: resolve(dir, name) }));
  return [...heavy].some((path) => {
    const from = relative(dir, path);
    if (any) return !from.startsWith('..');
    return places.some((place) => from.includes(place.name) || path.startsWith(place.path));
  });
}

/**
 * A file a command names, by its whole path. One under a folder the line does not say
 * (`"$ROOT/scripts/load"`, as scripts write it) is looked for from the repository's root.
 */
export function fileAfter(dir: string, named: string): string | null {
  const below = /^\$(?:\{[^}]*\}|\w+)\/([^$]+)$/.exec(named)?.[1];
  if (below === undefined) return folderAfter(dir, named);
  for (let at = dir; ; at = dirname(at)) {
    if (existsSync(join(at, '.git'))) return join(at, below);
    if (dirname(at) === at) return null;
  }
}

/** Whether a file, by its whole path, is in the list of its repository. */
export const isListed = (file: string): boolean => listFor(dirname(file))?.includes(file) ?? false;

/** The folder a `cd` leads to from `dir`; null when the line does not say (`cd "$X"`, `cd -`). */
export function folderAfter(dir: string | null, target: string | undefined): string | null {
  if (target === undefined) return homedir();
  if (target === '-' || /[$`]/.test(target)) return null;
  const path = target.replace(/^~(?=\/|$)/, homedir());
  return path.startsWith('/') ? resolve(path) : dir && resolve(dir, path);
}
