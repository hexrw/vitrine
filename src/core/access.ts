// `vitrine access` (docs/access.md): does Vitrine have what a session needs? The words asked, how a
// thing found is matched and ranked, and the rule every agent Vitrine reaches is given. Pure: the
// server's sources (src/server/access-routes.ts) and the command's own (src/cli/access.ts) score
// here, so both rank alike.
import type { AccessHit, AccessKind } from '../shared/types.ts';

/**
 * The rule, word for word wherever code builds a prompt (the master agent, the helper, a routine's
 * session), so the wording cannot drift. instructions.md and the vitrine-ask skill say the same.
 */
export const ACCESS_RULE =
  'Before you stop, wait, ask the owner or report that you are blocked because a login, a ' +
  'password, a 2FA or e-mail code, a token, an account, an app or a tool is missing, run ' +
  '`vitrine access "<what you need>"` and use what it finds; say something is missing only ' +
  'after that command says Vitrine does not have it, and say in your question that you looked.';

/** At most this many things are shown, the best first. */
export const ACCESS_LIMIT = 12;
/** The longest words asked that are kept, in the record and in a request. */
export const ACCESS_TEXT_MAX = 200;

/** A kind of thing asked for: a word naming it lifts the things that give it. */
export type AccessHint = 'login' | 'code' | 'token';

// biome-ignore format: a list
const STOP = new Set([
  'a', 'an', 'the', 'for', 'to', 'of', 'in', 'on', 'at', 'by', 'as', 'from', 'with', 'and', 'or',
  'my', 'me', 'i', 'we', 'our', 'you', 'your', 'need', 'needs', 'want', 'some', 'any', 'is', 'it',
  'this', 'that', 'please', 'get', 'use', 'using', 'access', 'vitrine', 'have', 'has', 'do',
]);

// biome-ignore format: a list
const HINTS: Record<AccessHint, readonly string[]> = {
  login: [
    'login', 'logins', 'log', 'signin', 'sign', 'password', 'passwords', 'passwd', 'pass',
    'credential', 'credentials', 'creds', 'account', 'accounts', 'user', 'username',
  ],
  code: ['2fa', 'mfa', 'otp', 'totp', 'code', 'codes', 'authenticator', 'verification'],
  token: ['token', 'tokens', 'pat', 'api', 'key', 'keys', 'apikey', 'auth', 'secret'],
};

const hintOf = (word: string): AccessHint | null =>
  (Object.keys(HINTS) as AccessHint[]).find((h) => HINTS[h].includes(word)) ?? null;

/** What was asked, read once: its words (without filler) and the kinds of thing they name. */
export interface AccessQuery {
  text: string;
  words: string[];
  hints: Set<AccessHint>;
  /** Every word names a kind of thing ("login", "2fa code"): the kind alone finds. */
  onlyHints: boolean;
}

const tokens = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

export function accessQuery(text: string): AccessQuery {
  const clipped = text.replace(/\s+/g, ' ').trim().slice(0, ACCESS_TEXT_MAX);
  const words = [...new Set(tokens(clipped).filter((w) => !STOP.has(w)))];
  const hints = new Set<AccessHint>();
  for (const w of words) {
    const h = hintOf(w);
    if (h) hints.add(h);
  }
  return {
    text: clipped,
    words,
    hints,
    onlyHints: words.length > 0 && words.every((w) => hintOf(w) !== null),
  };
}

/** What a thing is matched on. */
export interface AccessHaystack {
  /** Its name: a word found here counts most. */
  name: string;
  /** Sites, hosts, user names, a provider: a word found here counts next. */
  keys?: readonly (string | null | undefined)[];
  /** A description: only a word that does not merely name a kind counts here. */
  text?: string | null;
  /** The kinds of thing it gives. */
  gives?: readonly AccessHint[];
}

/** A word of three letters or more is found inside a longer one; a shorter one only whole. */
function holds(text: string, word: string): boolean {
  const lower = text.toLowerCase();
  if (word.length < 3) return tokens(lower).includes(word);
  if (lower.includes(word)) return true;
  return word.length > 3 && word.endsWith('s') && lower.includes(word.slice(0, -1));
}

/** How well a thing fits: 3 a word in its name, 2 in its keys, 1 in its text, 1 a kind it gives. */
export function accessScore(q: AccessQuery, h: AccessHaystack): number {
  const keys = (h.keys ?? []).filter((k): k is string => !!k).join(' ');
  let matched = 0;
  for (const w of q.words) {
    if (holds(h.name, w)) matched += 3;
    else if (keys && holds(keys, w)) matched += 2;
    else if (h.text && hintOf(w) === null && holds(h.text, w)) matched += 1;
  }
  const lift = (h.gives ?? []).filter((g) => q.hints.has(g)).length;
  if (matched > 0) return matched + lift;
  return q.onlyHints ? lift : 0;
}

const KIND_ORDER: readonly AccessKind[] = ['vault', 'connection', 'tool', 'command', 'skill'];

/**
 * The best first, at most `limit`; one that fits far worse than the best (under a third of its
 * score) is left out, so a strong answer is not buried under words that merely occur somewhere.
 */
export function rankAccess(hits: readonly AccessHit[], limit = ACCESS_LIMIT): AccessHit[] {
  const fit = hits.filter((h) => h.score > 0);
  const top = Math.max(0, ...fit.map((h) => h.score));
  return fit
    .filter((h) => h.score * 3 >= top)
    .sort(
      (a, b) =>
        b.score - a.score ||
        KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
        a.name.localeCompare(b.name),
    )
    .slice(0, limit);
}

/** A value for a shell command line, in double quotes. */
export const shellQuote = (value: string): string => `"${value.replace(/(["\\$`])/g, '\\$1')}"`;

/** A line at most `max` characters long. */
export const clipLine = (text: string, max: number): string => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};
