// How a POSIX shell (sh, bash, zsh) reads one command line, as far as the heavy slot needs it
// (`slot-config.ts`): the simple commands it runs, each as the words the shell hands the program
// (quotes removed, redirections left out), with the text a here-document or here-string feeds to
// its input. Commands inside `$(...)` and backticks are simple commands of their own, wherever the
// substitution stands (in a word, in double quotes, in an unquoted here-document's body). Kept
// free of imports: the slot's hook loads it on every shell command.

/** One simple command: its words, and what here-documents and here-strings feed to its input. */
export interface SimpleCommand {
  words: string[];
  input: string[];
}

/** What a command substitution leaves in a word: its output, unknown when the line is read. */
export const SUBSTITUTED = '$_';

/** Substitutions nested deeper than this are skipped over, their commands not read. */
const MAX_DEPTH = 8;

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

/** The simple commands of a shell line, in the order the shell meets them. */
export function simpleCommands(line: string): SimpleCommand[] {
  const out: SimpleCommand[] = [];
  new Reader(line, 0, out).read(0, false);
  return out;
}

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

/** Past the `$(...)` (or `<(...)`, `>(...)`) that starts at `at`; its commands go to `out`. */
function substitution(src: string, at: number, depth: number, out: SimpleCommand[]): number {
  // `$((...))` is arithmetic: no command in it.
  if (src.startsWith('$((', at) || depth >= MAX_DEPTH) return pastParens(src, at);
  return new Reader(src, depth + 1, out).read(at + 2, true);
}

/** Past the backtick substitution that starts at `at`; its commands go to `out`. */
function backticks(src: string, at: number, depth: number, out: SimpleCommand[]): number {
  let end = at + 1;
  while (end < src.length && src.charAt(end) !== '`') end += src.charAt(end) === '\\' ? 2 : 1;
  // Inside backticks a backslash quotes only `, $ and \.
  const inner = src.slice(at + 1, end).replace(/\\([`$\\])/g, '$1');
  if (depth < MAX_DEPTH) new Reader(inner, depth + 1, out).read(0, false);
  return Math.min(end + 1, src.length);
}

/**
 * Text the shell expands but does not split into words: inside double quotes (`quote`: up to
 * the closing `"`) or an unquoted here-document's body. Only `$(...)` and backticks run there;
 * their commands go to `out` and their output stands as SUBSTITUTED. Gives the text and where it
 * ended.
 */
function expand(
  src: string,
  at: number,
  quote: boolean,
  depth: number,
  out: SimpleCommand[],
): [string, number] {
  // A backslash quotes these and is dropped; before anything else it stays as it is.
  const escapes = quote ? '$`"\\\n' : '$`\\\n';
  let text = '';
  let i = at;
  while (i < src.length) {
    const ch = src.charAt(i);
    const after = src.charAt(i + 1);
    if (quote && ch === '"') return [text, i + 1];
    if (ch === '\\' && after !== '' && escapes.includes(after)) {
      if (after !== '\n') text += after;
      i += 2;
    } else if (ch === '$' && after === '(') {
      i = substitution(src, i, depth, out);
      text += SUBSTITUTED;
    } else if (ch === '`') {
      i = backticks(src, i, depth, out);
      text += SUBSTITUTED;
    } else {
      text += ch;
      i++;
    }
  }
  return [text, i];
}

/** Reads one level of a line: the top, or the inside of one `$(...)`. */
class Reader {
  private words: string[] = [];
  private input: string[] = [];
  /** The word being read; null between words. */
  private word: string | null = null;
  private quoted = false;
  private next: Next = 'word';
  /** Here-documents whose bodies start after the next newline. */
  private pending: HereDoc[] = [];

  constructor(
    private readonly src: string,
    private readonly depth: number,
    private readonly out: SimpleCommand[],
  ) {}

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
        if (after !== '\n') this.add(after, true);
        i += 2;
      } else if (ch === "'") {
        // Single quotes: everything up to the next one is data.
        let end = src.indexOf("'", i + 1);
        if (end < 0) end = src.length;
        this.add(src.slice(i + 1, end), true);
        i = end + 1;
      } else if (ch === '"') {
        const [text, end] = expand(src, i + 1, true, this.depth, this.out);
        this.add(text, true);
        i = end;
      } else if (ch === '`') {
        i = backticks(src, i, this.depth, this.out);
        this.add(SUBSTITUTED);
      } else if (ch === '$' && after === '(') {
        i = substitution(src, i, this.depth, this.out);
        this.add(SUBSTITUTED);
      } else if (ch === '$' && (after === "'" || after === '"')) {
        i++; // $'...' and $"...": quoted text
      } else if (ch === '#' && this.word === null) {
        // A comment, to the end of the line.
        const end = src.indexOf('\n', i);
        i = end < 0 ? src.length : end;
      } else if (ch === '<' || ch === '>' || (ch === '&' && after === '>')) {
        i = this.redirection(i);
      } else if (ch === ';' || ch === '&' || ch === '|') {
        this.endCommand();
        i += after === ch || (ch === '|' && after === '&') ? 2 : 1;
      } else if (ch === '(') {
        this.endCommand();
        parens++;
        i++;
      } else if (ch === ')') {
        this.endCommand();
        i++;
        if (parens > 0) parens--;
        else if (closes) return i;
      } else {
        this.add(ch);
        i++;
      }
    }
    this.endCommand();
    return src.length;
  }

  private add(text: string, quoted = false): void {
    this.word = (this.word ?? '') + text;
    if (quoted) this.quoted = true;
  }

  private endWord(): void {
    const word = this.word;
    if (word === null) return;
    if (this.next === 'heredoc' || this.next === 'heredoc-tabs') {
      const tabs = this.next === 'heredoc-tabs';
      this.pending.push({ delimiter: word, quoted: this.quoted, tabs, input: this.input });
    } else if (this.next === 'herestring') {
      this.input.push(word);
    } else if (this.next === 'word') {
      this.words.push(word);
    } // a redirection's file is not a word of the command
    this.word = null;
    this.quoted = false;
    this.next = 'word';
  }

  private endCommand(): void {
    this.endWord();
    this.next = 'word';
    if (this.words.length > 0) this.out.push({ words: this.words, input: this.input });
    this.words = [];
    this.input = [];
  }

  /** A redirection at `at`: `<<` starts a here-document, `<(...)` runs commands. Gives its end. */
  private redirection(at: number): number {
    const src = this.src;
    // Digits right before it name the descriptor it redirects (`2>&1`): not a word either.
    if (this.word !== null && !this.quoted && /^\d+$/.test(this.word)) this.word = null;
    else this.endWord();
    if (src.charAt(at) !== '&' && src.charAt(at + 1) === '(') {
      const end = substitution(src, at, this.depth, this.out);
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
      if (!doc.quoted) expand(body, 0, false, this.depth, this.out);
      doc.input.push(body);
    }
    this.pending = [];
    return Math.min(i, src.length);
  }
}
