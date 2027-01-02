// The never-run list (docs/chat.md, "The never-run list"): commands no session on this computer
// runs, in any permission mode, Bypass included. The hook before every shell command refuses what
// `neverRunFound` finds on it (src/cli/slot-hook.ts); the Settings page tries a command with the same
// function. Bound by nothing else: a seat belt against a slip, not a wall. A script's file, a
// program that deletes by itself and a command on another computer all get past it.
//
// A line of the list is a command as one would type it, and is matched against each simple command
// the shell would run (shell-line.ts), never against the text of the line:
//
//   the program     whatever folder it is started from; `sh` stands for any shell; after `sudo`,
//                   `env`, `nohup` and the like, behind a script given by its path, through a package
//                   manager, in `$(...)`, in `sh -c '...'`
//   the other words each somewhere in the command, in any order; `*` is any text; capitals are the
//                   same as small letters
//   -r              that option, alone or with others (`-rf`), or by its long name (`--recursive`)
//   git push --force, or -f: in each of its spellings, `+main` among them; `--force-with-lease` is
//                   another option, which `git push --force*` has too
//   /x and ~/x      a folder, however it is written (`~`, `$HOME`, `..`, `/Users/me/`), or all that
//                   is in it (`~/*`); here `*` is one folder's name, and `/Users/*` is `/Users` too
//   sudo x          only with another user's rights
//   a | b           a command whose output b runs or reads
import { newForms, programOf, readCommand, startedByFind } from './command-forms.ts';
import { NEVER_RUN_CHARS } from './never-run-list.ts';
import {
  dropLeading,
  newRoom,
  type PlacedCommand,
  type Room,
  readLine,
  SHELL,
  SUBSTITUTED,
  shellRun,
  TooLong,
  take,
  textsOf,
  unmark,
} from './shell-line.ts';
import { setsVariables, type Vars, variants } from './shell-variables.ts';

/** Where a command would run. */
export interface NeverRunPlace {
  /** The home folder, for `~` and `$HOME`. */
  home: string;
  /** The folder it starts in; null when not known. */
  cwd: string | null;
}

/**
 * One reading of a simple command as it would run: its wrappers off, the variables the line sets put
 * in. A command has several: `pnpm exec prisma migrate reset` is `prisma migrate reset` too.
 */
interface Ran {
  /** The program without its folder, then its words, what was quoted still marked. */
  words: string[];
  /** The folder it runs in; null when not known. */
  cwd: string | null;
  /** With another user's rights: `sudo`, `doas`, `su`. */
  root: boolean;
  /** The commands whose output it runs (a shell) or reads (any other program). */
  sources: readonly Ran[];
  /** The folders and files its words name, in parts, once they are asked for. */
  paths?: string[][];
  /** Its options, once they are asked for. */
  options?: readonly string[];
}

interface Reading {
  home: string;
  vars: Vars;
  /** What may still be read of the line. */
  room: Room;
  /** What it runs, in the order the shell meets it: a command stands after its sources. */
  ran: Ran[];
  /** A function that starts itself twice. */
  bomb: boolean;
  /** A part of it is nested too deep to be read. */
  unread: boolean;
}

const base = (word: string): string => unmark(word).replace(/^.*\//, '');

// ------------------------------------------------------------- what a line runs

/** `sh -c` in lines in lines is read this deep. */
const MAX_LINES = 4;
/** Programs that start the command in their words: a shell's name among the words of any other is data. */
const STARTERS = new Set(['find', 'xargs', 'parallel', 'watch', 'flock', 'setsid', 'stdbuf']);
/** Shells looked at among those words. */
const MAX_SHELLS = 32;

/** `name() { name | name & }`: the shells are full of them before anyone can stop it. */
function isBomb(line: string, commands: readonly PlacedCommand[]): boolean {
  const names = commands.flatMap((first, i) => {
    const [name] = first.words;
    const body = commands[i + 1];
    const again = commands[i + 2];
    const forks =
      first.words.length === 1 &&
      body?.words[0] === '{' &&
      body.words[1] === name &&
      again?.words[0] === name &&
      again?.from === body;
    return forks && name !== undefined ? [name] : [];
  });
  if (names.length === 0) return false;
  const text = line.replace(/\s/g, '');
  return names.some((name) => text.includes(`${name}(){`));
}

/** What a command hands on as it stands, for a shell to run: `cat` a here-document, `echo` its words. */
function handsOn(command: PlacedCommand | null | undefined): readonly string[] {
  const [program, ...rest] = dropLeading(command?.words ?? []);
  const name = base(program ?? '');
  if (name === 'cat' && rest.every((w) => w === '-')) return command?.input ?? [];
  if (name !== 'echo') return [];
  return [
    rest
      .filter((w) => !/^-[neE]+$/.test(w))
      .map(unmark)
      .join(' '),
  ];
}

/**
 * The lines a command has a shell run: `-c`'s text, the words of `eval` and `trap`, what a shell reads
 * on its input.
 */
function linesOf(words: readonly string[], command: PlacedCommand): readonly string[] {
  // `sh -c "$(cat <<'EOF' ...)"`: a substitution's output is known when it only hands text on.
  const text = (word = ''): readonly string[] =>
    word === SUBSTITUTED ? handsOn(command.within.at(-1)) : [unmark(word)];
  const program = base(words[0] ?? '');
  if (program === 'trap' || (program === 'eval' && words.length === 2)) return text(words[1]);
  if (program === 'eval') return [words.slice(1).map(unmark).join(' ')];
  const lines: string[] = [];
  const last = STARTERS.has(program) ? words.length : 1;
  let shells = 0;
  for (let i = 0; i < last && shells < MAX_SHELLS; i++) {
    if (!SHELL.test(base(words[i] ?? ''))) continue;
    shells++;
    const shell = shellRun(words.slice(i));
    if (!shell || shell.syntaxOnly) continue;
    if (shell.text !== null) lines.push(...text(words[i + shell.text]));
    else if (i === 0 && shell.input) lines.push(...command.input, ...handsOn(command.from));
  }
  return lines;
}

/** The commands whose output this one runs or reads: a shell runs its input only without `-c`. */
function sourcesOf(
  words: readonly string[],
  command: PlacedCommand,
  made: ReadonlyMap<PlacedCommand, readonly Ran[]>,
): readonly Ran[] {
  const piped = (command.from && made.get(command.from)) || [];
  const shell = shellRun(words.map(unmark));
  if (!shell) return piped;
  if (shell.syntaxOnly) return [];
  const script = shell.script === null ? null : unmark(words[shell.script] ?? '');
  const text = shell.text === null ? null : unmark(words[shell.text] ?? '');
  const reads = shell.input || script === '/dev/stdin' ? piped : [];
  if (script !== SUBSTITUTED && !text?.includes(SUBSTITUTED)) return reads;
  return [...reads, ...command.within.flatMap((c) => made.get(c) ?? [])];
}

/** What narrows nothing in `find`'s words: how deep, where not, and printing. */
const TAKES_ALL = /^(-(min|max)depth|-depth|-xdev|-mount|-print0?|\d+)$/;

/** What `find` starts, where `{}` is the folder it looks in when it takes everything there. */
function foundBy(words: readonly string[]): string[] | null {
  const own = startedByFind(words);
  if (!own) return null;
  const at = words.findIndex((w) => /^-(exec|ok)(dir)?$/.test(w));
  const before = words.slice(1, at).filter((w) => !/^-[HLPEXdsx]$/.test(w));
  const first = before.findIndex((w) => /^[-(!]/.test(w));
  const folders = first < 0 ? before : before.slice(0, first);
  const all = first < 0 || before.slice(first).every((w) => TAKES_ALL.test(w));
  return own.flatMap((w) => (w === '{}' && all ? folders : [w]));
}

/** Reads what a line runs into `r`: started in `cwd`, as root when a shell of root's reads it. */
function run(line: string, cwd: string | null, root: boolean, depth: number, r: Reading): void {
  take(r.room, line.length + 256);
  const commands = readLine(line, () => {
    r.unread = true;
  });
  if (isBomb(line, commands)) r.bomb = true;
  const made = new Map<PlacedCommand, readonly Ran[]>();
  // A `cd` holds for its own subshell and those in it.
  const folders = new Map<number, string | null>([[0, cwd]]);
  for (const command of commands) {
    const scopes = [0, ...command.scope];
    const own = scopes.at(-1) ?? 0;
    const here = folders.get(scopes.findLast((s) => folders.has(s)) ?? 0) ?? null;
    if (here === null) r.vars.delete('PWD');
    else r.vars.set('PWD', [here]);
    if (setsVariables(command.words, r.vars, r.room)) continue;
    const ran: Ran[] = [];
    /** The lines it has a shell run, and whether as root. */
    const nested = new Map<string, boolean>();
    for (const { split: all } of variants(command.words, r.vars, r.room, command.quoted)) {
      let words = dropLeading(all);
      const before = all.slice(0, all.length - words.length).map(base);
      const asRoot = root || before.includes('sudo') || before.includes('doas');
      // `sudo -s`, `sudo -iu me`: a shell.
      if (
        words.length === 0 &&
        asRoot &&
        before.some((w) => /^(-\w*[si]\w*|--shell|--login)$/.test(w))
      ) {
        words = ['sh'];
      }
      const [first] = words;
      const su = asRoot || /^(su|runuser)$/.test(base(first ?? ''));
      for (const text of textsOf(all)) nested.set(unmark(text), su);
      if (first === undefined) continue;
      if (first === 'cd' || first === 'pushd') {
        const to = words.slice(1).find((w) => !w.startsWith('-'));
        folders.set(own, words[1] === '-' ? null : pathOf(to ?? '~', r.home, here));
        continue;
      }
      const read = readCommand(words, newForms(r.room, true));
      // `yarn prisma ...` runs a package's command when no script has its name.
      for (const { name, args } of [...read.scripts]) readCommand([name, ...args], read);
      const readings = read.commands[0]?.[0] === first ? read.commands : [words, ...read.commands];
      for (const reading of readings) {
        for (const text of linesOf(reading, command)) nested.set(text, asRoot);
      }
      const found = foundBy([base(first), ...words.slice(1)]);
      if (found) readings.push(...readCommand(found, newForms(r.room, true)).commands);
      for (const [program = '', ...rest] of readings) {
        const sources = sourcesOf([program, ...rest], command, made);
        take(r.room, sources.length);
        for (const name of new Set([base(program), base(programOf(program))])) {
          ran.push({ words: [name, ...rest], cwd: here, root: asRoot, sources });
        }
      }
    }
    made.set(command, ran);
    for (const one of ran) r.ran.push(one);
    for (const [inner, asRoot] of nested) {
      if (depth < MAX_LINES) run(inner, here, asRoot, depth + 1, r);
      else if (inner.trim() !== '') r.unread = true;
    }
  }
}

// --------------------------------------------------------------------- folders

/** A last part of a path that is all there is in the folder: `*`, `.*`, `{*,.*}`, `.[!.]*`. */
const isEverything = (part: string): boolean => part.includes('*') && /^[.{},*?![\]]+$/.test(part);

/**
 * The folder or file a word names, whole and without `..`; the folder itself for all that is in it.
 * Null when it cannot be known: a variable the line does not set, a folder not known.
 */
function pathOf(word: string, home: string, cwd: string | null): string | null {
  const tilde = /^~([\w.-]*)(?=\/|$)/.exec(word);
  const named = tilde?.[1] ? `${home.replace(/\/[^/]*$/, '')}/${tilde[1]}` : home;
  const full = tilde ? named + word.slice(tilde[0].length) : word;
  if (full.includes('$')) return null;
  const parts = full.split('/');
  while (parts.length > 0 && (parts.at(-1) === '' || isEverything(parts.at(-1) ?? ''))) {
    parts.pop();
  }
  if (!full.startsWith('/')) {
    if (cwd === null) return null;
    parts.unshift(...cwd.split('/'));
  }
  const out: string[] = [];
  for (const part of parts) {
    if (part === '..') out.pop();
    else if (part !== '' && part !== '.') out.push(unmark(part));
  }
  return `/${out.join('/')}`;
}

// -------------------------------------------------------------------- matching

/** Whether `text` is `pattern`, where `*` is any text; capitals are the same as small letters. */
function wild(pattern: string, text: string): boolean {
  const p = pattern.toLowerCase();
  const s = text.toLowerCase();
  let i = 0;
  let j = 0;
  let star = -1;
  let from = 0;
  while (j < s.length) {
    if (p[i] === '*') {
      star = i++;
      from = j;
    } else if (i < p.length && p[i] === s[j]) {
      i++;
      j++;
    } else if (star >= 0) {
      i = star + 1;
      j = ++from;
    } else return false;
  }
  while (p[i] === '*') i++;
  return i === p.length;
}

/** What is in /dev and holds nobody's data. */
const NO_DISK =
  /\/dev\/(?:null|zero|full|u?random|std(?:in|out|err)|tty|ptmx|cu\.|pts\/|fd\/|shm\/|tcp\/|udp\/)/i;

/** The long names a short option goes by nearly everywhere. */
const LONG: Readonly<Record<string, string>> = { r: '--recursive', f: '--force' };

/** A command's options: the words with a dash, up to `--`. */
function optionsOf(words: readonly string[]): readonly string[] {
  const end = words.indexOf('--');
  return (end < 0 ? words : words.slice(0, end)).filter((w) => w.startsWith('-'));
}

/** Whether a short option is among a command's, alone or with others: `-rf` for `-r`. */
function hasOption(letter: string, options: readonly string[]): boolean {
  // rm, cp and chmod take -R for -r; elsewhere a capital is another option.
  const either = letter.toLowerCase() === 'r' ? 'r' : letter;
  return options.some((w) => {
    if (w.startsWith('--')) return w === LONG[either];
    return (either === 'r' ? w.toLowerCase() : w).slice(1).includes(either);
  });
}

/** A push that overwrites the branch: `--force`, `-f`, `-uf`, or a `+` before what is pushed. */
function forcesPush([program, ...words]: readonly string[]): boolean {
  const push = words.slice(words.indexOf('push') + 1);
  return (
    program === 'git' &&
    push.length < words.length &&
    words.includes('push') &&
    (hasOption('f', optionsOf(push)) || push.some((w) => /^\+\S/.test(w)))
  );
}

/** Whether one of the words a command has after its program names a folder of the list, in its parts. */
function hasFolder(parts: readonly string[], ran: Ran, home: string): boolean {
  ran.paths ??= ran.words.slice(1).flatMap((w) => {
    const path = w.startsWith('-') ? null : pathOf(w, home, ran.cwd);
    return path === null ? [] : [path.split('/')];
  });
  // `/Users/*` is `/Users` too.
  const all = parts.at(-1) === '*';
  return ran.paths.some(
    (at) =>
      (at.length === parts.length || (all && at.length === parts.length - 1)) &&
      at.every((part, i) => wild(parts[i] ?? '', part)),
  );
}

/** Whether one of a line's words after its program is in the command. */
function hasWord({ text, folder }: WantedWord, ran: Ran, home: string): boolean {
  if (folder) return hasFolder(folder, ran, home);
  const words = ran.words.slice(1);
  if (/^(-f|--force\*?)$/.test(text) && forcesPush(ran.words)) return true;
  if (/^-[A-Za-z]{1,3}$/.test(text)) {
    ran.options ??= optionsOf(words);
    const { options } = ran;
    return [...text.slice(1)].every((letter) => hasOption(letter, options));
  }
  return words.some((w) => {
    const word = unmark(w);
    return wild(text, word) && !(text.includes('*') && NO_DISK.test(word));
  });
}

interface WantedWord {
  text: string;
  /** The parts of the folder it names, or null for any other word. */
  folder: string[] | null;
}

function wantedWord(text: string, home: string): WantedWord {
  if (!/^[/~]/.test(text)) return { text, folder: null };
  const all = /\/\*$/.test(text);
  const place = pathOf(all ? text.slice(0, -2) : text, home, null) ?? text;
  return { text, folder: (place + (all ? '/*' : '')).split('/') };
}

/** One command of a line of the list. */
interface Wanted {
  root: boolean;
  /** Null for any: the line is `sudo` alone. */
  program: string | null;
  words: WantedWord[];
}

type Entry = { bomb: true } | { bomb: false; stages: Wanted[] };

/** A line of the list as it is read for this home folder, or why it cannot be, in words. */
function entryOf(line: string, home = '/~'): Entry | string {
  const commands = readLine(line);
  if (isBomb(line, commands)) return { bomb: true };
  const stages: Wanted[] = [];
  for (const [i, command] of commands.entries()) {
    if (i > 0 && command.from !== commands[i - 1]) {
      return 'one command to a line; only a pipe joins two';
    }
    const all = command.words.map(unmark);
    const words = dropLeading(all);
    const before = all.slice(0, all.length - words.length).map(base);
    const root = before.includes('sudo') || before.includes('doas');
    const program = words[0] === undefined ? null : base(words[0]);
    if (program === null && !root) return 'it names no program';
    if (program !== null && /^[*]*$/.test(program)) return 'it would refuse every command';
    stages.push({ root, program, words: words.slice(1).map((word) => wantedWord(word, home)) });
  }
  return stages.length > 0 ? { bomb: false, stages } : 'it names no program';
}

/** Why a line cannot be on the list, in words; null when it can. */
export function neverRunProblem(line: string): string | null {
  if (line.trim() === '') return 'it is empty';
  if (line.length > NEVER_RUN_CHARS) return `it is longer than ${NEVER_RUN_CHARS} characters`;
  const entry = entryOf(line);
  return typeof entry === 'string' ? entry : null;
}

/** Whether a command asks a program about itself and nothing else: `mkfs --help`. */
const asksOnly = ({ words }: Ran): boolean =>
  words.length === 2 && /^(--help|-h|--version|-V)$/.test(words[1] ?? '');

/** Whether a command is one of a line of the list, whatever feeds it. */
function isWanted({ root, program, words }: Wanted, ran: Ran, home: string): boolean {
  if (asksOnly(ran) || (root && !ran.root)) return false;
  const [name = ''] = ran.words;
  if (program !== null && !(program === 'sh' ? SHELL.test(name) : wild(program, name))) {
    return false;
  }
  return words.every((want) => hasWord(want, ran, home));
}

/** What a line runs, by the name of its program in small letters. */
function byProgram(ran: readonly Ran[]): ReadonlyMap<string, readonly Ran[]> {
  const out = new Map<string, Ran[]>();
  for (const one of ran) {
    const name = (one.words[0] ?? '').toLowerCase();
    const same = out.get(name);
    if (same) same.push(one);
    else out.set(name, [one]);
  }
  return out;
}

/** Whether a line of the list is in what a command line runs: each of its commands feeding the next. */
function isCaught(
  stages: readonly Wanted[],
  all: readonly Ran[],
  named: ReadonlyMap<string, readonly Ran[]>,
  home: string,
): boolean {
  const [first] = stages;
  const program = first?.program ?? '*';
  const ran =
    program === 'sh' || program.includes('*') ? all : (named.get(program.toLowerCase()) ?? []);
  if (first && stages.length === 1) return ran.some((one) => isWanted(first, one, home));
  return ran.length > 0 && isFed(stages, all, home);
}

/** The same for a line of several commands. */
function isFed(stages: readonly Wanted[], ran: readonly Ran[], home: string): boolean {
  /** How many of them, from the first on, a command and what feeds it are. */
  const reached = new Map<Ran, number>();
  for (const one of ran) {
    let fed = 0;
    for (const source of one.sources) fed = Math.max(fed, reached.get(source) ?? 0);
    const wanted = stages[fed];
    if (wanted && isWanted(wanted, one, home)) fed++;
    if (fed === stages.length) return true;
    if (fed > 0) reached.set(one, fed);
  }
  return false;
}

/** The line of the list a command is on, or null where the command cannot be read to its end. */
export interface NeverRunFound {
  line: string | null;
}

/**
 * Why a shell command may not run: the first line of the list it is on, or that a part of it is too
 * long or nested too deep to be read. Null when it may, and always with an empty list. A line of the
 * list that cannot be read is passed over.
 */
export function neverRunFound(
  command: string,
  lines: readonly string[],
  { home, cwd }: NeverRunPlace,
): NeverRunFound | null {
  if (lines.length === 0 || command.trim() === '') return null;
  const at = home.replace(/\/+$/, '') || '/~';
  const r: Reading = {
    home: at,
    vars: new Map([['HOME', [at]]]),
    room: newRoom(),
    ran: [],
    bomb: false,
    unread: false,
  };
  try {
    run(command, cwd, false, 0, r);
  } catch (error) {
    if (!(error instanceof TooLong)) throw error;
    r.unread = true;
  }
  const named = byProgram(r.ran);
  for (const line of lines) {
    const entry = entryOf(line, at);
    if (typeof entry === 'string') continue;
    if (entry.bomb ? r.bomb : isCaught(entry.stages, r.ran, named, at)) return { line };
  }
  return r.unread ? { line: null } : null;
}

/** What the session reads when a command of its is refused. */
export const neverRunRefusal = ({ line }: NeverRunFound): string =>
  line === null
    ? "This command is too long or nested too deep to be held against this machine's never-run list, " +
      'so it did not run. Write it in simpler parts and run them one after another.'
    : `This command is on this machine's never-run list ("${line}"), which holds in every permission ` +
      'mode, so it did not run. Do not look for another way to do the same thing. Go on without it, or ' +
      'ask the owner and say why it is needed: only they run it or change the list.';
