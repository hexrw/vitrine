// What a simple command is for the heavy slot's patterns (src/core/slot-config.ts; docs/slot.md, "What
// counts as heavy") and for the never-run list (never-run.ts): the same command is written in many
// ways, and each is brought to the plain one they name. `scripts/pinned-bun --cwd=web run playwright test a` is `bun run playwright test a`
// and `playwright test a`; `docker compose -f x.yml up` is `docker compose up`.
//
// Words in, text out: nothing is read from disk here and nothing is started. What a package script
// or a shell script of the repository runs is read by who asks (`scripts`, `files`).
import { dropLeading, newRoom, type Room, shellRun, takeWords } from './shell-line.ts';
import { isWrapperScript, runtimeOf } from './wrapper-script.ts';

/** What one simple command may run. */
export interface Forms {
  /** The command as the patterns see it, the plainest readings last. */
  forms: string[];
  /** The same readings in the command's own words, one for each form. */
  commands: string[][];
  /** Package scripts it runs by name, with what follows the name. */
  scripts: { name: string; args: string[] }[];
  /** Files it runs, as they are written: a script by its path, a runtime's or a shell's. */
  files: string[];
  /** What may still be read of its line. */
  room: Room;
  /** After a program nobody knows only the command right behind it, not one at each word. */
  near: boolean;
}

export const newForms = (room = newRoom(), near = false): Forms => ({
  forms: [],
  commands: [],
  scripts: [],
  files: [],
  room,
  near,
});

/** A word as the patterns see it: quoted text with a space in it (`echo "npm run dev"`) is Q. */
export const asWord = (word: string): string => (/\s/.test(word) || word === '' ? 'Q' : word);

/** A word the shell expands from a variable the line does not set: its program is unknown. */
export const UNRESOLVED = /\$(\w|\{)/;

const base = (word: string): string => word.replace(/^.*\//, '');

/** Packages whose command has another name. */
const PACKAGE_TOOLS = new Map([
  ['@playwright/test', 'playwright'],
  ['@tauri-apps/cli', 'tauri'],
  ['@angular/cli', 'ng'],
  ['typescript', 'tsc'],
]);

const IN_MODULES = /^(?:.*\/)?node_modules\/(?:\.bin\/([^/]+)|((?:@[^/]+\/)?[^/]+)(?:\/|$))/;

/**
 * A program's name: its folder dropped, a package's file named for its command
 * (`node_modules/vite/bin/vite.js` is `vite`), a version taken off (`playwright@1.64`), and one
 * named for a runtime read as it (`pinned-bun` is `bun`).
 */
export function programOf(word: string): string {
  const inside = IN_MODULES.exec(word);
  const name = (inside ? (inside[1] ?? inside[2] ?? '') : word).replace(/(?!^)@[^/@]*$/, '');
  const program = PACKAGE_TOOLS.get(name) ?? base(name);
  return runtimeOf(program) ?? program;
}

const set = (words: string): ReadonlySet<string> => new Set(words.split(' '));

/** Options that name a folder or a package, wherever they stand. */
const ELSEWHERE = set('--prefix -C --cwd --dir --filter -F -w --workspace');

/** The program by its name, `--prefix DIR` and its like out. */
function shape(words: readonly string[]): string {
  const out: string[] = [asWord(programOf(words[0] ?? ''))];
  let skip = false;
  for (const word of words.slice(1)) {
    if (skip) skip = false;
    else if (ELSEWHERE.has(word)) skip = true;
    else if (!/^--(prefix|cwd|dir|filter|workspace)=/.test(word)) out.push(asWord(word));
  }
  return out.join(' ');
}

// ------------------------------------------------- programs that run others

/** Options whose value is the next word, before what a program runs. */
const VALUED = new Map<string, ReadonlySet<string>>([
  [
    'npm',
    set(
      '--prefix -C -w --workspace --userconfig --globalconfig --loglevel --cache --registry -p --package',
    ),
  ],
  ['pnpm', set('--prefix -C --dir --filter -F --filter-prod --reporter --loglevel --package')],
  [
    'yarn',
    set(
      '--cwd --mutex --cache-folder --registry --include --exclude --from -j --jobs -p --package',
    ),
  ],
  [
    'bun',
    set(
      '--cwd --filter -F --env-file --config -c -r --preload --import --require --port --conditions ' +
        '--shell --define -d --loader -l --tsconfig-override -p --package --elide-lines --backend',
    ),
  ],
  ['deno', set('--config -c --env-file --cwd --import-map --lock')],
  ['node', set('-r --require --import --loader --experimental-loader --env-file --conditions -C')],
  ['python', set('-W -X')],
  [
    'docker',
    set(
      '-H --host -c --context --config -l --log-level -f --file -p --project-name --profile ' +
        '--env-file --project-directory --ansi --progress --parallel',
    ),
  ],
  ['cargo', set('--config -Z --color -C')],
  ['make', set('-C --directory -f --file --makefile -I --include-dir -o -W')],
  ['gradle', set('-p --project-dir -b -c -g -I --init-script -x --exclude-task')],
  ['mvn', set('-f --file -s --settings -pl --projects -P -T --threads')],
  ['git', set('-C -c --git-dir --work-tree --namespace --config-env --attr-source')],
]);

/** Past the options at `at`, and their values. */
function pastOptions(words: readonly string[], at: number, program: string): number {
  const valued = VALUED.get(program);
  let i = at;
  while ((words[i] ?? '').startsWith('-')) i += valued?.has(words[i] ?? '') ? 2 : 1;
  return i;
}

/** Without any option, wherever it stands. */
function withoutOptions(words: readonly string[], program: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    i = pastOptions(words, i, program);
    const word = words[i];
    if (word !== undefined) out.push(word);
  }
  return out;
}

const PACKAGE_MANAGERS = set('npm pnpm yarn bun deno');
const RUNTIMES = set('node tsx ts-node python python3 ruby');
const RUN = set('run run-script rum urn task');
const EXEC = set('x exec dlx');
/** What a package manager does itself: never a script's name. `test` and `start` are scripts but to bun. */
const OWN = set(
  'install i add a ci remove rm uninstall update up upgrade link unlink publish audit outdated why ' +
    'init create patch dedupe import rebuild pack login logout config help info list ls pm',
);
const BUN_OWN = set('test build repl');

/** Names a file rather than a script: `src/server.ts`, `./x`, `server.ts`. */
const FILE = /^[.~]{0,2}\/|\/.*\.\w+$|\.(?:[cm]?[jt]sx?|py|rb|sh)$|(?:^|\/)node_modules\//;

const CARGO = new Map([
  ['b', 'build'],
  ['c', 'check'],
  ['r', 'run'],
  ['t', 'test'],
]);

/** A command in its plainest words, and what it runs: another command, a package script, a file. */
interface Plain {
  words: string[];
  runs?: string[];
  script?: { name: string; args: string[] };
  file?: string;
}

/** A file given to a runtime: a package's own command, or a file of the repository. */
function runsFile(program: string, file: string, args: string[]): Plain {
  const words = [program, file, ...args];
  return IN_MODULES.test(file) ? { words, runs: [file, ...args] } : { words, file };
}

function packageManager(name: string, args: readonly string[]): Plain {
  let i = pastOptions(args, 0, name);
  if (name === 'yarn' && args[i] === 'workspace') i = pastOptions(args, i + 2, name);
  if (name === 'yarn' && args[i] === 'workspaces' && args[i + 1] === 'foreach') {
    i = pastOptions(args, i + 2, name);
  }
  const verb = args[i];
  if (verb === undefined) return { words: [name] };
  if (EXEC.has(verb)) {
    const runs = args.slice(pastOptions(args, i + 1, name));
    // `bun exec` is a shell of its own, given one line.
    const line = name === 'bun' && verb === 'exec' ? (runs[0] ?? '').trim().split(/\s+/) : runs;
    return { words: [name, verb, ...runs], runs: line };
  }
  const run = RUN.has(verb);
  const at = run ? pastOptions(args, i + 1, name) : i;
  const script = args[at];
  if (script === undefined) return { words: [name, verb] };
  const after = args.slice(at + 1);
  if ((name === 'bun' || name === 'deno') && FILE.test(script)) {
    return runsFile(name, script, after);
  }
  const called = name === 'npm' && (script === 't' || script === 'tst') ? 'test' : script;
  const words = [name, ...(run ? ['run'] : []), called, ...after];
  if (!run && (OWN.has(called) || (name === 'bun' && BUN_OWN.has(called)))) return { words };
  return { words, script: { name: called, args: after }, runs: [called, ...after] };
}

function runtime(name: string, args: readonly string[]): Plain {
  const python = name.startsWith('python');
  const i = pastOptions(args, 0, python ? 'python' : 'node');
  const options = args.slice(0, i);
  // `python3 -m pytest`: the module is the program.
  const module = python ? args.indexOf('-m') : -1;
  if (module >= 0 && module <= i) return { words: [name, ...args], runs: args.slice(module + 1) };
  if (options.includes('--test')) return { words: [name, '--test', ...args.slice(i)] };
  const file = args[i];
  // `-e` and `-c` run their text, which is no shell's.
  if (file === undefined || options.some((o) => /^(-e|-p|-c|--eval|--print|-pe)$/.test(o))) {
    return { words: [name, ...args] };
  }
  return runsFile(name, file, args.slice(i + 1));
}

/** `docker --context x compose -f y.yml up -d` is `docker compose up -d`; podman is docker. */
function docker(program: string, args: readonly string[]): Plain {
  const name = program.replace(/^(podman|nerdctl)/, 'docker');
  const out: string[] = [];
  let i = pastOptions(args, 0, 'docker');
  while (/^(compose|buildx|builder|image)$/.test(args[i] ?? '')) {
    out.push(args[i] ?? '');
    i = pastOptions(args, i + 1, 'docker');
  }
  return { words: [name, ...out, ...args.slice(i)] };
}

/** `gh pr -R example/shop merge 12` is `gh pr merge 12`, whichever repository it names. */
function withoutRepository(args: readonly string[]): string[] {
  return args.filter(
    (word, i) => !/^(-R|--repo$|--repo=)/.test(word) && !/^(-R|--repo)$/.test(args[i - 1] ?? ''),
  );
}

/** The command of a program that takes options before what it does, or runs another; else null. */
function plain(program: string, args: readonly string[]): Plain | null {
  if (PACKAGE_MANAGERS.has(program)) return packageManager(program, args);
  if (RUNTIMES.has(program)) return runtime(program, args);
  if (/^(docker|podman|nerdctl)(-compose)?$/.test(program)) return docker(program, args);
  if (program === 'git') {
    return { words: [program, ...args.slice(pastOptions(args, 0, program))] };
  }
  if (program === 'gh' || program === 'glab') {
    return { words: [program, ...withoutRepository(args)] };
  }
  if (program === 'cargo') {
    const rest = (args[0] ?? '').startsWith('+') ? args.slice(1) : args;
    const [verb = '', ...after] = rest.slice(pastOptions(rest, 0, 'cargo'));
    return { words: [program, CARGO.get(verb) ?? verb, ...after] };
  }
  if (program === 'make' || program === 'gmake') {
    // `-n` prints what would run, `-q` only answers.
    if (args.some((word) => /^(-n|-q|--dry-run|--just-print|--question)$/.test(word))) return null;
    const targets = withoutOptions(args, 'make').filter((word) => !/^(\w+[:+?]?=|\d+$)/.test(word));
    return { words: ['make', ...targets] };
  }
  if (/^(gradlew?|mvnw?)$/.test(program)) {
    // Gradle's dry run does no task; Maven has none.
    if (program.startsWith('gradle') && args.some((word) => /^(-m|--dry-run)$/.test(word))) {
      return null;
    }
    const tasks = withoutOptions(args, program.startsWith('mvn') ? 'mvn' : 'gradle');
    return { words: [program, ...tasks.map((task) => task.replace(/^.*:/, ''))] };
  }
  return null;
}

// -------------------------------------------------------------- the readings

/**
 * Where the command after a wrapper script may start when one of the script's own options takes
 * the next word as its value (`with-lock --name web bun run build`: at `bun`). Only a word right
 * after an option is ever passed over.
 */
function pastOptionValues(words: readonly string[]): number[] {
  const starts: number[] = [];
  let i = 1;
  while (starts.length < MAX_OPTIONS && i + 1 < words.length && (words[i] ?? '').startsWith('-')) {
    if ((words[i] ?? '').includes('=') || (words[i + 1] ?? '').startsWith('-')) i++;
    else {
      starts.push(i + 2);
      i += 2;
    }
  }
  return starts;
}

/** The command `find` starts for what it found, or `fd`: `find tests -exec bun test {} \;`. */
export function startedByFind(words: readonly string[]): string[] | null {
  const starts =
    words[0] === 'find' ? /^-(exec|execdir|ok|okdir)$/ : /^(-x|-X|--exec|--exec-batch)$/;
  const at = words.findIndex((word) => starts.test(word));
  if (at < 0 || !/^(find|fd)$/.test(words[0] ?? '')) return null;
  const end = words.findIndex((word, i) => i > at && (word === ';' || word === '+'));
  return words.slice(at + 1, end < 0 ? undefined : end);
}

const MAX_DEPTH = 3;
/** Options of a wrapper script's own that are looked past. */
const MAX_OPTIONS = 8;

/**
 * The forms one simple command takes for the patterns: the command as it stands, then, while
 * its program is a script given by path (`/opt/x/with-lock scripts/pinned-bun run build`), what
 * that script runs. Each form has leading `VAR=value` words, wrappers and their options dropped and
 * the program by its name (`programOf`), with `--prefix DIR` / `-C DIR` / `--cwd DIR` taken out
 * (`npm --prefix web run dev` is `npm run dev`). A program that runs another is followed by what it
 * runs (`plain`). A program the shell takes from a variable the line does not set (`$LOCK`,
 * `$S/one-at-a-time`) cannot be known: each run of words after it is a form of its own, so the
 * command it may run decides (`$LOCK --wait 30 npm run dev` is `npm run dev`); when only its
 * folder is unknown, its name is read too (`$(pwd)/node_modules/.bin/vite build` is a build).
 * A shell's script is the command after it (`bash ./setup.sh --yes` is `setup.sh --yes`); a
 * shell given `-n` only checks the syntax and runs nothing (`sh -n install.sh` has no form).
 */
export function readCommand(
  command: readonly string[],
  out: Forms = newForms(),
  depth = 0,
  /** Each run of words from here on is read by the caller. */
  tail = false,
): Forms {
  let words = [...command];
  const reads = (one: readonly string[]) => {
    out.forms.push(shape(one));
    out.commands.push([...one]);
  };
  /** A shell was just given this file as its script, by path or not. */
  let script = false;
  for (let guard = 0; guard < 4; guard++) {
    words = dropLeading(words);
    const first = words[0];
    if (first === undefined) break;
    takeWords(out.room, words);
    const unknown = UNRESOLVED.test(first);
    if (unknown && !tail && depth < MAX_DEPTH) {
      const all = Array.from({ length: Math.min(words.length, 32) }, (_, i) => i).slice(1);
      for (const start of out.near ? [1, ...pastOptionValues(words)] : all) {
        readCommand(words.slice(start), out, depth + 1, !out.near);
      }
    }
    if (unknown && UNRESOLVED.test(base(first))) break;
    const shell = shellRun(words);
    if (shell?.syntaxOnly) break;
    reads(words);
    if (shell) {
      if (shell.script === null) break;
      words = words.slice(shell.script);
      script = true;
      continue;
    }
    const program = programOf(first);
    const known = plain(program, words.slice(1));
    if (known) {
      if (shape(known.words) !== out.forms.at(-1)) reads(known.words);
      if (known.file) out.files.push(known.file);
      if (known.script) out.scripts.push(known.script);
      else if (known.runs?.length && depth < MAX_DEPTH) {
        readCommand(known.runs, out, depth + 1, tail);
      }
      break;
    }
    const byPath = isWrapperScript(first);
    if ((script || byPath || unknown) && !IN_MODULES.test(first)) out.files.push(first);
    script = false;
    if (words.length < 2 || !byPath || unknown) break;
    if (!tail && depth < MAX_DEPTH) {
      for (const start of pastOptionValues(words)) {
        readCommand(words.slice(start), out, depth + 1);
      }
    }
    words = words.slice(1);
  }
  return out;
}
