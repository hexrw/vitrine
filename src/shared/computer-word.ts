// What a Vitrine calls the computer it runs on. Every sentence in the repository is written for a
// Mac; where Vitrine runs on anything else, "Mac" is said as "computer" (docs/web.md, "The word for
// this computer"). The pages get it as they are built (web/vite.config.ts), the command and the
// server as they run (src/core/say.ts). No imports: the build's config loads this file as it is.

export type ComputerWord = 'Mac' | 'computer';

/** The word for this computer: VITRINE_COMPUTER_WORD when it is one of the two, else the system's. */
export function computerWord(
  env: Readonly<Record<string, string | undefined>>,
  platform: string,
): ComputerWord {
  const named = env.VITRINE_COMPUTER_WORD;
  if (named === 'Mac' || named === 'computer') return named;
  return platform === 'darwin' ? 'Mac' : 'computer';
}

/**
 * The files of the pages whose words say "Mac" for the computer Vitrine runs on, by path: the
 * glossaries, what the pages share with the server (the settings registry, the Inbox's kinds, the
 * start options) and the few with such a sentence of their own. A new sentence belongs in a glossary;
 * tests/computer-word.test.ts fails for one in any other file.
 */
export const COMPUTER_WORD_FILES: readonly RegExp[] = [
  /\/web\/src\/lib\/glossary[^/]*\.ts$/,
  /\/src\/shared\/(?!computer-word\.ts$)[^/]+\.ts$/,
  /\/web\/src\/lib\/keep-awake\.ts$/,
  /\/web\/src\/features\/session\/(?:timeline-strip|insights\/usage-row)\.tsx$/,
];

/** A piece of a text and what takes its place. */
interface Edit {
  at: number;
  length: number;
  text: string;
}

/** "Mac" or "Macs" as a word: never in macOS or MacBook, a host (`my-Mac.local`) or a path. */
const WORD = /(?<![\w.@/\\-])Mac(s?)(?![\w@/\\]|\.\w|-(?!only\b))/g;

/** What follows "Mac" in the name of a product, which keeps its name everywhere. */
const PRODUCT = /^\s(?:mini|Studio|Pro|OS|App Store)\b/;

/** The menu that puts a Mac to sleep, a name no other system has. */
const MENU = /\bthe Apple menu\b/g;

/** A text without any of these has nothing to change. */
const NAMED = /Mac|Apple menu/;

/** Left as written: a code fence, inline code, an address, a path. */
const APART =
  /```[\s\S]*?(?:```|$)|`[^`\n]*`|\b[a-z][a-z\d+.-]*:\/\/[^\s<>"'`)\]]+|(?:~|[\w.@%+-]+)?(?:\/[\w.@%+-]+)+/gi;

/**
 * A sentence that tells the systems apart is right on each of them: one that names Linux or macOS,
 * or says what holds "on a Mac" (or off one, or for a key marked "(Mac)").
 */
const TELLS_APART = /\bLinux\b|\bmacOS\b|\b[Oo](?:n|ff) a Mac\b|\(Mac\)/;

/** Where one sentence ends and the next begins: its full stop, a blank line, a list's or table's next. */
const BREAK =
  /[.!?…]["'”’)\]*_]*\s+|\n[^\S\n]*\n|\n(?=[^\S\n]{2,}|[^\S\n]*(?:[-*+>]|#+|\d+[.)])[^\S\n])|\|/g;

/** Only marks before a word: quotes, brackets, Markdown's. The word begins its sentence. */
const ONLY_MARKS = /^[\s"'“‘([*_#>+-]*$/;

/** "the ", "your own ": the noun after it needs no "this" of its own. */
const DETERMINED =
  /\b(?:a|an|the|this|that|your|my|our|their|its|any|every|each|one|another|no)\s+(?:own\s+)?$/i;

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The words of `text` that change, in order; none inside a match of `keep`. */
function editsOf(text: string, keep?: RegExp): Edit[] {
  const apart = [...text.matchAll(APART), ...(keep ? text.matchAll(keep) : [])].map(
    (m) => [m.index, m.index + m[0].length] as const,
  );
  const edits: Edit[] = [];
  const sentence = (from: number, to: number) => {
    const said = text.slice(from, to);
    if (TELLS_APART.test(said)) return;
    const kept = (at: number) => apart.some(([start, end]) => at >= start && at < end);
    for (const m of said.matchAll(MENU)) {
      const at = from + m.index;
      if (!kept(at)) edits.push({ at, length: m[0].length, text: 'the system menu' });
    }
    for (const m of said.matchAll(WORD)) {
      const at = from + m.index;
      if (kept(at)) continue;
      const before = text.slice(from, at);
      const after = text.slice(at + m[0].length);
      const plural = m[1] === 's';
      if (!plural && PRODUCT.test(after)) continue;
      let word = plural ? 'computers' : 'computer';
      let length = m[0].length;
      // "Mac only" and "Mac-only" stand alone ("this computer only"), unless the noun has its own
      // determiner ("on the Mac only") or the pair describes the word after it ("Mac-only route").
      const alone = after.startsWith('-only')
        ? !/^-only\s+[a-z]/i.test(after)
        : /^ only\b/.test(after) && !DETERMINED.test(before);
      if (!plural && alone) {
        word = 'this computer only';
        length += ' only'.length;
      }
      edits.push({ at, length, text: ONLY_MARKS.test(before) ? capital(word) : word });
    }
  };
  let from = 0;
  for (const m of text.matchAll(BREAK)) {
    const to = m.index + m[0].length;
    sentence(from, to);
    from = to;
  }
  sentence(from, text.length);
  return edits.sort((a, b) => a.at - b.at);
}

/** `text` with the edits made, which are in order and apart from each other. */
function edited(text: string, edits: readonly Edit[]): string {
  if (edits.length === 0) return text;
  let out = '';
  let at = 0;
  for (const edit of edits) {
    out += text.slice(at, edit.at) + edit.text;
    at = edit.at + edit.length;
  }
  return out + text.slice(at);
}

/**
 * A text a person reads, with "computer" where it says "Mac"; the same text when it does not. What
 * `keep` (a global pattern) matches stays as written.
 */
export function sayComputer(text: string, keep?: RegExp): string {
  return NAMED.test(text) ? edited(text, editsOf(text, keep)) : text;
}

// ------------------------------------------------------------------ source code

/** Stands for a template's `${...}`, one for each of its characters: neither a word nor a space. */
const HOLE = '\uFFFC';

/** Words after which a slash begins a regular expression, not a division. */
const BEFORE_REGEX = new Set(
  'return typeof case in of delete void instanceof new throw do else yield await'.split(' '),
);

/** Whether a slash after this token begins a regular expression ('' is the start of the code). */
const regexAfter = (token: string) =>
  token === '' ||
  token === '=>' ||
  BEFORE_REGEX.has(token) ||
  (token.length === 1 && '(,=:[!&|?{;+-*%~^'.includes(token));

/** The position after the string that opens at `at`; null when its line ends first (JSX text). */
function stringEnd(code: string, at: number): number | null {
  const quote = code.charAt(at);
  for (let i = at + 1; i < code.length; i++) {
    const ch = code.charAt(i);
    if (ch === '\\') i++;
    else if (ch === quote) return i + 1;
    else if (ch === '\n') return null;
  }
  return null;
}

/** The position after the regular expression that opens at `at`; null when its line ends first. */
function regexEnd(code: string, at: number): number | null {
  let inClass = false;
  for (let i = at + 1; i < code.length; i++) {
    const ch = code.charAt(i);
    if (ch === '\\') i++;
    else if (ch === '\n') return null;
    else if (ch === '[') inClass = true;
    else if (ch === ']') inClass = false;
    else if (ch === '/' && !inClass) return i + 1;
  }
  return null;
}

/** What an escape sequence stands for: a line break stays one, any other blank is a space. */
function unescaped(seq: string): string {
  const kind = seq.charAt(1);
  if (kind === 'n') return '\n';
  if ('trbfv0\n'.includes(kind)) return ' ';
  const hex = /^\\(?:u\{([\da-f]+)\}|u([\da-f]{4})|x([\da-f]{2}))$/i.exec(seq);
  const digits = hex?.[1] ?? hex?.[2] ?? hex?.[3];
  return digits ? String.fromCodePoint(Number.parseInt(digits, 16)) : kind;
}

/**
 * The edits of a literal's text between `from` and `to`: judged as the text a person reads, with its
 * escapes undone and its `${...}` blanked, each at its own length so that positions stay the code's.
 */
function literalEdits(
  code: string,
  from: number,
  to: number,
  holes: readonly (readonly [number, number])[],
): Edit[] {
  let text = '';
  let at = from;
  for (const [start, end] of holes) {
    text += code.slice(at, start) + HOLE.repeat(end - start);
    at = end;
  }
  text += code.slice(at, to);
  if (!NAMED.test(text)) return [];
  const read = text.replace(/\\(?:u\{[\da-f]{1,6}\}|u[\da-f]{4}|x[\da-f]{2}|[\s\S])/gi, (seq) =>
    unescaped(seq).padStart(seq.length, ' '),
  );
  return editsOf(read).map((edit) => ({ ...edit, at: edit.at + from }));
}

/**
 * Reads code from `from`, to its end or (inside a template's `${`) to the brace that closes it,
 * and adds the edits of its literals. Returns the position after what it read.
 */
function scan(code: string, from: number, inTemplate: boolean, edits: Edit[]): number {
  const space = /\s+/y;
  const name = /[\w$]+/y;
  let i = from;
  let depth = 0;
  /** The last token: a word, a punctuation mark, or `literal` for a string, template or regex. */
  let last = '';
  const taken = (pattern: RegExp): string | null => {
    pattern.lastIndex = i;
    return pattern.exec(code)?.[0] ?? null;
  };
  while (i < code.length) {
    const blank = taken(space);
    if (blank !== null) {
      i += blank.length;
      continue;
    }
    const ch = code.charAt(i);
    const next = code.charAt(i + 1);
    if (ch === '/' && next === '/') {
      const end = code.indexOf('\n', i);
      i = end < 0 ? code.length : end;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = code.indexOf('*/', i + 2);
      i = end < 0 ? code.length : end + 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      // Straight after a letter it is an apostrophe in a page's markup, never the start of a string.
      const end = /\w/.test(code.charAt(i - 1)) ? null : stringEnd(code, i);
      if (end !== null) {
        // A quoted key, a case and a module's name are names, not words a person reads.
        const key = (last === '{' || last === ',') && /^\s*:/.test(code.slice(end, end + 80));
        const named = key || last === 'case' || last === 'from' || last === 'import';
        if (!named) edits.push(...literalEdits(code, i + 1, end - 1, []));
        i = end;
        last = 'literal';
        continue;
      }
    } else if (ch === '`') {
      const holes: [number, number][] = [];
      const inner: Edit[] = [];
      let end = i + 1;
      while (end < code.length && code.charAt(end) !== '`') {
        if (code.charAt(end) === '\\') end += 2;
        else if (code.startsWith('${', end)) {
          const start = end;
          end = scan(code, start + 2, true, inner);
          holes.push([start, end]);
        } else end++;
      }
      end = Math.min(end, code.length);
      edits.push(...literalEdits(code, i + 1, end, holes), ...inner);
      i = end + 1;
      last = 'literal';
      continue;
    } else if (ch === '/' && regexAfter(last)) {
      const end = regexEnd(code, i);
      if (end !== null) {
        i = end;
        last = 'literal';
        continue;
      }
    }
    const word = taken(name);
    if (word !== null) {
      i += word.length;
      last = word;
      continue;
    }
    if (inTemplate) {
      if (ch === '{') depth++;
      else if (ch === '}') {
        if (depth === 0) return i + 1;
        depth--;
      }
    }
    i++;
    // An arrow is one token: a regular expression may follow it, and none follows a tag's `>`.
    last = ch === '>' && last === '=' ? '=>' : ch;
  }
  return i;
}

/**
 * A TypeScript file with `sayComputer` applied to the text of its string and template literals.
 * Names, keys, comments and regular expressions stay as they are; so does a file without the word.
 */
export function sayComputerInSource(code: string): string {
  if (!NAMED.test(code)) return code;
  const edits: Edit[] = [];
  scan(code, 0, false, edits);
  return edited(
    code,
    edits.sort((a, b) => a.at - b.at),
  );
}
