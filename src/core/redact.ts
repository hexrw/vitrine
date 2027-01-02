// Removes obvious secrets from text before Vitrine stores it, and trims what
// it keeps. Everything the activity index stores passes through `excerpt`.

const R = '[redacted]';

// Values that are secrets whatever surrounds them.
const TOKENS: RegExp[] = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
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

// A name that marks its value as secret: API_KEY, client_secret, X-Auth-Token...
const NAME =
  '[A-Za-z0-9_.-]*(?:secret|token|passw(?:or)?d|api[_-]?key|apikey|access[_-]?key|private[_-]?key|credentials?|signature|auth(?!or))[A-Za-z0-9_.-]*';
const VALUE = `("[^"\\n]*"|'[^'\\n]*'|[^\\s"',;&)}]+)`;

const RULES: [RegExp, string][] = [
  // Authorization: Bearer xxx, Proxy-Authorization: Basic xxx, and the like.
  [
    /\b((?:proxy-)?authorization\s*[:=]\s*)(?:(bearer|basic|token|digest)\s+)?[^\s'",;]+/gi,
    `$1$2 ${R}`,
  ],
  [/\b(bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, `$1${R}`],
  // user:password@ in URLs.
  [/\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]+@/gi, `$1${R}@`],
  // NAME=value, NAME: value, "name": "value", ?name=value.
  [new RegExp(`(["']?\\b${NAME}["']?\\s*[:=]\\s*)${VALUE}`, 'gi'), `$1${R}`],
  // Environment-style STRIPE_KEY=value.
  [new RegExp(`(\\b[A-Z][A-Z0-9_]*_KEY\\s*=\\s*)${VALUE}`, 'g'), `$1${R}`],
  // --password value, --token=value.
  [new RegExp(`(--${NAME}[= ])${VALUE}`, 'gi'), `$1${R}`],
];

export function redact(text: string): string {
  let out = text;
  for (const pattern of TOKENS) out = out.replace(pattern, R);
  for (const [pattern, replacement] of RULES) out = out.replace(pattern, replacement);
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
