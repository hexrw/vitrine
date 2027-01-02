// Removes obvious secrets from text before Vitrine stores it, and trims what
// it keeps. Everything the activity index stores passes through `excerpt`.

const R = '[redacted]';

// Values that are secrets whatever surrounds them.
const TOKENS: RegExp[] = [
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g,
  /\bglpat-[A-Za-z0-9_-]{16,}/g,
  /\bsk-(?:ant-|proj-|live-)?[A-Za-z0-9_-]{16,}/g,
  /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/g,
  /\bAIza[0-9A-Za-z_-]{35}/g,
  /\bnpm_[A-Za-z0-9]{36}\b/g,
  // Atlassian API tokens (Jira, Confluence).
  /\bAT[AC]TT[A-Za-z0-9_=-]{20,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
];

const PRIVATE_KEY =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----([\s\S]*?)(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g;
/** What no key has in it: a shell line goes on there, and only the key's own lines are hidden. */
const NO_KEY = /[;&|`<>]|\$[({]/;
const KEY_LINE = /[A-Za-z0-9+/=]{40,}/g;

// A name that marks its value as secret: API_KEY, client_secret, X-Auth-Token...
const NAME =
  '[A-Za-z0-9_.-]*(?:secret|token|passw(?:or)?d|api[_-]?key|apikey|access[_-]?key|private[_-]?key|credentials?|signature|auth(?!or))[A-Za-z0-9_.-]*';
const VALUE = `("[^"\\n]*"|'[^'\\n]*'|[^\\s"',;&)}]+)`;

// What marks a value as secret, a word it may start with, the value; then what stands behind it.
const RULES: [RegExp, string][] = [
  // Authorization: Bearer xxx, Proxy-Authorization: Basic xxx, and the like.
  [/\b((?:proxy-)?authorization\s*[:=]\s*)((?:bearer|basic|token|digest)\s+)?([^\s'",;]+)/gi, ''],
  [/\b(bearer)(\s+)([A-Za-z0-9._~+/=-]{8,})/gi, ''],
  // user:password@ in URLs.
  [/\b([a-z][a-z0-9+.-]*:\/\/)([^\s:/@]+:)([^\s@/]+)@/gi, '@'],
  // NAME=value, NAME: value, "name": "value", ?name=value.
  [new RegExp(`(["']?\\b${NAME}["']?\\s*[:=]\\s*)()${VALUE}`, 'gi'), ''],
  // Environment-style STRIPE_KEY=value.
  [new RegExp(`(\\b[A-Z][A-Z0-9_]*_KEY\\s*=\\s*)()${VALUE}`, 'g'), ''],
  // --password value, --token=value.
  [new RegExp(`(--${NAME}[= ])()${VALUE}`, 'gi'), ''],
];

/** Commands in values of commands are looked into this deep. */
const MAX_DEPTH = 4;

/** Where the last `)` and the last backtick of a text are. */
type Marks = Record<')' | '`', number>;
const marksOf = (text: string): Marks => ({
  ')': text.lastIndexOf(')'),
  '`': text.lastIndexOf('`'),
});

/**
 * Where the command that starts at `at` in a value ends, or -1 when it is none: nothing closes it,
 * in the value or, for one that ends at a space or a quote while its command goes on, `later`.
 */
function commandEnd(value: string, at: number, closes: Marks, later: Marks): number {
  const mark = value.charAt(at) === '`' ? '`' : ')';
  const whole = value.startsWith("'");
  if (closes[mark] <= at && (whole || later[mark] < 0 || at + 1 === value.length)) return -1;
  if (mark === '`') return closes[mark] > at ? value.indexOf(mark, at + 1) + 1 : value.length;
  let level = 0;
  for (let i = at + 1; i < value.length; i++) {
    const ch = value.charAt(i);
    if (ch === '(') level++;
    else if (ch === mark && --level === 0) return i + 1;
  }
  return value.length;
}

/**
 * A secret value, hidden; but for the commands a shell runs to make it (`$(...)`, backticks,
 * `<(...)`). Those are shown, so that whoever is asked to allow a line sees all it runs, and what is
 * secret in them is hidden in its turn. `ticks`: whether backticks stand for a command here.
 */
function hidden(value: string, ticks: boolean, later: Marks, depth: number): string {
  const quote = /^["']/.exec(value)?.[0] ?? '';
  const starts = quote ? /\$\(|`/g : /[$<>]\(|`/g;
  const inner = quote ? value.length - 1 : value.length;
  const closes = marksOf(value);
  let out = '';
  let from = quote.length;
  for (let found = starts.exec(value); found; found = starts.exec(value)) {
    const at = found.index;
    if (found[0] === '`' && !ticks) continue;
    const end = Math.min(commandEnd(value, at, closes, later), inner);
    if (end < 0) continue;
    const command = value.slice(at, end);
    out += at > from ? R : '';
    out += depth < MAX_DEPTH ? hideValues(command, depth + 1) : command;
    from = end;
    starts.lastIndex = end;
  }
  return out === '' ? R : `${quote}${out}${from < inner ? R : ''}${quote}`;
}

function hideValues(text: string, depth = 0): string {
  let out = text;
  for (const [pattern, tail] of RULES) {
    const all = out;
    const last = marksOf(all);
    out = all.replace(
      pattern,
      (whole: string, before: string, word: string | undefined, value: string, at: number) => {
        const end = at + whole.length;
        const later: Marks = {
          ')': last[')'] < end ? -1 : last[')'],
          '`': last['`'] < end ? -1 : last['`'],
        };
        // `password: `hunter2`` is a word in a text; a shell has it in double quotes.
        const spoken = /:\s*$/.test(before);
        const ticks = !spoken || before.startsWith('"') || all.charAt(at - 1) === '"';
        return `${before}${word ?? ''}${hidden(value, ticks, later, depth)}${tail}`;
      },
    );
  }
  return out;
}

export function redact(text: string): string {
  let out = text.replace(PRIVATE_KEY, (whole: string, body: string) =>
    NO_KEY.test(body) ? whole.replace(KEY_LINE, R) : R,
  );
  for (const pattern of TOKENS) out = out.replace(pattern, R);
  out = hideValues(out);
  return out.replace(/ {2}\[redacted\]/g, ` ${R}`).replace(/\[redacted\](?:\s*\[redacted\])+/g, R);
}

/** Line ends, control characters, and those that hide, turn text around or draw nothing. */
export const UNSEEN = /[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/u;

/** On one line, without what would turn the rest of it around. */
export const oneLine = (text: string): string =>
  text.replace(/[\s\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim();

/**
 * Whether the words `shown` are all of `text`, which a button that allows it needs: nothing was cut,
 * folded or left out, and nothing is in it that nobody sees.
 */
export const isWhole = (text: string, shown: string): boolean =>
  shown === text && !UNSEEN.test(text) && !text.includes(R);

/** Cuts text to `max` characters, on a word boundary when one is near, adding an ellipsis. */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${space > max * 0.8 ? cut.slice(0, space) : cut}…`;
}

/**
 * What the index stores of a piece of text: redacted, trimmed and clipped to
 * `max` characters. Whitespace runs collapse to one space unless `keepLines`.
 */
export function excerpt(text: string, max: number, { keepLines = false } = {}): string {
  // Redact a little more than is kept, so a secret cut at the edge is still caught.
  const head = text.length > max * 2 + 512 ? text.slice(0, max * 2 + 512) : text;
  const body = keepLines
    ? head.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n')
    : head.replace(/\s+/g, ' ');
  return clip(redact(body).trim(), max);
}
