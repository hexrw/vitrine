// What the heavy slot counts as heavy, and whether it is on: <data>/slot/config.json, a small
// file the PreToolUse hook reads on every shell command without the server or the store.
//
//   { "enabled": false,
//     "count": "auto",
//     "kinds": { "server": { "on": true, "patterns": null }, ... },
//     "limits": { "capMinutes": 180, ... } }
//
// `count` is how many sessions may hold a slot at once: "auto" (worked out from the machine,
// src/core/slot-count.ts) or a number from 1 to MAX_COUNT.
//
// A kind's `patterns` is null while the owner has not edited it: the defaults below apply, and
// a newer release's defaults reach it. Each pattern is a regular expression matched against one
// simple command of the shell line, as `normalisations` leaves it (wrappers and `VAR=value`
// dropped, the program's folder dropped, past wrapper scripts given by path). A repository can
// name test files of its own that are heavy (heavy-tests.ts). Nothing here starts a process or
// opens a database.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { folderAfter, runsHeavyTest } from './heavy-tests.ts';
import { homeDir } from './paths.ts';
import { type SimpleCommand, simpleCommands } from './shell-line.ts';
import { isWrapperScript, runtimeOf } from './wrapper-script.ts';

export const KIND_IDS = ['server', 'e2e', 'tests', 'build', 'install', 'deploy'] as const;
export type SlotKindId = (typeof KIND_IDS)[number];

/** What a kind is called in messages ("this starts a build") and on the Settings page. */
export const KIND_NAMES: Record<SlotKindId, { title: string; phrase: string }> = {
  server: { title: 'Dev servers', phrase: 'a dev server' },
  e2e: { title: 'End-to-end runs', phrase: 'an end-to-end run' },
  tests: { title: 'Test runs', phrase: 'a test run' },
  build: { title: 'Builds', phrase: 'a build' },
  install: { title: 'Installs', phrase: 'an install' },
  deploy: { title: 'Deploys', phrase: 'a deploy' },
};

const PM = '(npm|pnpm|yarn|bun)';
const END = '( |$)';
/** A script run through a shell by name: `sh install.sh`. */
const SH = '((ba|z)?sh )?';

/** Common tools' heavy commands. Anchored at the start of one simple command. */
export const DEFAULT_PATTERNS: Record<SlotKindId, readonly string[]> = {
  server: [
    `^${PM} (run )?(dev|start|serve|preview)(:\\S+)?${END}`,
    `^(next|vite|astro|nuxt|nuxi|remix|wrangler|ng|webpack-dev-server|parcel) (dev|start|serve|preview)${END}`,
    '^vite(?! (build|optimize)( |$))( |$)',
    `^(tsx|node) (watch|--watch)${END}`,
    `^nodemon${END}`,
    `^(python3? )?manage\\.py runserver${END}`,
    `^rails (s|server)${END}`,
    `^(flask|uvicorn|gunicorn|hugo server|jekyll serve)${END}`,
    `^(docker compose|docker-compose) up${END}`,
  ],
  e2e: [`^playwright test${END}`, `^cypress run${END}`, `^${PM} (run )?(test:)?e2e(:\\S+)?${END}`],
  tests: [
    `^${PM} (run )?test:integration\\S*${END}`,
    '^(vitest|jest|pytest|go test|cargo test|(npm|pnpm|yarn|bun) (run )?test)( .*)? \\S*integration\\S*( |$)',
  ],
  build: [
    `^${PM} (run )?build(:\\S+)?${END}`,
    `^(next|vite|astro|nuxt|nuxi|ng|remix) build${END}`,
    `^(cargo|go|swift) build${END}`,
    `^(cargo )?tauri build${END}`,
    `^xcodebuild${END}`,
    `^(gradle|gradlew|mvn|mvnw) (build|assemble|package|install)${END}`,
    `^docker (build|compose build|buildx build)${END}`,
    // A project's own build script (`desktop/build`, `scripts/build.sh`): a bare `build` is one.
    `^${SH}build(\\.sh)?${END}`,
  ],
  install: [
    `^${PM} (ci|install|i|add)${END}`,
    '^(yarn|pnpm i)$',
    `^(pip3?|uv pip) install${END}`,
    `^uv sync${END}`,
    `^(poetry|bundle|bundler|composer|cargo) install${END}`,
    `^brew (install|upgrade|reinstall)${END}`,
    // A project's own install script, by its common names (`./install.sh`, `script/bootstrap`);
    // a bare `install` is the system's file copier.
    `^${SH}(install|setup|bootstrap)\\.sh${END}`,
    `^(setup|bootstrap)${END}`,
    `^make install${END}`,
  ],
  // A project's own deploy, by its common names (`./deploy`, `scripts/deploy.sh`), its package
  // script, make target or playbook: it builds, installs and restarts on this machine.
  deploy: [
    `^${SH}deploy(\\.sh)?${END}`,
    `^${PM} (run )?deploy(:\\S+)?${END}`,
    `^make deploy${END}`,
    `^ansible-playbook${END}`,
  ],
};

export interface SlotKind {
  id: SlotKindId;
  on: boolean;
  /** The owner's own patterns; null: the defaults. */
  patterns: string[] | null;
}

export interface SlotLimits {
  /** The longest a hold lasts, unless kept. */
  capMinutes: number;
  /** A dev server that used no CPU for this long is stopped and the slot freed. */
  idleServerMinutes: number;
  /** A hold with nothing heavy running is freed after this long. */
  idleEmptyMinutes: number;
  /** What `vitrine slot keep` keeps without a number. */
  keepMinutes: number;
}

/** How many may hold a slot at once: worked out from the machine, or a number. */
export type CountSetting = 'auto' | number;

/** The highest count that can be set. */
export const MAX_COUNT = 8;

export interface SlotConfig {
  /** Coordinate heavy commands: the hooks act, `vitrine hooks install` adds them. */
  enabled: boolean;
  count: CountSetting;
  kinds: SlotKind[];
  limits: SlotLimits;
}

export const DEFAULT_LIMITS: SlotLimits = {
  capMinutes: 180,
  idleServerMinutes: 15,
  idleEmptyMinutes: 5,
  keepMinutes: 120,
};

const LIMIT_RANGE: Record<keyof SlotLimits, [number, number]> = {
  capMinutes: [5, 24 * 60],
  idleServerMinutes: [1, 24 * 60],
  idleEmptyMinutes: [1, 24 * 60],
  keepMinutes: [1, 7 * 24 * 60],
};

export const MAX_PATTERNS = 50;
export const MAX_PATTERN_LENGTH = 300;

export const slotDir = () => join(homeDir(), 'slot');
export const configPath = () => join(slotDir(), 'config.json');

export const defaultConfig = (): SlotConfig => ({
  enabled: false,
  count: 'auto',
  kinds: KIND_IDS.map((id) => ({ id, on: true, patterns: null })),
  limits: { ...DEFAULT_LIMITS },
});

/** Bad input: the message says what to fix. */
export class SlotConfigError extends Error {}

/** A count setting from input: "auto", or a whole number from 1 to MAX_COUNT; null when neither. */
export function parseCount(value: unknown): CountSetting | null {
  if (value === 'auto') return 'auto';
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= MAX_COUNT ? n : null;
}

/** Why a pattern cannot be used, or null. */
export function patternProblem(pattern: string): string | null {
  if (pattern.trim() === '') return 'an empty pattern';
  if (pattern.length > MAX_PATTERN_LENGTH) return `longer than ${MAX_PATTERN_LENGTH} characters`;
  try {
    new RegExp(pattern);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : 'not a regular expression';
  }
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * A configuration from parsed JSON. `strict` (a request) throws SlotConfigError on the first bad
 * field; otherwise (the file) a bad field falls back to its default, so a hand edit gone wrong
 * never turns the hook into a blocker.
 */
export function parseConfig(value: unknown, strict = false): SlotConfig {
  const config = defaultConfig();
  const bad = (message: string) => {
    if (strict) throw new SlotConfigError(message);
  };
  if (!isObject(value)) {
    bad('expected a JSON object');
    return config;
  }
  if (value.enabled !== undefined) {
    if (typeof value.enabled === 'boolean') config.enabled = value.enabled;
    else bad('enabled: true or false');
  }
  if (value.count !== undefined) {
    const count = parseCount(value.count);
    if (count !== null) config.count = count;
    else bad(`count: auto, or a whole number from 1 to ${MAX_COUNT}`);
  }
  if (value.kinds !== undefined) {
    if (!isObject(value.kinds)) bad('kinds: an object by kind');
    else {
      for (const [id, raw] of Object.entries(value.kinds)) {
        const kind = config.kinds.find((k) => k.id === id);
        if (!kind) {
          bad(`kinds: unknown kind ${id} (one of ${KIND_IDS.join(', ')})`);
          continue;
        }
        if (!isObject(raw)) {
          bad(`kinds.${id}: an object`);
          continue;
        }
        if (raw.on !== undefined) {
          if (typeof raw.on === 'boolean') kind.on = raw.on;
          else bad(`kinds.${id}.on: true or false`);
        }
        if (raw.patterns === null) kind.patterns = null;
        else if (raw.patterns !== undefined) {
          if (!Array.isArray(raw.patterns) || raw.patterns.length > MAX_PATTERNS) {
            bad(`kinds.${id}.patterns: a list of at most ${MAX_PATTERNS} patterns, or null`);
            continue;
          }
          const kept: string[] = [];
          for (const p of raw.patterns) {
            const problem = typeof p === 'string' ? patternProblem(p) : 'not text';
            if (problem) bad(`kinds.${id}.patterns: ${JSON.stringify(p)}: ${problem}`);
            else kept.push(p as string);
          }
          kind.patterns = kept;
        }
      }
    }
  }
  if (value.limits !== undefined) {
    if (!isObject(value.limits)) bad('limits: an object');
    else {
      for (const [key, raw] of Object.entries(value.limits)) {
        const name = (Object.keys(LIMIT_RANGE) as (keyof SlotLimits)[]).find((k) => k === key);
        if (!name) {
          bad(`limits: unknown limit ${key}`);
          continue;
        }
        const [min, max] = LIMIT_RANGE[name];
        if (typeof raw === 'number' && Number.isInteger(raw) && raw >= min && raw <= max) {
          config.limits[name] = raw;
        } else bad(`limits.${key}: whole minutes from ${min} to ${max}`);
      }
    }
  }
  return config;
}

/** The configuration as stored: defaults left out of `patterns` (null). */
export function storedForm(config: SlotConfig): Json {
  return {
    enabled: config.enabled,
    count: config.count,
    kinds: Object.fromEntries(config.kinds.map((k) => [k.id, { on: k.on, patterns: k.patterns }])),
    limits: config.limits,
  };
}

/** The file's configuration; the defaults (off) when it is missing or unreadable. */
export function readConfig(path = configPath()): SlotConfig {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return defaultConfig();
  }
  try {
    return parseConfig(JSON.parse(text));
  } catch {
    return defaultConfig();
  }
}

/** Writes the configuration through a temp file and a rename, so a reader never sees half. */
export function writeConfig(config: SlotConfig, path = configPath()): void {
  mkdirSync(join(path, '..'), { recursive: true, mode: 0o700 });
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(storedForm(config), null, 2)}\n`, { mode: 0o600 });
  renameSync(temp, path);
}

/** Applies a patch from a request (the same shape as the file, every field optional). */
export function patchConfig(current: SlotConfig, patch: unknown): SlotConfig {
  if (!isObject(patch)) throw new SlotConfigError('expected a JSON object');
  const merged: Json = storedForm(current);
  if (patch.enabled !== undefined) merged.enabled = patch.enabled;
  if (patch.count !== undefined) merged.count = patch.count;
  if (patch.kinds !== undefined) {
    if (!isObject(patch.kinds)) throw new SlotConfigError('kinds: an object by kind');
    const kinds = { ...(merged.kinds as Json) };
    for (const [id, raw] of Object.entries(patch.kinds)) {
      kinds[id] = { ...(isObject(kinds[id]) ? kinds[id] : {}), ...(isObject(raw) ? raw : {}) };
      if (!isObject(raw)) throw new SlotConfigError(`kinds.${id}: an object`);
    }
    merged.kinds = kinds;
  }
  if (patch.limits !== undefined) {
    if (!isObject(patch.limits)) throw new SlotConfigError('limits: an object');
    merged.limits = { ...(merged.limits as Json), ...patch.limits };
  }
  for (const key of Object.keys(patch)) {
    if (!['enabled', 'count', 'kinds', 'limits'].includes(key)) {
      throw new SlotConfigError(`unknown field ${key}`);
    }
  }
  return parseConfig(merged, true);
}

/** A kind's patterns in force. */
export const patternsOf = (kind: SlotKind): readonly string[] =>
  kind.patterns ?? DEFAULT_PATTERNS[kind.id];

// ------------------------------------------------------------------- matching

/** Words that run the command after them: `nohup npm run dev` is `npm run dev`. */
const WRAPPERS = new Set([
  'nohup',
  'time',
  'exec',
  'env',
  'command',
  'sudo',
  'npx',
  'bunx',
  'pnpx',
  'caffeinate',
  'nice',
  'timeout',
  'gtimeout',
  'xargs',
  '--',
]);

/** The override for one call: `VITRINE_SLOT=light <command>` or `VITRINE_SLOT=heavy <command>`. */
export const OVERRIDE = 'VITRINE_SLOT';

/** Reserved words the shell reads before a command: `if ./x; then ./y; fi`, `{ ./x; }`, `! ./x`. */
const RESERVED = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{']);

const TIMEOUT_VALUED = ['-s', '--signal', '-k', '--kill-after'];

/** Wrappers' options whose value is the next word: `env -u NAME`, `timeout -s KILL 600`. */
const VALUED = new Map<string, readonly string[]>([
  ['env', ['-u', '--unset', '-C', '--chdir', '-P']],
  ['timeout', TIMEOUT_VALUED],
  ['gtimeout', TIMEOUT_VALUED],
  ['nice', ['-n', '--adjustment']],
  ['time', ['-o', '--output', '-f', '--format']],
  ['exec', ['-a']],
  ['caffeinate', ['-t', '-w']],
  ['xargs', ['-I', '-J', '-L', '-n', '-P', '-R', '-S', '-s', '-E', '-d', '-a']],
  ['npx', ['-p', '--package', '-w', '--workspace']],
  ['bunx', ['-p', '--package']],
  ['pnpx', ['-p', '--package']],
  [
    'sudo',
    ['-u', '--user', '-g', '--group', '-C', '-D', '--chdir', '-p', '--prompt', '-r', '-t', '-U'],
  ],
]);

/**
 * Leading `VAR=value` words, reserved words, wrappers (by name or by path: `/usr/bin/env`), their
 * options and those options' values, `timeout 600`'s duration.
 */
function dropLeading(words: readonly string[]): string[] {
  let wrapper = '';
  let i = 0;
  while (i < words.length) {
    const first = words[i] ?? '';
    const name = first.replace(/^.*\//, '');
    if (/^\w+=/.test(first) || RESERVED.has(first)) i++;
    else if (WRAPPERS.has(name)) {
      wrapper = name;
      i++;
    } else if (first.startsWith('-')) i += VALUED.get(wrapper)?.includes(first) ? 2 : 1;
    else if (/^\d+(\.\d+)?[smhd]?$/.test(first) && i + 1 < words.length)
      i++; // timeout 600 ...
    else break;
  }
  return words.slice(i);
}

/**
 * Where the command after a wrapper script may start when one of the script's own options takes
 * the next word as its value (`with-lock --name web bun run build`: at `bun`). Only a word right
 * after an option is ever passed over.
 */
function pastOptionValues(words: readonly string[]): number[] {
  const starts: number[] = [];
  let i = 1;
  while (i + 1 < words.length && (words[i] ?? '').startsWith('-')) {
    if ((words[i] ?? '').includes('=') || (words[i + 1] ?? '').startsWith('-')) i++;
    else {
      starts.push(i + 2);
      i += 2;
    }
  }
  return starts;
}

/** The program's folder dropped, a runtime under another name named so, `--prefix DIR` out. */
function shape(words: readonly string[]): string {
  const program = (words[0] ?? '').replace(/^.*\//, '');
  const out: string[] = [runtimeOf(program) ?? program];
  let skip = false;
  for (const word of words.slice(1)) {
    if (skip) skip = false;
    else if (
      ['--prefix', '-C', '--cwd', '--dir', '--filter', '-F', '-w', '--workspace'].includes(word)
    ) {
      skip = true;
    } else if (!/^--(prefix|cwd|dir|filter|workspace)=/.test(word)) out.push(word);
  }
  return out.join(' ');
}

/** A word the shell expands from a variable the line does not set: its program is unknown. */
const UNRESOLVED = /\$(\w|\{)/;

const SHELL = /^(?:ba|da|k|z)?sh$/;

interface ShellRun {
  /** `-n`: the shell reads the commands for their syntax and runs none. */
  syntaxOnly: boolean;
  /** Where `-c`'s command text is in the words, or null. */
  text: number | null;
  /** Where the script file it runs is (`bash ./setup.sh --yes`), or null. */
  script: number | null;
  /** It runs what comes on its input: no script and no `-c`, or `-s`. */
  input: boolean;
}

/** How a shell (`sh`, `bash`, `zsh`, `dash`, `ksh`) as `words[0]` runs; null for another program. */
function shellRun(words: readonly string[]): ShellRun | null {
  if (!SHELL.test((words[0] ?? '').replace(/^.*\//, ''))) return null;
  let text = false;
  let syntaxOnly = false;
  let input = false;
  let i = 1;
  for (; i < words.length; i++) {
    const word = words[i] ?? '';
    if (word === '--' || word === '-') {
      i++;
      break;
    }
    if (word.startsWith('--')) {
      if (word === '--rcfile' || word === '--init-file') i++; // its file follows
      continue;
    }
    if (!/^[-+]\w/.test(word)) break; // the first operand
    if (word.startsWith('-')) {
      text ||= word.includes('c');
      syntaxOnly ||= word.includes('n');
      input ||= word.includes('s');
    }
    if (/[oO]/.test(word)) i++; // `-o pipefail`: the option's name follows
  }
  const operand = i < words.length ? i : null;
  return {
    syntaxOnly,
    text: text ? operand : null,
    script: text || input ? null : operand,
    input: !text && (input || operand === null),
  };
}

/**
 * The forms one simple command takes for the patterns: the command as it stands, then, while
 * its program is a script given by path (`/opt/x/with-lock scripts/pinned-bun run build`), what
 * that script runs. Each form has leading `VAR=value` words, wrappers and their options dropped,
 * the program's folder dropped, a program named for a runtime read as it (`pinned-bun` is `bun`)
 * and `--prefix DIR` / `-C DIR` / `--cwd DIR` taken out (`npm --prefix web run dev` is
 * `npm run dev`). A program the shell takes from a variable the line does not set (`$LOCK`,
 * `$S/one-at-a-time`) cannot be known: each run of words after it is a form of its own, so the
 * command it may run decides (`$LOCK --wait 30 npm run dev` is `npm run dev`); when only its
 * folder is unknown, its name is read too (`$(pwd)/node_modules/.bin/vite build` is a build).
 * A shell's script is the command after it (`bash ./setup.sh --yes` is `setup.sh --yes`); a
 * shell given `-n` only checks the syntax and runs nothing (`sh -n install.sh` has no form).
 */
export function normalisations(segment: string, depth = 0): string[] {
  const forms: string[] = [];
  let words = segment.trim().split(/\s+/).filter(Boolean);
  for (let guard = 0; guard < 4; guard++) {
    words = dropLeading(words);
    const program = words[0];
    if (program === undefined) break;
    if (UNRESOLVED.test(program)) {
      if (!UNRESOLVED.test(program.replace(/^.*\//, ''))) forms.push(shape(words));
      if (depth < 3) {
        for (let i = 1; i < Math.min(words.length, 32); i++) {
          forms.push(...normalisations(words.slice(i).join(' '), depth + 1));
        }
      }
      break;
    }
    const shell = shellRun(words);
    if (shell?.syntaxOnly) break;
    forms.push(shape(words));
    const script = shell?.script ?? null;
    if (script !== null) {
      words = words.slice(script);
      continue;
    }
    if (words.length < 2 || !isWrapperScript(program)) break;
    if (depth < 3) {
      for (const start of pastOptionValues(words)) {
        forms.push(...normalisations(words.slice(start).join(' '), depth + 1));
      }
    }
    words = words.slice(1);
  }
  return forms;
}

/** Words that set variables for what follows them: `export S=/opt/x`, a bare `S=/opt/x`. */
const DECLARE = new Set(['export', 'local', 'declare', 'typeset', 'readonly']);

/**
 * A simple command that only sets variables (`S=/opt/x`, `export S=/opt/x`) records them and
 * gives null; any other has the variables recorded so far put in where it uses them (`$S`,
 * `${S}`), as the shell would expand them.
 */
function expandVariables(segment: string, vars: Map<string, string>): string | null {
  const words = segment.trim().split(/\s+/).filter(Boolean);
  const put = (word: string) =>
    word.replace(/\$(?:\{(\w+)\}|(\w+))/g, (whole, braced?: string, bare?: string) => {
      const value = vars.get(braced ?? bare ?? '');
      return value ?? whole;
    });
  const sets = words.filter((w, i) => !(i === 0 && DECLARE.has(w)) && !w.startsWith('-'));
  if (words.length > 0 && sets.length > 0 && sets.every((w) => /^\w+=/.test(w))) {
    for (const word of sets) {
      const at = word.indexOf('=');
      vars.set(word.slice(0, at), put(word.slice(at + 1)));
    }
    return null;
  }
  return words.map(put).join(' ');
}

/** The options that have a program run in another folder. */
const IN_FOLDER = /^(?:--prefix|-C|--cwd|--dir)(?:=(.*))?$/;

/** The folder a simple command runs in, when an option of its own names one (`--cwd web`). */
function folderOf(segment: string, dir: string): string | null {
  const words = segment.split(' ');
  const at = words.findIndex((word) => IN_FOLDER.test(word));
  if (at < 0) return dir;
  return folderAfter(dir, IN_FOLDER.exec(words[at] ?? '')?.[1] ?? words[at + 1] ?? '.');
}

/** One simple command as the patterns see it first (see `normalisations`). */
export const normalise = (segment: string): string => normalisations(segment)[0] ?? '';

export interface Compiled {
  id: SlotKindId;
  rules: RegExp[];
}

/** The kinds that are on, their patterns compiled; a pattern that does not compile is skipped. */
export function compile(config: SlotConfig): Compiled[] {
  return config.kinds
    .filter((k) => k.on)
    .map((k) => ({
      id: k.id,
      rules: patternsOf(k).flatMap((p) => {
        try {
          return [new RegExp(p)];
        } catch {
          return [];
        }
      }),
    }));
}

export interface Heavy {
  /** The kind it matched; null when the call marked itself heavy. */
  kind: SlotKindId | null;
  /** "a build", "a command marked heavy". */
  phrase: string;
}

const HELP = /(^| )(--help|-h|--version|-V)( |$)/;

/** A word as the patterns see it: quoted text with a space in it (`echo "npm run dev"`) is Q. */
const asWord = (word: string) => (/\s/.test(word) || word === '' ? 'Q' : word);

/**
 * The command lines a simple command has a shell run, each read as a line of its own:
 * - a shell's `-c` text, wherever the shell stands in the words (`find . -exec sh -c '...' \;`,
 *   `xargs sh -c '...'`), but not past an `ssh`: that runs on another machine;
 * - `eval`'s words, when eval is the command;
 * - the here-document or here-string a shell reads as its script (`sh <<EOF`, `bash -s <<'EOF'`),
 *   whatever its delimiter's quoting: the quoting only says whether this shell expands it first.
 * A shell given `-n` runs none of it. A here-document fed to any other program (`cat`,
 * `python3 -`) is that program's data: nothing in it is a command here.
 */
function nestedLines({ words, input }: SimpleCommand): string[] {
  const lines: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const name = (words[i] ?? '').replace(/^.*\//, '');
    if (name === 'ssh') break;
    if (!SHELL.test(name)) continue;
    const shell = shellRun(words.slice(i));
    if (shell && !shell.syntaxOnly && shell.text !== null) lines.push(words[i + shell.text] ?? '');
  }
  const command = dropLeading(words);
  if (command[0] === 'eval') lines.push(command.slice(1).join(' '));
  const shell = shellRun(command);
  if (shell?.input && !shell.syntaxOnly) lines.push(...input);
  return lines;
}

/**
 * Whether a shell command line starts heavy work, and what kind. Reads the line as the shell
 * does (`shell-line.ts`): only a word in a command's place is a program, so a script named as
 * another program's argument (`grep -n x install.sh`, `sed -n 1,40p setup.sh`) never counts, and
 * single quotes and quoted here-documents are data. Looks into what a shell is given to run
 * (`nestedLines`), puts in the variables the line sets itself, and checks each simple command.
 * `VITRINE_SLOT=light` anywhere makes the line light, `VITRINE_SLOT=heavy` heavy. `cwd` is the
 * folder the line starts in: a test file that repository lists as heavy is a test run.
 */
export function classify(
  command: string,
  kinds: readonly Compiled[],
  cwd: string | null = null,
): Heavy | null {
  if (new RegExp(`(^|\\s)${OVERRIDE}=(light|off|0)(\\s|$)`).test(command)) return null;
  if (new RegExp(`(^|\\s)${OVERRIDE}=(heavy|on|1)(\\s|$)`).test(command)) {
    return { kind: null, phrase: 'a command marked heavy' };
  }
  return classifyLine(command, kinds, new Map(), cwd, 0);
}

function classifyLine(
  line: string,
  kinds: readonly Compiled[],
  vars: Map<string, string>,
  cwd: string | null,
  depth: number,
): Heavy | null {
  let dir = cwd;
  for (const command of simpleCommands(line)) {
    if (depth < 4) {
      for (const inner of nestedLines(command)) {
        const heavy = classifyLine(inner, kinds, vars, dir, depth + 1);
        if (heavy) return heavy;
      }
    }
    const segment = expandVariables(command.words.map(asWord).join(' '), vars);
    if (segment === null) continue;
    if (/^cd( |$)/.test(segment)) {
      const target = segment.split(' ').filter((word) => word !== '--')[1];
      dir = folderAfter(dir, target === 'Q' ? command.words.at(-1) : target);
    }
    const folder = dir && folderOf(segment, dir);
    for (const seg of normalisations(segment)) {
      if (HELP.test(seg)) break;
      if (folder && kinds.some((kind) => kind.id === 'tests') && runsHeavyTest(seg, folder)) {
        return { kind: 'tests', phrase: KIND_NAMES.tests.phrase };
      }
      for (const kind of kinds) {
        if (kind.rules.some((rule) => rule.test(seg))) {
          return { kind: kind.id, phrase: KIND_NAMES[kind.id].phrase };
        }
      }
    }
  }
  return null;
}
