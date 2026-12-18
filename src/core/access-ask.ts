// The check as a session asks the owner (docs/access.md, "When a session asks"): whether what it
// asks reads like a missing login, password, code, token, account, app or tool; the searches it
// made, read back from the vault's record; what Vitrine decides; and the lines the session and
// the owner read. Pure: src/cli/ask-check.ts runs the search and reads the store.
import type { AccessHit, AccessVaultState } from '../shared/types.ts';
import { ACCESS_HINT_WORDS, accessTokens, accessWords } from './access.ts';
import { RICH_LIMITS } from './question-rich.ts';

/** How long a session's own search counts for `--looked`, and a turned-back ask for the next. */
export const ASK_WINDOW_MS = 30 * 60_000;

/** What is being asked: a question for the owner, or an action item asking them to provide. */
export type AskFrom = 'question' | 'action';

// ------------------------------------------------------------------- reads like

/** Kind words too common elsewhere to count alone ("the user", "log errors", "the code"). */
const LOOSE = new Set([
  'log',
  'sign',
  'pass',
  'user',
  'code',
  'codes',
  'key',
  'keys',
  'api',
  'auth',
]);

/** Words naming what a session may lack: the kind words of `vitrine access`, and these. */
// biome-ignore format: a list
const NAMES = new Set([
  ...ACCESS_HINT_WORDS.filter((w) => !LOOSE.has(w)),
  'access', 'permission', 'permissions', 'credential', 'credentials', 'invite', 'invites',
  'invited', 'invitation', 'tool', 'tools', 'app', 'apps', 'secrets',
]);

/** Two words that name one together. */
// biome-ignore format: a list
const PAIRS = new Set([
  'api key', 'api keys', 'api token', 'ssh key', 'access key', 'deploy key', 'secret key',
  'license key', 'sign in', 'sign up', 'log in', 'user name',
]);

/** A code of these kinds names a missing one by itself ("the e-mail code", "a 2FA code"). */
// biome-ignore format: a list
const CODE_KINDS = new Set([
  '2fa', 'mfa', 'otp', 'totp', 'mail', 'email', 'sms', 'verification', 'security', 'login',
  'time', 'confirmation', 'auth', 'backup', 'recovery', 'authenticator',
]);

/** Installing names a missing tool by itself. */
const INSTALL = new Set(['install', 'installs', 'installed', 'installing']);

/** Before the word, in the same sentence: someone needs, lacks or asks for it. */
// biome-ignore format: a list
const BEFORE = new Set([
  'need', 'needs', 'require', 'requires', 'have', 'has', 'give', 'grant', 'provide', 'share',
  'send', 'get', 'lack', 'lacks', 'without', 'no', 'cannot', 'unable', 'missing', 'request',
]);

/** After the word, in the same sentence: it does not work or is not there. */
// biome-ignore format: a list
const AFTER = new Set([
  'expired', 'expires', 'invalid', 'denied', 'locked', 'missing', 'revoked', 'rejected', 'needed',
  'required',
]);

/** Whether the words before position `i` ask for or lack something. */
function asksBefore(w: readonly string[], i: number): boolean {
  for (let j = 0; j < i; j++) {
    const word = w[j] ?? '';
    const next = w[j + 1] ?? '';
    if (BEFORE.has(word)) return true;
    // "can't", "couldn't": split at the apostrophe.
    if (word === 't' && (w[j - 1] === 'can' || w[j - 1] === 'couldn')) return true;
    // "what is the password", "where's the token"
    if ((word === 'what' || word === 'where') && ['is', 's', 'are'].includes(next)) return true;
  }
  return false;
}

/**
 * Whether a text reads like a login, a password, a code, a token, an account, an app or a tool
 * being missing: a word naming one (`vitrine access`'s kind words, "access", "permission",
 * "credentials", "invite", "api key", "tool"...), with, in the same sentence, a word before it
 * that needs, lacks or asks for it ("I need", "do you have", "please share", "what is") or one
 * after it that says it fails ("expired", "denied"). Installing, and a code of a kind ("the
 * e-mail code"), read so alone. `asking`: the text asks the owner to provide something (an
 * action item of kind provide), so a word naming one is enough, even a loose one ("the code").
 */
export function readsLikeMissing(text: string, opts: { asking?: boolean } = {}): boolean {
  for (const sentence of text.split(/[.?!;:\n]+/)) {
    const w = accessTokens(sentence);
    for (let i = 0; i < w.length; i++) {
      const word = w[i] ?? '';
      const prev = w[i - 1] ?? '';
      if (INSTALL.has(word)) return true;
      if ((word === 'code' || word === 'codes') && CODE_KINDS.has(prev)) return true;
      const named = NAMES.has(word) || PAIRS.has(`${prev} ${word}`);
      if (opts.asking && (named || LOOSE.has(word))) return true;
      if (!named) continue;
      if (asksBefore(w, i) || w.slice(i + 1).some((x) => AFTER.has(x))) return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------- past searches

/** A search in the vault's record, as the check reads it back. */
export interface PastLookup {
  at: number;
  /** `command`: the session ran `vitrine access`; else Vitrine looked as it asked. */
  from: 'command' | AskFrom;
  /** The words searched, as recorded. */
  words: string;
  /** How many things it found (partial matches too); 0 for nothing. */
  found: number;
}

const LOOKUP =
  /^access(?: from (a question|an action item))? "(.*)": (?:(\d+) (?:found|partial matches)|nothing found)/s;

/** A record line of act `access` read back; null when it is not one. */
export function pastLookup(detail: string | null | undefined, at: number): PastLookup | null {
  const m = LOOKUP.exec(detail ?? '');
  if (!m) return null;
  return {
    at,
    from: m[1] === 'a question' ? 'question' : m[1] ? 'action' : 'command',
    words: m[2] ?? '',
    found: Number(m[3] ?? 0),
  };
}

/**
 * Whether two asks are the same or nearly: at least three quarters of the shorter one's words
 * (filler dropped, plurals as their stem) are in the other, and at least two (one when either
 * has a single word). A session that adds why the things found do not fit still asks the same.
 */
export function nearlySame(a: string, b: string): boolean {
  const x = new Set(accessWords(a));
  const y = new Set(accessWords(b));
  const shorter = Math.min(x.size, y.size);
  if (shorter === 0) return false;
  const common = [...x].filter((w) => y.has(w)).length;
  return common >= Math.min(2, shorter) && common >= 0.75 * shorter;
}

// --------------------------------------------------------------------- verdict

/** What the search of `vitrine access` found for the ask. */
export interface AskSearch {
  hits: readonly AccessHit[];
  vault: { state: AccessVaultState | 'not-searched' };
  /** Why the server did not answer; null when it did. */
  server: string | null;
}

/**
 * Turned back (not recorded), or recorded with a line for the owner (null: none); `past`: it goes
 * past things Vitrine found.
 */
export type AskVerdict = { pass: false } | { pass: true; line: string | null; past: boolean };

export const ASK_LINE_NOTHING = 'Vitrine was searched: nothing matches.';
export const ASK_LINE_LOCKED = 'The vault is locked: it was not searched.';
export const ASK_LINE_UNREADABLE = 'The vault could not be read: it was not searched.';

const things = (n: number) => (n === 1 ? '1 thing' : `${n} things`);

/** The owner's line when the session asks past what Vitrine found: names only, never a value. */
export function foundLine(hits: readonly AccessHit[]): string {
  return (
    `Vitrine found ${things(hits.length)} that might cover this; the session says ` +
    `${hits.length === 1 ? 'it does' : 'they do'} not: ${hits.map((h) => h.name).join(', ')}.`
  );
}

/**
 * What Vitrine does with an ask that reads like a missing login or tool. The server not
 * reached, the vault off, locked or unreadable: recorded (locked and unreadable say so to the
 * owner). Nothing found: recorded, saying Vitrine was searched. Things found: turned back, unless
 * the session asks again (`again`: a nearly same ask was turned back in the window) or already
 * searched (`looked`): then recorded, naming them.
 */
export function askVerdict(s: AskSearch, past: { again: boolean; looked: boolean }): AskVerdict {
  const through = (line: string | null) => ({ pass: true as const, line, past: false });
  if (s.server !== null) return through(null);
  if (s.vault.state === 'locked') return through(ASK_LINE_LOCKED);
  if (s.vault.state === 'unreadable') return through(ASK_LINE_UNREADABLE);
  if (s.vault.state === 'off') return through(null);
  if (s.hits.length === 0) return through(ASK_LINE_NOTHING);
  if (past.again || past.looked) return { pass: true, line: foundLine(s.hits), past: true };
  return { pass: false };
}

/** A question's detail with the owner's line after it, the detail shortened if both do not fit. */
export function withAskLine(
  detail: string | null | undefined,
  line: string | null,
  max = RICH_LIMITS.detail,
): string | null {
  const before = (detail ?? '').trimEnd();
  if (!line) return detail ?? null;
  if (!before) return line;
  const room = max - line.length - 2;
  const kept =
    before.length > room ? `${before.slice(0, Math.max(0, room - 1)).trimEnd()}…` : before;
  return `${kept}\n\n${line}`;
}

/** The first line of the answer when an ask is turned back. */
export function turnedBackHead(from: AskFrom, words: string, n: number): string {
  const clipped = words.length > 120 ? `${words.slice(0, 119).trimEnd()}…` : words;
  return (
    `${from === 'question' ? 'Not asked' : 'Not recorded'} yet: Vitrine has ${things(n)} that may ` +
    `cover "${clipped}". Use ${n === 1 ? 'it' : 'them'}:`
  );
}

/** The last line of the answer when an ask is turned back. */
export function turnedBackTail(from: AskFrom): string {
  return from === 'question'
    ? 'If none of them is what you need, ask again and say so: the question then goes to the ' +
        'owner, with a line naming what Vitrine found.'
    : 'If none of them is what you need, record the item again and say so: it then goes to the ' +
        'owner, with a line naming what Vitrine found.';
}

/** Said when `--looked` (or the tool's `looked`) was given without a search to show for it. */
export const lookedNotFound = (flag: string): string =>
  `${flag} was given, but this session ran no vitrine access in the last 30 minutes.`;

/** Said to the session when its ask goes past what Vitrine found. */
export function passedPast(hits: readonly AccessHit[]): string {
  return (
    `Vitrine found ${things(hits.length)} that might cover this (${hits.map((h) => h.name).join(', ')}); ` +
    `the owner is told you say ${hits.length === 1 ? 'it does' : 'they do'} not.`
  );
}
