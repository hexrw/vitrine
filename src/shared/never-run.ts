// The never-run list (docs/chat.md, "The never-run list"): commands no session on this computer
// runs, in any permission mode, Bypass included. The hook before every shell command refuses what
// `neverRunLine` finds on it (src/cli/slot-hook.ts); the Settings page tries a command with the same
// function. Bound by nothing else: a seat belt against a slip, not a wall. A script's file, a
// program that deletes by itself and a command on another computer all get past it.
//
// A line of the list is a command as one would type it, and is matched against each simple command
// the shell would run (shell-line.ts), never against the text of the line:
//
//   the program     whatever folder it is started from; `sh` stands for any shell; after `sudo`,
//                   `env`, `nohup` and the like, in `$(...)`, in `sh -c '...'`
//   the other words each somewhere in the command, in any order; `*` is any text; capitals are the
//                   same as small letters
//   -r              that option, alone or with others (`-rf`), or by its long name (`--recursive`)
//   /x and ~/x      a folder, however it is written (`~`, `$HOME`, `..`, `/Users/me/`), or all that
//                   is in it (`~/*`); here `*` is one folder's name, and `/Users/*` is `/Users` too
//   sudo x          only with another user's rights
//   a | b           a command whose output b runs or reads
import {
  dropLeading,
  type PlacedCommand,
  readLine,
  SHELL,
  SUBSTITUTED,
  shellRun,
  unmark,
} from './shell-line.ts';

/** What is on the list until the owner changes it: only what no agent is ever wanted to do. */
export const NEVER_RUN: readonly string[] = [
  // Erasing a disk or a volume.
  'diskutil erase*',
  'diskutil partitionDisk*',
  'mkfs*',
  'newfs_*',
  'dd of=/dev/*',
  // Removing everything, the home folder, or all of a user's.
  'rm -r /',
  'rm -r ~',
  'rm -r /Users/*',
  'rm -r /home/*',
  // A fork bomb, by any name.
  ':(){ :|:& };:',
  // Turning off System Integrity Protection or the firewall.
  'csrutil disable',
  'pfctl -d',
  'socketfilterfw --setglobalstate off',
  'ufw disable',
  'systemctl stop firewalld',
  // Running a download as root.
  'curl | sudo sh',
  'wget | sudo sh',
];

export const NEVER_RUN_MAX = 50;
export const NEVER_RUN_CHARS = 200;

/** Where a command would run. */
export interface NeverRunPlace {
  /** The home folder, for `~` and `$HOME`. */
  home: string;
  /** The folder it starts in; null when not known. */
  cwd: string | null;
}

/** A simple command as it would run: its wrappers off, the variables the line sets put in. */
interface Ran {
  /** The program without its folder, then its words, what was quoted still marked. */
  words: string[];
  /** The folder it runs in; null when not known. */
  cwd: string | null;
  /** With another user's rights: `sudo`, `doas`, `su`. */
  root: boolean;
  /** The commands whose output it runs (a shell) or reads (any other program). */
  sources: Ran[];
}

interface Reading {
  home: string;
  vars: Map<string, string>;
  ran: Ran[];
  /** A function that starts itself twice. */
  bomb: boolean;
}

const base = (word: string): string => unmark(word).replace(/^.*\//, '');

// ------------------------------------------------------------- what a line runs

/** `sh -c` in lines in lines is read this deep. */
const MAX_LINES = 4;
/** Programs that start the command in their words: a shell's name among the words of any other is data. */
const STARTERS = new Set(['find', 'xargs', 'parallel', 'watch', 'flock', 'setsid', 'stdbuf']);
const DECLARE = new Set(['export', 'local', 'declare', 'typeset', 'readonly']);

/** The variables known here in a word: `$X`, `${X}`, `${X:?not set}`. Others stay as they are. */
const put = (word: string, r: Reading, cwd: string | null): string =>
  word.replace(
    /\$(?:\{(\w+)(?::?[-?=+][^}]*)?\}|(\w+))/g,
    (whole, braced?: string, bare?: string) => {
      const name = braced ?? bare ?? '';
      const set = r.vars.get(name);
      if (set !== undefined) return set;
      return (name === 'HOME' ? r.home : name === 'PWD' ? cwd : null) ?? whole;
    },
  );

/** Whether a command only sets variables; then they are kept. */
function assigns(words: readonly string[], r: Reading): boolean {
  const sets = DECLARE.has(words[0] ?? '')
    ? words.slice(1).filter((w) => !w.startsWith('-'))
    : words;
  if (sets.length === 0 || !sets.every((w) => /^\w+=/.test(w))) return false;
  for (const set of sets) {
    const at = set.indexOf('=');
    r.vars.set(set.slice(0, at), set.slice(at + 1));
  }
  return true;
}

/** `name() { name | name & }`: the shells are full of them before anyone can stop it. */
function isBomb(line: string, commands: readonly PlacedCommand[]): boolean {
  return commands.some((first, i) => {
    const [name] = first.words;
    const body = commands[i + 1];
    const again = commands[i + 2];
    return (
      name !== undefined &&
      first.words.length === 1 &&
      body?.words[0] === '{' &&
      body.words[1] === name &&
      again?.words[0] === name &&
      again.from === body &&
      line.replace(/\s/g, '').includes(`${name}(){`)
    );
  });
}

/** The lines a command has a shell run: `-c`'s text, `eval`'s words, a here-document it reads. */
function linesOf(words: readonly string[], command: PlacedCommand): string[] {
  const program = base(words[0] ?? '');
  if (program === 'eval') return [words.slice(1).map(unmark).join(' ')];
  if (program === 'su') {
    const at = words.findIndex((w) => w === '-c' || w === '--command');
    return at > 0 ? [unmark(words[at + 1] ?? '')] : [];
  }
  const lines: string[] = [];
  const last = STARTERS.has(program) ? words.length : 1;
  for (let i = 0; i < last; i++) {
    if (!SHELL.test(base(words[i] ?? ''))) continue;
    const shell = shellRun(words.slice(i));
    if (!shell || shell.syntaxOnly) continue;
    if (shell.text !== null) lines.push(unmark(words[i + shell.text] ?? ''));
    else if (i === 0 && shell.input) lines.push(...command.input);
  }
  return lines;
}

/** The commands whose output this one runs or reads: a shell runs its input only without `-c`. */
function sourcesOf(
  words: readonly string[],
  command: PlacedCommand,
  made: ReadonlyMap<PlacedCommand, Ran>,
): Ran[] {
  const known = (of: readonly (PlacedCommand | null)[]): Ran[] =>
    of.flatMap((c) => (c && made.get(c)) || []);
  const piped = known([command.from]).flatMap((r) => [r, ...r.sources]);
  const shell = shellRun(words.map(unmark));
  if (!shell) return piped;
  if (shell.syntaxOnly) return [];
  const script = shell.script === null ? null : unmark(words[shell.script] ?? '');
  const text = shell.text === null ? null : unmark(words[shell.text] ?? '');
  return [
    ...(shell.input || script === '/dev/stdin' ? piped : []),
    ...(script === SUBSTITUTED || text?.includes(SUBSTITUTED) ? known(command.within) : []),
  ];
}

/** Reads what a line runs into `r`: started in `cwd`, as root when a shell of root's reads it. */
function run(line: string, cwd: string | null, root: boolean, depth: number, r: Reading): void {
  const commands = readLine(line);
  if (isBomb(line, commands)) r.bomb = true;
  const made = new Map<PlacedCommand, Ran>();
  // A `cd` holds for its own subshell and those in it.
  const folders = new Map<number, string | null>([[0, cwd]]);
  for (const command of commands) {
    const scopes = [0, ...command.scope];
    const own = scopes.at(-1) ?? 0;
    const here = folders.get([...scopes].reverse().find((s) => folders.has(s)) ?? 0) ?? null;
    const all = command.words.map((w) => put(w, r, here));
    if (assigns(all, r)) continue;
    let words = dropLeading(all);
    const before = all.slice(0, all.length - words.length).map(base);
    const asRoot = root || before.includes('sudo') || before.includes('doas');
    // `sudo -s`, `sudo -i`: a shell.
    if (words.length === 0 && asRoot && before.some((w) => /^(-[si]|--shell|--login)$/.test(w))) {
      words = ['sh'];
    }
    const [first] = words;
    if (first === undefined) continue;
    if (first === 'cd' || first === 'pushd') {
      const to = words.slice(1).find((w) => !w.startsWith('-'));
      folders.set(own, words[1] === '-' ? null : pathOf(to ?? '~', r.home, here));
      continue;
    }
    const ran: Ran = {
      words: [base(first), ...words.slice(1)],
      cwd: here,
      root: asRoot,
      sources: sourcesOf(words, command, made),
    };
    made.set(command, ran);
    r.ran.push(ran);
    if (depth >= MAX_LINES) continue;
    const su = ran.words[0] === 'su';
    for (const inner of linesOf(words, command)) run(inner, here, asRoot || su, depth + 1, r);
  }
}

// --------------------------------------------------------------------- folders

/** A last part of a path that is all there is in the folder: `*`, `.*`, `{*,.*}`, `.[!.]*`. */
const EVERYTHING = /^[.{},*?![\]]*\*[.{},*?![\]]*$/;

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
  while (parts.length > 0 && (parts.at(-1) === '' || EVERYTHING.test(parts.at(-1) ?? ''))) {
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

/** Whether a command has a short option, alone or with others: `-rf` for `-r`. */
function hasOption(letter: string, words: readonly string[]): boolean {
  const end = words.indexOf('--');
  const options = (end < 0 ? words : words.slice(0, end)).filter((w) => w.startsWith('-'));
  // rm, cp and chmod take -R for -r; elsewhere a capital is another option.
  const either = letter.toLowerCase() === 'r' ? 'r' : letter;
  return options.some((w) => {
    if (w.startsWith('--')) return w === LONG[either];
    return (either === 'r' ? w.toLowerCase() : w).slice(1).includes(either);
  });
}

/** Whether one of a line's words after its program is in the command. */
function hasWord(want: string, ran: Ran, home: string): boolean {
  const words = ran.words.slice(1);
  if (/^-[A-Za-z]{1,3}$/.test(want)) {
    return [...want.slice(1)].every((letter) => hasOption(letter, words));
  }
  if (/^[/~]/.test(want)) {
    const all = /\/\*$/.test(want);
    const place = pathOf(all ? want.slice(0, -2) : want, home, null);
    if (place === null) return false;
    const parts = (place + (all ? '/*' : '')).split('/');
    return words.some((w) => {
      const path = w.startsWith('-') ? null : pathOf(w, home, ran.cwd);
      if (path === null) return false;
      if (all && path === place) return true;
      const at = path.split('/');
      return at.length === parts.length && parts.every((part, i) => wild(part, at[i] ?? ''));
    });
  }
  return words.some((w) => {
    const word = unmark(w);
    return wild(want, word) && !(want.includes('*') && NO_DISK.test(word));
  });
}

/** One command of a line of the list. */
interface Wanted {
  root: boolean;
  /** Null for any: the line is `sudo` alone. */
  program: string | null;
  words: string[];
}

type Entry = { bomb: true } | { bomb: false; stages: Wanted[] };

/** A line of the list as it is read, or why it cannot be, in words. */
function entryOf(line: string): Entry | string {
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
    stages.push({ root, program, words: words.slice(1) });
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

function isCaught(stages: readonly Wanted[], ran: Ran, home: string): boolean {
  const wanted = stages.at(-1);
  if (!wanted || asksOnly(ran)) return false;
  const [name = ''] = ran.words;
  const { program, root, words } = wanted;
  if (root && !ran.root) return false;
  if (program !== null && !(program === 'sh' ? SHELL.test(name) : wild(program, name))) {
    return false;
  }
  if (!words.every((want) => hasWord(want, ran, home))) return false;
  const before = stages.slice(0, -1);
  return before.length === 0 || ran.sources.some((source) => isCaught(before, source, home));
}

/** The first line of the list a shell command is on, or null. A line that cannot be read is passed over. */
export function neverRunLine(
  command: string,
  lines: readonly string[],
  { home, cwd }: NeverRunPlace,
): string | null {
  if (lines.length === 0 || command.trim() === '') return null;
  const at = home.replace(/\/+$/, '') || '/~';
  const reading: Reading = { home: at, vars: new Map(), ran: [], bomb: false };
  run(command, cwd, false, 0, reading);
  for (const line of lines) {
    const entry = entryOf(line);
    if (typeof entry === 'string') continue;
    if (entry.bomb ? reading.bomb : reading.ran.some((ran) => isCaught(entry.stages, ran, at))) {
      return line;
    }
  }
  return null;
}

/** What the session reads when a command of its is refused. */
export const neverRunRefusal = (line: string): string =>
  `This command is on this machine's never-run list ("${line}"), which holds in every permission ` +
  'mode, so it did not run. Do not look for another way to do the same thing. Go on without it, or ' +
  'ask the owner and say why it is needed: only they run it or change the list.';
