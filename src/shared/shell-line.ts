// How a POSIX shell (sh, bash, zsh) reads one command line, as far as the heavy slot
// (`src/core/slot-config.ts`) and the never-run list (`never-run.ts`) need it: the simple commands
// it runs, each as the words the shell hands the program
// (quotes removed, redirections left out), with the text a here-document or here-string feeds to
// its input. Commands inside `$(...)` and backticks are simple commands of their own, wherever the
// substitution stands (in a word, in double quotes, in an unquoted here-document's body). Then what
// a simple command is behind its wrappers (`sudo`, `env X=1`, `timeout 60`) and what a shell among
// them runs. Kept free of imports: the hook before every shell command loads it, and so does the
// Settings page.

/**
 * Claude Code's tools that run a line of a shell like this one, which the hook before a command is
 * called for: each has it in `command`.
 */
export const SHELL_TOOLS: ReadonlySet<string> = new Set(['Bash', 'Monitor']);

/** One simple command: its words, and what here-documents and here-strings feed to its input. */
export interface SimpleCommand {
  words: string[];
  input: string[];
}

/** A simple command as `readLine` gives it: with what its place in the line says. */
export interface PlacedCommand extends SimpleCommand {
  /** Which of its words had quotes: a variable in any other is split into words by the shell. */
  quoted: readonly boolean[];
  /** The command whose output a pipe gives it, or null. */
  from: PlacedCommand | null;
  /** The commands whose output stands in its words (`$(...)`, backticks, `<(...)`). */
  within: PlacedCommand[];
  /** The subshells it runs in, the outermost first: a `cd` in one ends with it. */
  scope: readonly number[];
}

/**
 * How much of one line may still be read, in characters. A command counts each time it is read, once
 * for each value of a loop's variable and once more behind a wrapper, and takes as much as a long
 * line does however short it is. All of it is read in a second or two. The longest command a system
 * starts is a million characters, and a loop of 32 values over a script of a thousand lines takes a
 * third of this. Without a bound a short line can be one that is read for minutes, and a hook that
 * does not answer in ten seconds is not asked.
 */
export interface Room {
  left: number;
}
export const newRoom = (): Room => ({ left: 32_000_000 });

/** A line that needs more room than it has. */
export class TooLong extends Error {}

/** Takes room for what is about to be read. */
export function take(room: Room, characters: number): void {
  room.left -= characters;
  if (room.left < 0) throw new TooLong('a line too long to be read');
}

/** The same for a command's words; the command itself costs something too. */
export function takeWords(room: Room, words: readonly string[]): void {
  take(
    room,
    words.reduce((sum, word) => sum + word.length + 8, 256),
  );
}

/**
 * What quotes and backslashes take their meaning from, as `readLine` marks them in a word: `"~"`
 * is a file of that name and `~` the home folder. One private character for each.
 */
const QUOTED: Readonly<Record<string, string>> = { '~': '\uE000', $: '\uE001', '*': '\uE002' };
const PLAIN: Readonly<Record<string, string>> = { '\uE000': '~', '\uE001': '$', '\uE002': '*' };
const quote = (text: string, which: RegExp): string =>
  text.replace(which, (ch) => QUOTED[ch] ?? ch);
/** A word as the program gets it: the marks of `readLine` taken out. */
export const unmark = (word: string): string =>
  word.replace(/[\uE000-\uE002]/g, (ch) => PLAIN[ch] ?? ch);

/** What a command substitution leaves in a word: its output, unknown when the line is read. */
export const SUBSTITUTED = '$_';

/** Substitutions and arrays nested deeper than this are skipped over, their commands not read. */
const MAX_DEPTH = 8;
/** Parentheses in parentheses past this many are read as one subshell. */
const MAX_SUBSHELLS = 100;
/** No `((...))` a person writes is longer; what is not closed by then is read as commands. */
const MAX_ARITHMETIC = 2000;

/** What the next word is: a word of the command, a redirection's file, a here-doc's delimiter... */
type Next = 'word' | 'file' | 'heredoc' | 'heredoc-tabs' | 'herestring';

/** Redirection operators, longest first. */
const REDIRECTIONS: readonly [string, Next][] = [
  ['<<<', 'herestring'],
  ['<<-', 'heredoc-tabs'],
  ['<<', 'heredoc'],
  ['&>>', 'file'],
  ['&>', 'file'],
  ['>>', 'file'],
  ['>&', 'file'],
  ['<&', 'file'],
  ['>|', 'file'],
  ['<>', 'file'],
  ['>', 'file'],
  ['<', 'file'],
];

interface HereDoc {
  delimiter: string;
  /** Any quoting in the delimiter (`<<'EOF'`, `<<"EOF"`, `<<\EOF`): the shell expands nothing. */
  quoted: boolean;
  /** `<<-`: leading tabs are taken off each line. */
  tabs: boolean;
  /** The input of the command it belongs to. */
  input: string[];
}

/** Where the commands of a line go as they are read. */
interface Sink {
  list: PlacedCommand[];
  /** Whether what was quoted is marked (QUOTED). */
  marks: boolean;
  /** Subshells met so far: each has a number of its own. */
  scopes: number;
  /** Called for what is nested too deep to be read. */
  tooDeep: () => void;
}

const ignored = () => {};

function readInto(line: string, marks: boolean, tooDeep = ignored): PlacedCommand[] {
  const out: Sink = { list: [], marks, scopes: 0, tooDeep };
  new Reader(line, 0, out, []).read(0, false);
  return out.list;
}

/** Adds to a list that may be longer than a call takes arguments. */
function append<T>(list: T[], more: Iterable<T>): void {
  for (const one of more) list.push(one);
}

/** The simple commands of a shell line, in the order the shell meets them. */
export const simpleCommands = (line: string): SimpleCommand[] =>
  readInto(line, false).map(({ words, input }) => ({ words, input }));

/** The same with each command's place in the line. `tooDeep`: called when a part was not read. */
export const placedCommands = (line: string, tooDeep?: () => void): PlacedCommand[] =>
  readInto(line, false, tooDeep);

/** And with what was quoted marked (`unmark`). */
export const readLine = (line: string, tooDeep?: () => void): PlacedCommand[] =>
  readInto(line, true, tooDeep);

/** Past the parentheses that open at `at + 1`, without reading what they hold. */
function pastParens(src: string, at: number): number {
  let level = 0;
  for (let i = at + 1; i < src.length; i++) {
    const ch = src.charAt(i);
    if (ch === '(') level++;
    else if (ch === ')') {
      level--;
      if (level === 0) return i + 1;
    }
  }
  return src.length;
}

/**
 * Past the `((...))` that starts at `at`: arithmetic, where `<<` and `#` are no redirection and no
 * comment. Null when the parentheses do not close together: a subshell in a subshell then.
 */
function pastArithmetic(src: string, at: number): number | null {
  let level = 0;
  const limit = Math.min(src.length, at + MAX_ARITHMETIC);
  for (let i = at; i < limit; i++) {
    const ch = src.charAt(i);
    if (ch === '(') level++;
    else if (ch === ')' && --level === 1) return src.charAt(i + 1) === ')' ? i + 2 : null;
  }
  return null;
}

/** What a backslash and a letter stand for in `$'...'`. */
const ESCAPES: Readonly<Record<string, string>> = {
  a: '\x07',
  b: '\b',
  e: '\x1b',
  E: '\x1b',
  f: '\f',
  n: '\n',
  r: '\r',
  t: '\t',
  v: '\v',
};
const NUMBERED = /x[0-9a-fA-F]{1,2}|u[0-9a-fA-F]{1,4}|U[0-9a-fA-F]{1,8}|[0-7]{1,3}/y;

/** The text of a `$'...'` whose quote is at `at`, its escapes read, and where it ends. */
function dollarQuoted(src: string, at: number): [string, number] {
  let text = '';
  let i = at + 1;
  while (i < src.length && src.charAt(i) !== "'") {
    if (src.charAt(i) !== '\\') {
      text += src.charAt(i++);
      continue;
    }
    const after = src.charAt(i + 1);
    NUMBERED.lastIndex = i + 1;
    const number = NUMBERED.exec(src)?.[0];
    if (number === undefined) {
      text += ESCAPES[after] ?? (/[\\'"?]/.test(after) ? after : `\\${after}`);
      i += 2;
      continue;
    }
    const code = /^[0-7]/.test(number) ? parseInt(number, 8) : parseInt(number.slice(1), 16);
    text += code <= 0x10ffff ? String.fromCodePoint(code) : '';
    i += 1 + number.length;
  }
  return [text, Math.min(i + 1, src.length)];
}

/** A `${...}` outside quotes, with no quote, expansion or line break in it: one piece of a word. */
const EXPANSION = /\$\{[^{}"'`$\\\n]*\}/y;

/** Past the `$(...)` (or `<(...)`, `>(...)`) that starts at `at`; its commands go to `out`. */
function substitution(
  src: string,
  at: number,
  depth: number,
  out: Sink,
  scope: readonly number[],
): number {
  const arithmetic = src.startsWith('$((', at) ? pastArithmetic(src, at + 1) : null;
  if (arithmetic !== null) return arithmetic;
  if (depth >= MAX_DEPTH) {
    out.tooDeep();
    return pastParens(src, at);
  }
  return new Reader(src, depth + 1, out, [...scope, ++out.scopes]).read(at + 2, true);
}

/** Past the backtick substitution that starts at `at`; its commands go to `out`. */
function backticks(
  src: string,
  at: number,
  depth: number,
  out: Sink,
  scope: readonly number[],
): number {
  let end = at + 1;
  while (end < src.length && src.charAt(end) !== '`') end += src.charAt(end) === '\\' ? 2 : 1;
  // Inside backticks a backslash quotes only `, $ and \.
  const inner = src.slice(at + 1, end).replace(/\\([`$\\])/g, '$1');
  if (depth < MAX_DEPTH) new Reader(inner, depth + 1, out, [...scope, ++out.scopes]).read(0, false);
  else out.tooDeep();
  return Math.min(end + 1, src.length);
}

/**
 * Text the shell expands but does not split into words: inside double quotes (`inQuotes`: up
 * to the closing `"`) or an unquoted here-document's body. Only `$(...)` and backticks run there;
 * their commands go to `out` and their output stands as SUBSTITUTED. Gives the text and where it
 * ended.
 */
function expand(
  src: string,
  at: number,
  inQuotes: boolean,
  depth: number,
  out: Sink,
  scope: readonly number[],
): [string, number] {
  // A backslash quotes these and is dropped; before anything else it stays as it is.
  const escapes = inQuotes ? '$`"\\\n' : '$`\\\n';
  // In double quotes a variable is still put in; a `~` and a `*` are themselves.
  const mark = (ch: string, which: RegExp) => (out.marks && inQuotes ? quote(ch, which) : ch);
  let text = '';
  let i = at;
  while (i < src.length) {
    const ch = src.charAt(i);
    const after = src.charAt(i + 1);
    if (inQuotes && ch === '"') return [text, i + 1];
    if (ch === '\\' && after !== '' && escapes.includes(after)) {
      if (after !== '\n') text += mark(after, /\$/g);
      i += 2;
    } else if (ch === '$' && after === '(') {
      i = substitution(src, i, depth, out, scope);
      text += SUBSTITUTED;
    } else if (ch === '`') {
      i = backticks(src, i, depth, out, scope);
      text += SUBSTITUTED;
    } else {
      text += mark(ch, /[~*]/g);
      i++;
    }
  }
  return [text, i];
}

/** Reads one level of a line: the top, or the inside of one `$(...)`. */
class Reader {
  private words: string[] = [];
  private quotes: boolean[] = [];
  private input: string[] = [];
  /** The word being read; null between words. */
  private word: string | null = null;
  private quoted = false;
  private next: Next = 'word';
  /** Here-documents whose bodies start after the next newline. */
  private pending: HereDoc[] = [];
  /** The commands whose output stands in the words read so far. */
  private within: PlacedCommand[] = [];
  /** The command read last at this level, and whether a pipe follows it. */
  private last: PlacedCommand | null = null;
  private piped = false;
  /** The subshells open here, those of this level's parentheses last. */
  private scope: readonly number[];

  constructor(
    private readonly src: string,
    private readonly depth: number,
    private readonly out: Sink,
    scope: readonly number[],
  ) {
    this.scope = scope;
  }

  /** Runs `read`, whose commands' output stands in the word being read. */
  private holds<T>(read: () => T): T {
    const before = this.out.list.length;
    const got = read();
    append(this.within, this.out.list.slice(before));
    return got;
  }

  /**
   * Reads commands from `at` and gives where it stopped: the end of the text or, with `closes`,
   * just past the `)` that closes the `$(` it was started after.
   */
  read(at: number, closes: boolean): number {
    const src = this.src;
    let parens = 0;
    let i = at;
    while (i < src.length) {
      const ch = src.charAt(i);
      const after = src.charAt(i + 1);
      if (ch === '\n') {
        this.endCommand();
        i = this.hereDocBodies(i + 1);
      } else if (ch === ' ' || ch === '\t' || ch === '\r') {
        this.endWord();
        i++;
      } else if (ch === '\\') {
        // A backslash quotes the next character; before a newline it joins the two lines.
        if (after !== '\n') this.add(this.literal(after), true);
        i += 2;
      } else if (ch === "'") {
        // Single quotes: everything up to the next one is data.
        let end = src.indexOf("'", i + 1);
        if (end < 0) end = src.length;
        this.add(this.literal(src.slice(i + 1, end)), true);
        i = end + 1;
      } else if (ch === '"') {
        const at = i + 1;
        const [text, end] = this.holds(() =>
          expand(src, at, true, this.depth, this.out, this.scope),
        );
        this.add(text, true);
        i = end;
      } else if (ch === '`') {
        const at = i;
        i = this.holds(() => backticks(src, at, this.depth, this.out, this.scope));
        this.add(SUBSTITUTED);
      } else if (ch === '$' && after === '(') {
        const at = i;
        i = this.holds(() => substitution(src, at, this.depth, this.out, this.scope));
        this.add(SUBSTITUTED);
      } else if (ch === '$' && after === "'") {
        const [text, end] = dollarQuoted(src, i + 1);
        this.add(this.literal(text), true);
        i = end;
      } else if (ch === '$' && after === '"') {
        i++; // $"...": quoted text
      } else if (ch === '$' && after === '{') {
        EXPANSION.lastIndex = i;
        const whole = EXPANSION.exec(src)?.[0] ?? ch;
        this.add(whole);
        i += whole.length;
      } else if (ch === '#' && this.word === null) {
        // A comment, to the end of the line.
        const end = src.indexOf('\n', i);
        i = end < 0 ? src.length : end;
      } else if (ch === '<' || ch === '>' || (ch === '&' && after === '>')) {
        i = this.redirection(i);
      } else if (ch === ';' || ch === '&' || ch === '|') {
        this.endCommand();
        this.piped = ch === '|' && after !== '|';
        i += after === ch || (ch === '|' && after === '&') ? 2 : 1;
      } else if (ch === '(' && !this.quoted && /^\w+\+?=$/.test(this.word ?? '')) {
        i = this.array(i);
      } else if (ch === '(') {
        const arithmetic = after === '(' && this.mayStart() ? pastArithmetic(src, i) : null;
        if (arithmetic !== null) {
          i = arithmetic;
          continue;
        }
        this.endCommand();
        if (++parens <= MAX_SUBSHELLS) this.scope = [...this.scope, ++this.out.scopes];
        i++;
      } else if (ch === ')') {
        this.endCommand();
        i++;
        if (parens > 0) {
          if (parens-- <= MAX_SUBSHELLS) this.scope = this.scope.slice(0, -1);
        } else if (closes) return i;
      } else {
        this.add(ch);
        i++;
      }
    }
    this.endCommand();
    return src.length;
  }

  /**
   * The words of `NAME=(a b)` from its parenthesis at `at`: data, no command, but for their
   * substitutions. They stand in the word with a space between them. Gives where they end.
   */
  private array(at: number): number {
    if (this.depth >= MAX_DEPTH) {
      this.out.tooDeep();
      return pastParens(this.src, at - 1);
    }
    const inner: Sink = { ...this.out, list: [] };
    const end = new Reader(this.src, this.depth + 1, inner, this.scope).read(at + 1, true);
    this.out.scopes = inner.scopes;
    const run = new Set(inner.list.flatMap((command) => command.within));
    append(
      this.out.list,
      inner.list.filter((command) => run.has(command)),
    );
    append(this.within, run);
    const words = inner.list.filter((command) => !run.has(command)).flatMap((c) => c.words);
    this.add(words.join(' '));
    return end;
  }

  private add(text: string, quoted = false): void {
    this.word = (this.word ?? '') + text;
    if (quoted) this.quoted = true;
  }

  /** Whether the next word is where a command stands: no word before it but the shell's own. */
  private mayStart(): boolean {
    return this.word === null && this.words.every((w) => RESERVED.has(w) || w === 'for');
  }

  private literal(text: string): string {
    return this.out.marks ? quote(text, /[~$*]/g) : text;
  }

  private endWord(): void {
    const word = this.word;
    if (word === null) return;
    if (this.next === 'heredoc' || this.next === 'heredoc-tabs') {
      const tabs = this.next === 'heredoc-tabs';
      this.pending.push({ delimiter: word, quoted: this.quoted, tabs, input: this.input });
    } else if (this.next === 'herestring') {
      this.input.push(unmark(word));
    } else if (this.next === 'word') {
      this.words.push(word);
      this.quotes.push(this.quoted);
    } // a redirection's file is not a word of the command
    this.word = null;
    this.quoted = false;
    this.next = 'word';
  }

  private endCommand(): void {
    this.endWord();
    this.next = 'word';
    if (this.words.length > 0) {
      const command: PlacedCommand = {
        words: this.words,
        quoted: this.quotes,
        input: this.input,
        from: this.piped ? this.last : null,
        within: this.within,
        scope: this.scope,
      };
      this.out.list.push(command);
      this.last = command;
      this.piped = false;
    }
    this.words = [];
    this.quotes = [];
    this.input = [];
    this.within = [];
  }

  /** A redirection at `at`: `<<` starts a here-document, `<(...)` runs commands. Gives its end. */
  private redirection(at: number): number {
    const src = this.src;
    // Digits right before it name the descriptor it redirects (`2>&1`): not a word either.
    if (this.word !== null && !this.quoted && /^\d+$/.test(this.word)) this.word = null;
    else this.endWord();
    if (src.charAt(at) !== '&' && src.charAt(at + 1) === '(') {
      const end = this.holds(() => substitution(src, at, this.depth, this.out, this.scope));
      this.add(SUBSTITUTED);
      return end;
    }
    const [operator, next] =
      REDIRECTIONS.find(([op]) => src.startsWith(op, at)) ?? (['>', 'file'] as const);
    this.next = next;
    return at + operator.length;
  }

  /**
   * The bodies of the here-documents begun on the line that ended at `at`, each up to its
   * delimiter's line. With a quoted delimiter the body is data; with an unquoted one only its
   * `$(...)` and backticks run. Either way it is the input of its command. Gives where the line
   * after the last body starts.
   */
  private hereDocBodies(at: number): number {
    const src = this.src;
    let i = at;
    for (const doc of this.pending) {
      const lines: string[] = [];
      while (i < src.length) {
        let end = src.indexOf('\n', i);
        if (end < 0) end = src.length;
        const line = doc.tabs ? src.slice(i, end).replace(/^\t+/, '') : src.slice(i, end);
        i = end + 1;
        if (line === doc.delimiter) break;
        lines.push(line);
      }
      const body = lines.join('\n');
      if (!doc.quoted) expand(body, 0, false, this.depth, this.out, this.scope);
      doc.input.push(body);
    }
    this.pending = [];
    return Math.min(i, src.length);
  }
}

// ------------------------------------------------------------ what a command is

/** Words that run the command after them: `nohup npm run dev` is `npm run dev`. */
const WRAPPERS = new Set([
  'nohup',
  'time',
  'exec',
  'env',
  'command',
  'sudo',
  'doas',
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

/** Less common ones. Each is a program of its own when no command follows: `arch`, `script`. */
const MORE_WRAPPERS = new Set(
  (
    'arch builtin chronic chrt coproc cross-env dotenv entr flock ionice nocorrect noglob parallel ' +
    'rlwrap screen script setsid stdbuf taskpolicy taskset unbuffer watch xcrun xvfb-run'
  ).split(' '),
);

/** Programs that run a command with one of these words first: `uv run pytest`, `mise exec -- x`. */
const RUNS = new Map<string, readonly string[]>([
  ['asdf', ['exec']],
  ['aws-vault', ['exec']],
  ['bundle', ['exec']],
  ['conda', ['run']],
  ['direnv', ['exec']],
  ['doppler', ['run']],
  ['dotenvx', ['run']],
  ['fnm', ['exec']],
  ['hatch', ['run']],
  ['mise', ['exec', 'x']],
  ['nvm', ['exec', 'run']],
  ['op', ['run']],
  ['pdm', ['run']],
  ['pipenv', ['run']],
  ['poetry', ['run']],
  ['pyenv', ['exec']],
  ['rbenv', ['exec']],
  ['rye', ['run']],
  ['tmux', ['new-session', 'new', 'new-window', 'neww', 'split-window', 'splitw', 'respawn-pane']],
  ['uv', ['run']],
  ['volta', ['run']],
]);

/** With one of these a wrapper only says where a program is, and runs none: `command -v make`. */
const ONLY_ASKS = new Map<string, readonly string[]>([
  ['command', ['-v', '-V']],
  ['xcrun', ['-f', '--find', '--show-sdk-path', '--show-sdk-version']],
]);

/** Those whose command comes after a `--` when there is one: what stands before it is their own. */
const AFTER_DASHES = new Set(['aws-vault', 'doppler', 'dotenv', 'dotenvx', 'mise', 'op']);

/** How many words of their own, past their options, some take first: `flock FILE`, `chrt PRIO`. */
const OWN_WORDS = new Map<string, number>([
  ['aws-vault', 1],
  ['chrt', 1],
  ['direnv', 1],
  ['flock', 1],
  ['script', 1],
  ['taskset', 1],
]);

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
  ['doas', ['-u', '-C']],
  ['conda', ['-n', '--name', '-p', '--prefix', '--cwd']],
  ['dotenv', ['-e', '-v', '-p', '-c']],
  ['flock', ['-w', '--timeout', '--wait', '-E', '--conflict-exit-code']],
  ['ionice', ['-c', '--class', '-n', '--classdata']],
  ['parallel', ['-j', '--jobs', '-P', '-I', '-a', '--colsep', '-C', '-N', '--joblog']],
  ['screen', ['-S', '-dmS', '-t', '-c', '-p', '-s', '-T', '-h']],
  ['script', ['-t', '-T']],
  ['stdbuf', ['-i', '-o', '-e']],
  ['taskpolicy', ['-c', '-d', '-g', '-l', '-t']],
  ['tmux', ['-s', '-n', '-t', '-c', '-x', '-y', '-e', '-F', '-l', '-p']],
  [
    'uv',
    '--with --with-requirements -p --python --extra --group --env-file --project --directory'.split(
      ' ',
    ),
  ],
  ['watch', ['-n', '--interval']],
  ['xcrun', ['-sdk', '--sdk', '-toolchain', '--toolchain']],
  [
    'sudo',
    ['-u', '--user', '-g', '--group', '-C', '-D', '--chdir', '-p', '--prompt', '-r', '-t', '-U'],
  ],
]);

const nameOf = (word: string | undefined): string => (word ?? '').replace(/^.*\//, '');

/** Whether the next word is an option's value: `-u` of `sudo -u me`, and `-iu` of `sudo -iu me`. */
function takesNext(wrapper: string, option: string): boolean {
  const valued = VALUED.get(wrapper);
  if (!valued) return false;
  if (valued.includes(option)) return true;
  if (!/^-\w{2,}$/.test(option)) return false;
  // Of letters together the first with a value has the rest of the word, or the next one.
  const first = [...option].findIndex((letter) => valued.includes(`-${letter}`));
  return first === option.length - 1;
}

/**
 * Drops what stands before the command that runs: leading `VAR=value` words, reserved words,
 * `function name`, wrappers (by name or by path: `/usr/bin/env`), their options and those options'
 * values, and the words of their own some take first (`timeout 600`, `flock /tmp/x.lock`). Nothing
 * is left of one that only asks where a program is.
 */
export function dropLeading(words: readonly string[]): string[] {
  let wrapper = '';
  let own = 0;
  let i = 0;
  const pastDashes = (at: number): number => {
    const dashes = words.indexOf('--', at);
    return dashes > 0 && dashes + 1 < words.length ? dashes + 1 : 0;
  };
  const wraps = (name: string, at: number) => {
    const dashes = AFTER_DASHES.has(name) ? pastDashes(at) : 0;
    wrapper = name;
    own = dashes ? 0 : (OWN_WORDS.get(name) ?? 0);
    i = dashes || at;
  };
  while (i < words.length) {
    const first = words[i] ?? '';
    const name = nameOf(first);
    const more = i + 1 < words.length;
    if (/^\w+=/.test(first) || RESERVED.has(first)) i++;
    else if (first === 'function' && more) i += 2;
    else if (WRAPPERS.has(name)) wraps(name, i + 1);
    else if (ONLY_ASKS.get(wrapper)?.includes(first)) return [];
    else if (first.startsWith('-')) i += takesNext(wrapper, first) ? 2 : 1;
    else if (own > 0 && more) {
      own--;
      i++;
    } else if (more && MORE_WRAPPERS.has(name)) wraps(name, i + 1);
    else if (i + 2 < words.length && RUNS.get(name)?.includes(words[i + 1] ?? ''))
      wraps(name, i + 2);
    // `vitrine vault run --env TOKEN=shop.token -- npm publish`: Vitrine's own.
    else if (name === 'vitrine' && words[i + 1] === 'vault' && words[i + 2] === 'run') {
      const command = pastDashes(i + 3);
      if (!command) break;
      wrapper = '';
      own = 0;
      i = command;
    }
    // `timeout 600 ...`, `nvm exec v20.1 ...`
    else if (more && /^v?\d+(\.\d+)*[smhd]?$/.test(first)) i++;
    else break;
  }
  return words.slice(i);
}

/** Programs that have a shell run a command line given as one word: `watch 'npm run build'`. */
const RUNS_TEXT = new Set(
  'concurrently entr flock hyperfine parallel runuser screen script su tmux watch'.split(' '),
);
/** Those of them, and npx, whose `-c` is followed by one. */
const TEXT_OPTION = new Set(['flock', 'npx', 'runuser', 'script', 'su']);
/** What tmux runs or types a line with; to its other commands one is a name or a message. */
const TMUX_RUNS =
  /^(send(-keys)?|new(-session|-window)?|neww|split(-window|w)|respawn(-pane|-window|p|w)|run(-shell)?|(display-)?popup|if(-shell)?|pipe(-pane|p))$/;
/** The options of `vitrine wake-check` that take no value (src/cli/wake.ts). */
const WAKE_CHECK_FLAGS = new Set(['--remind-owner', '--help', '-h']);
/** The command line `vitrine wake-check` has Vitrine run: its first word that is no option's. */
function wakeCheckLine(words: readonly string[]): string | undefined {
  for (let i = 0; i < words.length; i++) {
    const word = words[i] ?? '';
    if (word === '--') return words[i + 1];
    if (!word.startsWith('-')) return word;
    if (!word.includes('=') && !WAKE_CHECK_FLAGS.has(word)) i++;
  }
  return undefined;
}

/** Wrappers looked at before a command: nobody writes more. */
const MAX_WRAPPERS = 64;

/**
 * The command lines the program of a simple command, or a wrapper before it, is given as one word:
 * `flock x.lock -c './deploy'`, `tmux send-keys -t 1 'npm ci' Enter`, `env -S 'A=1 npm ci'`,
 * `vitrine wake-check 'test -s out' 'Read it'`. What a shell itself is given is `shellRun`'s.
 */
export function textsOf(words: readonly string[]): string[] {
  const program = Math.min(words.length - dropLeading(words).length, MAX_WRAPPERS);
  for (let i = 0; i <= program && i < words.length; i++) {
    const word = words[i] ?? '';
    if (/^\w+=/.test(word)) continue;
    const name = nameOf(word);
    if (name === 'vitrine' && words[i + 1] === 'wake-check') {
      const line = wakeCheckLine(words.slice(i + 2));
      return line === undefined ? [] : [line];
    }
    if (name !== 'env' && !RUNS_TEXT.has(name) && !TEXT_OPTION.has(name)) continue;
    const rest = words.slice(i + 1);
    if (name === 'tmux' && !rest.some((w) => TMUX_RUNS.test(w))) return [];
    if (name === 'env') {
      const at = rest.findIndex((w) => /^(-S|--split-string)/.test(w));
      if (at < 0) continue;
      const own = (rest[at] ?? '').replace(/^(-S|--split-string=?)/, '');
      return [[own, ...rest.slice(at + 1)].join(' ').trim()];
    }
    const after = TEXT_OPTION.has(name) ? rest.findIndex((w) => /^(-c|--command)$/.test(w)) : -1;
    const option = after < 0 ? undefined : rest[after + 1];
    if (RUNS_TEXT.has(name)) return rest.filter((w) => /\s/.test(w) || w === option);
    if (option !== undefined) return [option];
  }
  return [];
}

/** A shell's name, its folder dropped. */
export const SHELL = /^(?:ba|da|k|z)?sh$/;

export interface ShellRun {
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
export function shellRun(words: readonly string[]): ShellRun | null {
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
