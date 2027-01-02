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
import { homedir } from 'node:os';
import { join } from 'node:path';
import { newForms, readCommand, startedByFind } from '../shared/command-forms.ts';
import {
  dropLeading,
  newRoom,
  placedCommands,
  type Room,
  SHELL,
  shellRun,
  TooLong,
  take,
  textsOf,
} from '../shared/shell-line.ts';
import { isChoice, setsVariables, type Vars, variants } from '../shared/shell-variables.ts';
import { fileAfter, folderAfter, isListed, onlyLists, runsHeavyTest } from './heavy-tests.ts';
import { homeDir } from './paths.ts';
import { MAX_FILES, packageScript, shellScript } from './repo-scripts.ts';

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
const RUNTIME = '(bun|node|deno|tsx|ts-node|python3?|ruby)';

/** Common tools' heavy commands. Anchored at the start of one simple command. */
export const DEFAULT_PATTERNS: Record<SlotKindId, readonly string[]> = {
  server: [
    `^${PM} (run )?(dev|start|serve|preview)(:\\S+)?${END}`,
    `^(next|vite|astro|nuxt|nuxi|remix|wrangler|ng|webpack-dev-server|webpack|parcel|storybook) (dev|start|serve|preview)${END}`,
    '^vite(?! (build|optimize)( |$))( |$)',
    `^(tsx|node|bun) (watch|--watch|--hot)${END}`,
    // A server by its file's name (`node server.js`, `bun tests/e2e/server.ts`), a program's `serve`.
    `^${RUNTIME} (run )?(\\S*/)?((dev|app|web|api|test|mock)[-_.]?)?(server|serve)\\.\\w+${END}`,
    `^${RUNTIME} (run )?\\S+\\.\\w+ serve${END}`,
    `^(vitrine|mkdocs|hugo|php artisan) serve${END}`,
    `^nodemon${END}`,
    `^(python3? )?manage\\.py runserver${END}`,
    `^rails (s|server)${END}`,
    `^(flask|uvicorn|gunicorn|hugo server|jekyll serve)${END}`,
    `^(foreman|overmind|hivemind) start${END}`,
    `^(cargo )?tauri dev${END}`,
    `^(turbo|nx)( \\S+)* (\\S+:)?(dev|serve)${END}`,
    `^(docker compose|docker-compose) up${END}`,
  ],
  e2e: [
    `^playwright test(?!.* --list( |$))${END}`,
    `^cypress run${END}`,
    `^${PM} (run )?(test:)?e2e(:\\S+)?${END}`,
  ],
  tests: [
    `^${PM} (run )?test:integration\\S*${END}`,
    '^(vitest|jest|pytest|go test|cargo test|(npm|pnpm|yarn|bun) (run )?test)( .*)? \\S*integration\\S*( |$)',
    // These compile the project first.
    `^(cargo (test|bench|nextest run)|swift test)${END}`,
    `^(gradle|gradlew|mvn|mvnw)( \\S+)* (test|check|verify)${END}`,
  ],
  build: [
    `^${PM} (run )?build(:\\S+)?${END}`,
    `^(next|vite|astro|nuxt|nuxi|ng|remix|storybook) build${END}`,
    `^(cargo|go|swift) build${END}`,
    `^(cargo (check|clippy|run|rustc|doc)|swift run)${END}`,
    `^(cargo )?tauri build${END}`,
    // Not what only asks it: `xcodebuild -version`, `-list`.
    `^xcodebuild(?!.* -(version|list|showsdks|showBuildSettings|showdestinations|usage|license)( |$))${END}`,
    `^(gradle|gradlew|mvn|mvnw)( \\S+)* (build|assemble\\w*|bundle\\w*|package|install\\w*)${END}`,
    `^docker (build|compose build|(buildx|builder|image) (build|bake))${END}`,
    `^docker-compose build${END}`,
    `^(webpack|rollup (-c|--config))${END}`,
    `^(turbo|nx|lerna)( \\S+)* (\\S+:)?build(:\\S+)?${END}`,
    '^make$',
    `^make( [^-\\s]\\S*)* (all|build)${END}`,
    `^(just|task) build${END}`,
    `^(cmake --build|ninja)${END}`,
    // A project's own build script (`desktop/build`, `scripts/build.sh`): a bare `build` is one.
    `^${SH}build(\\.sh)?${END}`,
  ],
  install: [
    `^${PM} (ci|install|i|add|a|update|up|upgrade|remove|rm|uninstall|create|dedupe|rebuild)${END}`,
    '^(yarn|pnpm i)$',
    `^(pip3?|uv pip|uv tool|pipx) install${END}`,
    `^uv (sync|add|remove)${END}`,
    `^(poetry|pdm|pipenv|bundle|bundler|composer|pod|gem) (install|update|add|require)${END}`,
    `^(cargo|go) install${END}`,
    `^brew (install|upgrade|reinstall)${END}`,
    `^create-[\\w-]+${END}`,
    // A project's own install script, by its common names (`./install.sh`, `script/bootstrap`);
    // a bare `install` is the system's file copier.
    `^${SH}(install|setup|bootstrap)\\.sh${END}`,
    `^(setup|bootstrap)${END}`,
    `^make( [^-\\s]\\S*)* install${END}`,
  ],
  // A project's own deploy, by its common names (`./deploy`, `scripts/deploy.sh`), its package
  // script, make target or playbook: it builds, installs and restarts on this machine.
  deploy: [
    `^${SH}deploy(\\.sh)?${END}`,
    `^${PM} (run )?deploy(:\\S+)?${END}`,
    `^make( [^-\\s]\\S*)* deploy${END}`,
    `^ansible-playbook(?!.* --(syntax-check|list-(hosts|tasks|tags))( |$))${END}`,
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

/** The override for one call: `VITRINE_SLOT=light <command>` or `VITRINE_SLOT=heavy <command>`. */
export const OVERRIDE = 'VITRINE_SLOT';

/** The options that have a program run in another folder. */
const IN_FOLDER = /^(?:--prefix|-C|--cwd|--dir)(?:=(.*))?$/;

/** The folder a simple command runs in, when an option of its own names one (`--cwd web`). */
function folderOf(words: readonly string[], dir: string): string | null {
  const at = words.findIndex((word) => IN_FOLDER.test(word));
  if (at < 0) return dir;
  return folderAfter(dir, IN_FOLDER.exec(words[at] ?? '')?.[1] || (words[at + 1] ?? '.')) ?? dir;
}

/** One simple command as the patterns see it first (see `readCommand`). */
export const normalise = (segment: string): string =>
  readCommand(segment.trim().split(/\s+/).filter(Boolean)).forms[0] ?? '';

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

/** Asks a program about itself. `-h` before an address is a host (`flask run -h 0.0.0.0`). */
const HELP = /(^| )(--help|--version|-version|-V|-h(?! (?:\d|localhost|::)))( |$)|^\S+ -v$/;

/** Shells looked at among the words of one command. */
const MAX_SHELLS = 32;

/**
 * The command lines a simple command has a shell run, each read as a line of its own:
 * - a shell's `-c` text, wherever the shell stands in the words (`find . -exec sh -c '...' \;`,
 *   `xargs sh -c '...'`), but not past an `ssh`: that runs on another machine;
 * - `eval`'s words, when eval is the command;
 * - a line given as one word to a program that has a shell run it (`textsOf`);
 * - the here-document or here-string a shell reads as its script (`sh <<EOF`, `bash -s <<'EOF'`),
 *   whatever its delimiter's quoting: the quoting only says whether this shell expands it first.
 * A shell given `-n` runs none of it. A here-document fed to any other program (`cat`,
 * `python3 -`) is that program's data: nothing in it is a command here.
 */
function nestedLines(words: readonly string[], input: readonly string[]): string[] {
  const lines: string[] = [];
  let shells = 0;
  for (let i = 0; i < words.length && shells < MAX_SHELLS; i++) {
    const name = (words[i] ?? '').replace(/^.*\//, '');
    if (name === 'ssh') break;
    if (!SHELL.test(name)) continue;
    shells++;
    const shell = shellRun(words.slice(i));
    if (shell && !shell.syntaxOnly && shell.text !== null) lines.push(words[i + shell.text] ?? '');
  }
  const command = dropLeading(words);
  if (command[0] === 'eval') lines.push(command.slice(1).join(' '));
  const shell = shellRun(command);
  if (shell?.input && !shell.syntaxOnly) lines.push(...input);
  lines.push(...textsOf(words));
  return lines;
}

/**
 * Whether a shell command line starts heavy work, and what kind. Reads the line as the shell
 * does (`src/shared/shell-line.ts`): only a word in a command's place is a program, so a script named as
 * another program's argument (`grep -n x install.sh`, `sed -n 1,40p setup.sh`) never counts, and
 * single quotes and quoted here-documents are data. Looks into what a shell is given to run
 * (`nestedLines`), puts in the variables the line sets itself, and checks each simple command.
 * `VITRINE_SLOT=light` anywhere makes the line light, `VITRINE_SLOT=heavy` heavy. `cwd` is the
 * folder the line starts in: a test file that repository lists as heavy is a test run. A line that
 * takes too long to read is as light as what was read of it.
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
  return classifyLine(command, kinds, cwd);
}

function classifyLine(line: string, kinds: readonly Compiled[], cwd: string | null): Heavy | null {
  const tests = kinds.some((kind) => kind.id === 'tests');
  for (const { form, file, folder } of readable(formsOf(line, newReading(cwd, MAX_FILES)))) {
    if (form !== null && onlyLists(form)) continue;
    if (tests && folder && form !== null && runsHeavyTest(form, folder)) {
      return { kind: 'tests', phrase: KIND_NAMES.tests.phrase };
    }
    if (tests && file !== null && isListed(file)) {
      return { kind: 'tests', phrase: 'a heavy script of this repository' };
    }
    if (form === null) continue;
    for (const kind of kinds) {
      if (kind.rules.some((rule) => rule.test(form))) {
        return { kind: kind.id, phrase: KIND_NAMES[kind.id].phrase };
      }
    }
  }
  return null;
}

/** A simple command as the patterns see it, or a file it runs, and the folder it runs in, where known. */
interface Form {
  form: string | null;
  /** Its words as the program gets them. */
  words: readonly string[];
  file: string | null;
  folder: string | null;
}

/** What can be read of a line before it is too long. */
function* readable(forms: Iterable<Form>): Generator<Form> {
  try {
    yield* forms;
  } catch (error) {
    if (!(error instanceof TooLong)) throw error;
  }
}

/** How a line is read: what is known where it starts. */
interface Reading {
  /** The variables the line sets, each with every value it takes: in a loop, several. */
  vars: Vars;
  /** What may still be read of it. */
  room: Room;
  /** Called when a part is nested too deep to be read. */
  tooDeep?: (() => void) | undefined;
  cwd: string | null;
  /** Lines in lines and scripts in scripts, so far. */
  depth: number;
  /** How many files may still be read for it, and the scripts read already. */
  files: { left: number; seen: Set<string> };
  /** The line is a script's text: what its arguments choose (`case $1 in`) is not known. */
  script: boolean;
}

function newReading(cwd: string | null, files: number): Reading {
  const vars: Vars = new Map([['HOME', [homedir()]]]);
  if (cwd) vars.set('PWD', [cwd]);
  const left = { left: files, seen: new Set<string>() };
  return { vars, room: newRoom(), cwd, depth: 0, files: left, script: false };
}

function* formsOf(line: string, reading: Reading): Generator<Form> {
  const { vars, room, depth, files, tooDeep } = reading;
  take(room, line.length + 256);
  const inside = (more: Partial<Reading>): Reading => ({ ...reading, depth: depth + 1, ...more });
  /** The folder each subshell is in: a `cd` in one ends with it. */
  const folders = new Map<number, string | null>([[0, reading.cwd]]);
  let cases = 0;
  for (const command of placedCommands(line, tooDeep)) {
    const scopes = [0, ...command.scope];
    const dir = folders.get(scopes.findLast((scope) => folders.has(scope)) ?? 0) ?? null;
    const start = dropLeading(command.words);
    if (reading.script && isChoice(start, vars, room)) cases++;
    else if (cases > 0 && start[0] === 'case') cases++;
    if (cases > 0) {
      if (start[0] === 'esac') cases--;
      continue;
    }
    if (setsVariables(command.words, vars, room)) continue;
    for (const { whole, split } of variants(command.words, vars, room)) {
      for (const inner of nestedLines(whole, command.input)) {
        if (depth < MAX_DEPTH) yield* formsOf(inner, inside({ cwd: dir }));
        else tooDeep?.();
      }
      const own = dropLeading(split);
      if (own[0] === 'cd' || own[0] === 'pushd') {
        const target = own.slice(1).find((word) => word === '-' || !word.startsWith('-'));
        folders.set(scopes.at(-1) ?? 0, folderAfter(dir, target) ?? dir);
      }
      const folder = dir && folderOf(split, dir);
      const found = startedByFind(own);
      const read = readCommand(split, newForms(room));
      if (found) readCommand(found, read);
      let asks = false;
      for (const [i, form] of read.forms.entries()) {
        asks = HELP.test(form);
        if (asks) break;
        yield { form, words: read.commands[i] ?? [], file: null, folder };
      }
      if (asks) continue;
      for (const { name, args } of read.scripts) {
        const script = folder && depth < MAX_DEPTH && files.left-- > 0;
        const text = script ? packageScript(folder, name, args) : null;
        if (text) {
          const key = `${text.dir}#${name}`;
          if (files.seen.has(key)) continue;
          files.seen.add(key);
          for (const inner of text.lines) yield* formsOf(inner, inside({ cwd: text.dir }));
          files.seen.delete(key);
        } else {
          const named = readCommand([name, ...args], newForms(room));
          for (const [i, form] of named.forms.entries()) {
            yield { form, words: named.commands[i] ?? [], file: null, folder };
          }
        }
      }
      if (!folder) continue;
      for (const named of read.files) {
        const file = files.left > 0 ? fileAfter(folder, named) : null;
        if (file === null) continue;
        yield { form: null, words: [], file, folder };
        if (depth >= MAX_DEPTH || files.seen.has(file)) continue;
        files.left--;
        files.seen.add(file);
        const text = shellScript(file);
        if (text !== null) {
          yield* formsOf(text, inside({ vars: new Map(vars), cwd: folder, script: true }));
        }
      }
    }
  }
}

/** Lines in lines and scripts in scripts are read this deep. */
const MAX_DEPTH = 4;

/** One reading of a simple command: as the patterns see it, its words, and its folder where known. */
export type CommandForm = Omit<Form, 'form' | 'file'> & { form: string };

/**
 * Each simple command a shell command line runs, started in `cwd`; no file is read for it. Throws
 * TooLong, and calls `tooDeep`, where the line cannot be read to its end.
 */
export function* readForms(
  line: string,
  cwd: string | null,
  tooDeep?: () => void,
): Generator<CommandForm> {
  for (const { form, words, folder } of formsOf(line, { ...newReading(cwd, 0), tooDeep })) {
    if (form !== null) yield { form, words, folder };
  }
}

/** The same as the patterns see them alone (`classify`), as far as the line can be read. */
export const commandForms = (line: string): string[] =>
  [...readable(formsOf(line, newReading(null, 0)))].flatMap(({ form }) => form ?? []);
