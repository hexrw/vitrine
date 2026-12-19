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

/**
 * A kind of thing asked for: a word naming it lifts the things that give it. `mail`: a mail, or
 * what one carries ("the confirmation mail", "the sign-in link", "a password reset"), which a
 * mailbox gives (docs/mail.md).
 */
export type AccessHint = 'login' | 'code' | 'token' | 'mail';

// biome-ignore format: a list
const STOP = new Set([
  'a', 'an', 'the', 'for', 'to', 'of', 'in', 'on', 'at', 'by', 'as', 'from', 'with', 'and', 'or',
  'my', 'me', 'i', 'we', 'our', 'you', 'your', 'need', 'needs', 'want', 'some', 'any', 'is', 'it',
  'this', 'that', 'please', 'get', 'use', 'using', 'access', 'vitrine', 'have', 'has', 'do',
  // English filler: never what decides which thing fits.
  'nothing', 'like', 'something', 'anything', 'everything', 'thing', 'things', 'stuff', 'how',
  'can', 'cannot', 'where', 'there', 'here', 'find', 'found', 'look', 'looking', 'missing', 'lack',
  'without', 'help', 'should', 'would', 'could', 'will', 'shall', 'may', 'might', 'must', 'into',
  'onto', 'not', 'no', 'yes', 'what', 'which', 'who', 'whom', 'when', 'why', 'be', 'been', 'am',
  'are', 'was', 'were', 'does', 'did', 'done', 'so', 'then', 'than', 'too', 'very', 'just', 'also',
  'only', 'still', 'again', 'now', 'ok', 'okay', 'way', 'able', 'unable', 'try', 'tried', 'let',
  'give', 'make', 'show', 'tell', 'know', 'see', 'say', 'they', 'them', 'their', 'he', 'she',
  'his', 'her', 'its', 'us', 'all', 'each', 'every', 'about', 'if', 'but', 'else', 'one', 'more',
  'same', 'own', 'thanks', 'owner', 'got', 'had', 'having', 'needed', 'wanted', 'wants', 'up',
  'out', 'don', 't', 's', 'd', 'm', 're', 've', 'll', 'provide', 'send', 'share', 'grant',
  'request',
]);

// biome-ignore format: a list
const HINTS: Record<AccessHint, readonly string[]> = {
  login: [
    'login', 'logins', 'log', 'signin', 'sign', 'password', 'passwords', 'passwd', 'pass',
    'credential', 'credentials', 'creds', 'account', 'accounts', 'user', 'username',
  ],
  code: ['2fa', 'mfa', 'otp', 'totp', 'code', 'codes', 'authenticator', 'verification'],
  token: ['token', 'tokens', 'pat', 'api', 'key', 'keys', 'apikey', 'auth', 'secret'],
  mail: [
    'mail', 'mails', 'email', 'emails', 'emailed', 'mailed', 'inbox', 'inboxes', 'mailbox',
    'mailboxes', 'imap', 'link', 'links', 'reset', 'confirmation', 'confirm', 'activation',
    'magic', 'verify',
  ],
};

/**
 * Every word that names a login, a code or a token, for the check when a session asks
 * (access-ask.ts). The words of mail are not among them: they read so only in a pair ("the
 * sign-in link"), so access-ask.ts has its own rules for them.
 */
export const ACCESS_HINT_WORDS: readonly string[] = [...HINTS.login, ...HINTS.code, ...HINTS.token];

const hintOf = (word: string): AccessHint | null =>
  (Object.keys(HINTS) as AccessHint[]).find(
    (h) => HINTS[h].includes(word) || HINTS[h].includes(stem(word)),
  ) ?? null;

/**
 * A word as it is compared: a plural's final "s" dropped ("logins" is "login", "keys" "key",
 * "entries" "entry");
 * a word of three letters or fewer, or one ending in "ss", "us" or "is" ("access", "status"),
 * stays as it is.
 */
export function stem(word: string): string {
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  return word.length > 3 && word.endsWith('s') && !/(ss|us|is)$/.test(word)
    ? word.slice(0, -1)
    : word;
}

/** What was asked, read once: its words (without filler) and the kinds of thing they name. */
export interface AccessQuery {
  text: string;
  words: string[];
  hints: Set<AccessHint>;
  /** Every word names a kind of thing ("login", "2fa code"): the kind alone finds. */
  onlyHints: boolean;
}

/**
 * A text's words, in lower case: whatever is not a letter or a digit splits them, except that
 * "e-mail" is one word, "email".
 */
export const accessTokens = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/\be-(?=mail)/g, 'e')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
const tokens = accessTokens;

/** The words of a text that decide what fits: no filler, as stems, each once. */
export function accessWords(text: string): string[] {
  return [
    ...new Set(
      tokens(text)
        .filter((w) => !STOP.has(w))
        .map(stem),
    ),
  ];
}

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
  /** A one-line summary or a description: only a word that does not merely name a kind counts here. */
  text?: string | null;
  /** The kinds of thing it gives: a word naming one of them is found without being written. */
  gives?: readonly AccessHint[];
  /**
   * It reads mail from whoever sent it (a mailbox): asked for mail or a code, a word that names no
   * kind names the sender, held as a site would be.
   */
  anySender?: boolean;
}

/**
 * Whether a word asked is a word of the thing: the same word or its plural, or a word of the
 * thing of four letters or more that begins the word asked ("admin" for "administrator"). Never
 * inside another word, and never the other way round: "deploy" does not find "redeploy", nor
 * "like" "unlike" or "likely".
 */
export function wordFits(asked: string, word: string): boolean {
  const a = stem(asked);
  const w = stem(word);
  return a === w || (w.length >= 4 && a.startsWith(w));
}

/** How a thing fits the words asked. */
export interface AccessFit {
  /** 3 a word in its name, 2 in its keys, 1 in its text, and 1 for each kind asked it gives. */
  score: number;
  /** It holds at least half the words, not all of them. */
  partial: boolean;
}

/**
 * Whether a thing fits: it must hold every word asked (a word naming a kind is held by a thing
 * that gives that kind). One that holds at least half of them, rounded up, and at least one word
 * that does not merely name a kind, is a partial fit: shown only when nothing fits whole. A word
 * of mail ("link", "reset") is a word as well, found in a description too. Asked for mail, a login
 * word is what the mail is for ("the sign-in link", "a password reset"): a thing giving mail holds
 * it. A thing reading mail from any sender (anySender), asked for mail or a code, holds every word
 * that names no kind as the sender's.
 */
export function accessFit(q: AccessQuery, h: AccessHaystack): AccessFit | null {
  if (q.words.length === 0) return null;
  const name = tokens(h.name);
  const keys = (h.keys ?? []).flatMap((k) => (k ? tokens(k) : []));
  const text = h.text ? tokens(h.text) : [];
  const gives = h.gives ?? [];
  const holds = (list: readonly string[], w: string) => list.some((t) => wordFits(w, t));
  const mailAsk = q.hints.has('mail');
  const sender = h.anySender === true && (mailAsk || q.hints.has('code'));
  const given = (hint: AccessHint) =>
    gives.includes(hint) || (hint === 'login' && mailAsk && gives.includes('mail'));
  let score = 0;
  let held = 0;
  let plain = 0;
  for (const w of q.words) {
    const hint = hintOf(w);
    const word = hint === null || hint === 'mail';
    if (holds(name, w)) score += 3;
    else if (holds(keys, w)) score += 2;
    else if (word && holds(text, w)) score += 1;
    else if (hint !== null && given(hint)) {
      held++;
      continue;
    } else if (hint === null && sender) score += 2;
    else continue;
    held++;
    if (word) plain++;
  }
  const whole = held === q.words.length;
  if (!whole && (held < Math.ceil(q.words.length / 2) || plain === 0)) return null;
  return { score: score + gives.filter((g) => q.hints.has(g)).length, partial: !whole };
}

const KIND_ORDER: readonly AccessKind[] = [
  'vault',
  'mailbox',
  'connection',
  'tool',
  'command',
  'skill',
];

/** Commands and skills shown at most, when a vault entry or a connection fits too. */
export const ACCESS_TOOLS_CAP = 5;

/** What is shown from: the things that hold every word asked, else (none does) the partial ones. */
export function accessPool(hits: readonly AccessHit[]): AccessHit[] {
  const fit = hits.filter((h) => h.score > 0);
  const whole = fit.filter((h) => h.partial !== true);
  return whole.length > 0 ? whole : fit;
}

/**
 * The best first, at most `limit`; one that fits far worse than the best (under a third of its
 * score) is left out, so a strong answer is not buried under words that merely occur somewhere.
 * When a vault entry, a mailbox or a connection fits, commands and skills take at most
 * ACCESS_TOOLS_CAP of the places, so what an agent most needs comes first.
 */
export function rankAccess(hits: readonly AccessHit[], limit = ACCESS_LIMIT): AccessHit[] {
  const pool = accessPool(hits);
  const top = Math.max(0, ...pool.map((h) => h.score));
  const ranked = pool
    .filter((h) => h.score * 3 >= top)
    .sort(
      (a, b) =>
        b.score - a.score ||
        KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
        a.name.localeCompare(b.name),
    );
  const lead = ranked.some(
    (h) => h.kind === 'vault' || h.kind === 'mailbox' || h.kind === 'connection',
  );
  let tools = 0;
  return ranked
    .filter(
      (h) => !lead || (h.kind !== 'command' && h.kind !== 'skill') || ++tools <= ACCESS_TOOLS_CAP,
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
