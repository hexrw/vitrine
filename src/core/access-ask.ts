// The check as a session asks the owner (docs/access.md, "When a session asks"): whether what it
// asks reads like a missing login, password, code, token, account, app or tool, or mail a mailbox
// would hold (a code sent by e-mail, a confirmation or sign-in link, a password reset); the searches it
// made, read back from the vault's record; what Vitrine decides; and the lines the session and
// the owner read. Pure: src/cli/ask-check.ts runs the search and reads the store.
import type {
  AccessComposioState,
  AccessHit,
  AccessKind,
  AccessMailState,
  AccessVaultState,
} from '../shared/types.ts';
import {
  ACCESS_HINT_WORDS,
  type AccessHint,
  accessFit,
  accessQuery,
  accessTokens,
  accessWords,
  stem,
} from './access.ts';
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

/** Words naming an app or a tool; every other word naming something missing names a login. */
const TOOL_NAMES = new Set(['tool', 'tools', 'app', 'apps']);

/** A code of these kinds may come by e-mail: "the e-mail code", "the verification code". */
// biome-ignore format: a list
const MAIL_CODE_KINDS = new Set([
  'mail', 'email', 'confirmation', 'verification', 'login', 'signin', 'security', 'activation',
]);

/** A link or a mail of these kinds comes by e-mail: "the sign-in link", "the confirmation mail". */
// biome-ignore format: a list
const MAIL_KINDS = new Set([
  'confirmation', 'confirm', 'verification', 'verify', 'activation', 'login', 'signin', 'magic',
  'reset', 'invite', 'invitation', 'unlock', 'welcome', 'email', 'mail',
]);

const LINKS = new Set(['link', 'links']);
const MAILS = new Set(['mail', 'mails', 'email', 'emails']);
/** Words saying mail is where a code or a link is: "the code from the e-mail", "it was e-mailed". */
const IN_MAIL = new Set([...MAILS, 'emailed', 'mailed', 'inbox', 'mailbox']);
const PASSWORDS = new Set(['password', 'passwords']);

/**
 * What an ask reads like it lacks: a login, a password, a code, a token, an account or access to
 * something (`login`), an app or a tool (`tool`), or mail a mailbox would hold (`mail`): a code
 * sent by e-mail, a confirmation, sign-in or reset link or mail, a password reset.
 */
export type MissingKind = 'login' | 'tool' | 'mail';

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
    // "what is the password", "where's the token", "where can I find the API key"
    if ((word === 'what' || word === 'where') && ['is', 's', 'are'].includes(next)) return true;
    if (word === 'where' && next === 'can') return true;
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
export function readsLikeMissing(text: string, opts: MissingOptions = {}): boolean {
  return missingKinds(text, opts).size > 0;
}

/**
 * `asking`: an action item asking the owner to provide; `options`: how many options a question
 * offers (`--option`, the tool's options).
 */
export interface MissingOptions {
  asking?: boolean | undefined;
  options?: number | undefined;
}

/** A question beginning so asks leave or a choice: a decision, never an access ask. */
// biome-ignore format: a list
const DECIDING = [
  'may i', 'may we', 'should i', 'should we', 'shall i', 'shall we', 'can i go ahead',
  'can we go ahead', 'do you want', 'would you like', 'which', 'would you prefer', 'do you prefer',
  'is it ok', 'is it okay', 'is it alright', 'is it all right', 'is it fine',
];

/** After "may I", a word asking to be given something: "May I have the token?" states a lack. */
const RECEIVING = new Set(['have', 'get', 'receive', 'borrow']);

/**
 * Whether a question is a decision for the owner, not an ask for a missing login or tool: it offers
 * options (`options` above 0), or it begins by asking leave or a choice ("May I start stage 1
 * (install Docker...)?", "Should I...", "Which...", "Do you want...", "Is it ok..."), unless leave
 * to be given something ("May I have the staging password?"). A question stating a lack ("Do you
 * have the staging password?", "Where can I find the API key?") is not one.
 */
export function readsLikeDecision(text: string, options = 0): boolean {
  if (options > 0) return true;
  const w = accessTokens(text).slice(0, 6);
  const head = w.join(' ');
  const opener = DECIDING.find((d) => head === d || head.startsWith(`${d} `));
  if (!opener) return false;
  const next = w[opener.split(' ').length] ?? '';
  return !(opener.startsWith('may ') && RECEIVING.has(next));
}

/** Whether the words before position `i` are "sign in", "log in", "sign up": "the sign-in link". */
const signIn = (w: readonly string[], i: number): boolean =>
  ['in', 'up'].includes(w[i - 1] ?? '') && ['sign', 'log'].includes(w[i - 2] ?? '');

/** After a link or a mail, in the same sentence: it has not come. */
const ARRIVE = new Set(['arrive', 'arrives', 'arrived', 'come', 'came', 'received']);

/** Verbs of giving: after "I" or "we" they are the session's own act ("should I send the e-mail"). */
const GIVING = new Set(['send', 'share', 'give', 'provide', 'grant']);

/** asksBefore, without the session's own giving: "Should I send the confirmation e-mail?" asks nothing. */
function asksForMail(w: readonly string[], i: number): boolean {
  const own = w.map((x, j) =>
    GIVING.has(x) && ['i', 'we', 'll'].includes(w[j - 1] ?? '') ? '' : x,
  );
  return asksBefore(own, i);
}

/**
 * Whether the word at `i` reads like mail a mailbox would hold: a code of a kind that comes by
 * e-mail, alone as a code of a kind reads ("the e-mail code"); asked for (asksForMail, `asking`)
 * or said not to have come ("expired", "arrived"), a link or a mail of such a kind ("the sign-in
 * link", "the confirmation e-mail"), a code or a link in a sentence naming mail ("I need the code
 * from the e-mail"), or a password reset ("I need a password reset").
 */
function readsLikeMail(
  w: readonly string[],
  i: number,
  hasMail: boolean,
  asking: boolean,
): boolean {
  const word = w[i] ?? '';
  const prev = w[i - 1] ?? '';
  const code = word === 'code' || word === 'codes';
  if (code && MAIL_CODE_KINDS.has(prev)) return true;
  const kindOf = (LINKS.has(word) || MAILS.has(word)) && (MAIL_KINDS.has(prev) || signIn(w, i));
  const inMail = (code || LINKS.has(word)) && hasMail;
  const reset =
    word === 'reset' && [prev, w[i + 1] ?? '', w[i + 2] ?? ''].some((x) => PASSWORDS.has(x));
  if (!kindOf && !inMail && !reset) return false;
  return asking || asksForMail(w, i) || w.slice(i + 1).some((x) => AFTER.has(x) || ARRIVE.has(x));
}

/**
 * What a text that reads like something missing (readsLikeMissing) lacks: a tool when it says
 * installing or names a tool or an app, mail when it asks for what a mailbox holds (readsLikeMail:
 * "the e-mail code", "the reset link"), a login for every other word naming one ("token",
 * "password", "access", "the 2FA code"); several when it names several; none when it does not
 * read so. A code of a kind that may come either way ("the verification code") is both a login
 * (a 2FA secret) and mail. A question that reads like a decision (readsLikeDecision: it offers
 * options or begins by asking leave or a choice) lacks nothing, whatever words it holds.
 */
export function missingKinds(text: string, opts: MissingOptions = {}): Set<MissingKind> {
  const kinds = new Set<MissingKind>();
  if (!opts.asking && readsLikeDecision(text, opts.options)) return kinds;
  for (const sentence of text.split(/[.?!;:\n]+/)) {
    const w = accessTokens(sentence);
    const hasMail = w.some((x) => IN_MAIL.has(x));
    for (let i = 0; i < w.length; i++) {
      const word = w[i] ?? '';
      const prev = w[i - 1] ?? '';
      if (readsLikeMail(w, i, hasMail, opts.asking === true)) kinds.add('mail');
      if (INSTALL.has(word)) kinds.add('tool');
      else if ((word === 'code' || word === 'codes') && CODE_KINDS.has(prev)) kinds.add('login');
      else {
        const named = NAMES.has(word) || PAIRS.has(`${prev} ${word}`);
        const reads = opts.asking
          ? named || LOOSE.has(word)
          : named && (asksBefore(w, i) || w.slice(i + 1).some((x) => AFTER.has(x)));
        if (reads) kinds.add(TOOL_NAMES.has(word) ? 'tool' : 'login');
      }
    }
  }
  return kinds;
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
  /^access(?: from (a question|an action item))? "(.*)": (?:(\d+) (?:found|partial matches|named)|nothing found)/s;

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
  /**
   * Things in reach the ask names (askNamer) that the search did not find, from every source:
   * they may turn it back, never make the related line. Absent: none.
   */
  named?: readonly AccessHit[];
  vault: { state: AccessVaultState | 'not-searched' };
  /** The mailboxes: searched, or why not. Absent or null: the server did not say (an older one). */
  mail?: { state: AccessMailState } | null;
  /**
   * Composio's apps: searched, or why not; `message` set when they were not and the words are
   * about an app. Absent or null: the server did not say (an older one).
   */
  composio?: { state: AccessComposioState; message: string | null } | null;
  /** Why the server did not answer; null when it did. */
  server: string | null;
}

/**
 * Turned back (not recorded) with the things that turn it back, the best ASK_SHOWN, and how many
 * more do; or recorded with a line for the owner (null: none); `past`: it goes past things Vitrine
 * found and showed; `said`: what the session reads of the things found (null: nothing).
 */
export type AskVerdict =
  | { pass: false; hits: AccessHit[]; more: number }
  | { pass: true; line: string | null; past: boolean; said: string | null };

export const ASK_LINE_NOTHING = 'Vitrine was searched: nothing matches.';
/** Nothing found, with a part the ask concerns not searched (askNotSearched says which and why). */
export const ASK_LINE_NOTHING_PART = 'Nothing matches in what Vitrine searched.';
export const ASK_LINE_LOCKED = 'The vault is locked: it was not searched.';
export const ASK_LINE_UNREADABLE = 'The vault could not be read: it was not searched.';
export const ASK_LINE_VAULT_OFF = 'The vault is off: it was not searched.';
export const ASK_LINE_MAIL_OFF = 'Reading mailboxes is off: they were not searched.';
export const ASK_LINE_MAIL_NO_VAULT = 'Mailboxes live in the vault, so none was searched either.';
export const ASK_LINE_COMPOSIO_OFF = 'Composio is off: its apps were not searched.';
export const ASK_LINE_COMPOSIO_NO_KEY = 'Composio has no key: its apps were not searched.';

const things = (n: number) => (n === 1 ? '1 thing' : `${n} things`);

/**
 * What the session is told of the vault as an ask is checked: locked or unreadable, that it was
 * not searched; off (or anything else), nothing, so a person without a vault does not hear of one.
 */
export function askVaultLine(state: AskSearch['vault']['state']): string | null {
  if (state === 'locked') return ASK_LINE_LOCKED;
  if (state === 'unreadable') return ASK_LINE_UNREADABLE;
  return null;
}

/**
 * The owner's lines for what the search of an ask (`kinds`: what it lacks) did not cover, and why:
 * the vault off, locked or unreadable, to an ask for a login or mail; the mailboxes, reading them
 * off or the vault not searched, to an ask for mail. Nothing of a part the ask does not concern: a
 * token ask hears nothing of mailboxes, a tool ask nothing of the vault. Not set up: nothing, as
 * the vault then holds nothing to search. Composio's apps, off or without a key, to an ask the
 * server says is about an app (its `message`), whatever it lacks.
 */
export function askNotSearched(
  s: Pick<AskSearch, 'vault' | 'mail' | 'composio'>,
  kinds: ReadonlySet<MissingKind>,
): string[] {
  const lines: string[] = [];
  const vault = s.vault.state;
  const unsearched = vault === 'off' || vault === 'locked' || vault === 'unreadable';
  if (kinds.has('login') || kinds.has('mail')) {
    const line = vault === 'off' ? ASK_LINE_VAULT_OFF : askVaultLine(vault);
    if (line) lines.push(line);
  }
  if (kinds.has('mail')) {
    if (unsearched) lines.push(ASK_LINE_MAIL_NO_VAULT);
    else if (s.mail?.state === 'mail-off') lines.push(ASK_LINE_MAIL_OFF);
  }
  const apps = s.composio;
  if (kinds.size > 0 && apps?.message && apps.state !== 'searched') {
    lines.push(apps.state === 'off' ? ASK_LINE_COMPOSIO_OFF : ASK_LINE_COMPOSIO_NO_KEY);
  }
  return lines;
}

// -------------------------------------------------------------- what an ask names

/** At most this many things are shown when an ask is turned back, the best first. */
export const ASK_SHOWN = 3;

/** The frame of asking: with `vitrine access`'s filler, never what is asked for. */
// biome-ignore format: a list
const FRAME = new Set([
  'need', 'needs', 'want', 'wants', 'require', 'requires', 'please', 'can', 'could', 'you', 'give',
  'provide', 'get', 'have', 'has', 'access', 'to', 'for', 'in', 'order', 'so', 'that', 'i', 'me',
  'my', 'install', 'installs', 'installed', 'installing', 'command', 'commands', 'skill', 'skills',
  ...TOOL_NAMES,
]);

const isFrame = (w: string) => FRAME.has(w) || accessWords(w).length === 0;

/** Words naming a kind ("token", "password", "tool"): they never tell one thing from another. */
const KIND_WORDS = new Set([...ACCESS_HINT_WORDS, ...TOOL_NAMES].map(stem));

/**
 * What an ask asks for: its words without the frame of asking and without its purpose, what
 * follows "so (that)", "because", "in order to", or a "to" once something is asked. "I need a
 * GitHub token to open the pull request" asks for: github, token. A "to" before anything is asked
 * opens what is asked: "I need a tool to take a screenshot" asks for: take, screenshot.
 */
export function askObject(text: string): string[] {
  const out = new Set<string>();
  for (const sentence of text.split(/[.?!;:\n]+/)) {
    const w = accessTokens(sentence);
    let asked = false;
    for (let i = 0; i < w.length; i++) {
      const word = w[i] ?? '';
      const inOrder = word === 'in' && w[i + 1] === 'order' && w[i + 2] === 'to';
      if (asked && (inOrder || word === 'to' || word === 'so' || word === 'because')) break;
      if (isFrame(word)) continue;
      out.add(word);
      asked = true;
    }
  }
  return [...out];
}

/** The words of a name that tell it from others: "Staging admin login": staging, admin. */
const nameWords = (name: string): string[] =>
  accessWords(name).filter((w) => !KIND_WORDS.has(w) && !FRAME.has(w));

/**
 * Whether the ask's words (as stems) name a thing by these words (stems too): each is in the ask
 * whole, as its plural or beginning one of its words (four letters or more), as `wordFits` in
 * access.ts reads it. One short word alone never does: "AWS".
 */
function names(asked: readonly string[], words: readonly string[]): boolean {
  if (words.length === 0 || (words.length === 1 && (words[0] ?? '').length <= 3)) return false;
  return words.every((w) => asked.some((a) => a === w || (w.length >= 4 && a.startsWith(w))));
}

/** Second-level labels a country's domain puts before the name ("example.co.uk"). */
const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'ac', 'gov', 'edu']);

/**
 * The words a site is named by: its main label ("https://billing.example.com": example;
 * "github.com": github); on a shared domain of a service, the tenant with the service
 * ("example.atlassian.net" of a Jira connection: example, jira).
 */
export function siteWords(site: string, service: string | null): string[] {
  const host =
    site
      .toLowerCase()
      .replace(/^[a-z][a-z\d+.-]*:\/\//, '')
      .split(/[/:?#]/)[0] ?? '';
  const labels = host.split('.').filter(Boolean);
  if (labels[0] === 'www') labels.shift();
  if (labels.length > 1) labels.pop();
  if (labels.length > 1 && SECOND_LEVEL.has(labels.at(-1) ?? '')) labels.pop();
  const main = labels.at(-1);
  if (!main) return [];
  const svc = service ? nameWords(service) : [];
  const tenant = labels.at(-2);
  if (svc.length > 0 && tenant && !svc.includes(stem(main))) {
    return [...new Set([...accessWords(tenant), ...svc])];
  }
  return accessWords(main);
}

/** A thing as an ask's naming reads it: its kind, its name, its site. */
export interface Nameable {
  kind: AccessKind;
  name: string;
  site?: string | null;
}

/** A thing's site: the server's, else (an older one) a connection's host, the end of its name. */
function siteOf(h: Nameable): string | null {
  if (h.site !== undefined) return h.site;
  const last = h.name.split(' ').at(-1) ?? '';
  return h.kind === 'connection' && last.includes('.') ? last : null;
}

/**
 * A thing's own name: a connection's is its service ("Jira example.atlassian.net": Jira), a
 * plugin's skill's what follows its plugin ("example-plugin:email-testing": email-testing).
 */
function ownName(h: Nameable): string {
  const site = siteOf(h);
  if (h.kind === 'connection' && site) return h.name.replace(site, '').trim();
  return h.kind === 'skill' ? (h.name.split(':').at(-1) ?? h.name) : h.name;
}

/**
 * Whether an ask names a thing: every word of its own name is in the ask, or (a vault entry, a
 * connection) every word its site is named by. The ask's words are read once, so the test is
 * cheap enough to run over every thing in reach, a few hundred skills included, and a long
 * sentence still finds what it names whether or not the search found it: "I am trying to finish
 * the release notes … I need a GitHub token" names GitHub github.com.
 */
export function askNamer(text: string): (h: Nameable) => boolean {
  const asked = accessTokens(text).map(stem);
  return (h) => {
    const own = ownName(h);
    if (names(asked, nameWords(own))) return true;
    const site = siteOf(h);
    return site !== null && names(asked, siteWords(site, h.kind === 'connection' ? own : null));
  };
}

/** What a thing gives: the server's, else (an older one) read from its kind. */
function givesOf(h: AccessHit): readonly AccessHint[] {
  if (h.gives) return h.gives;
  if (h.kind === 'mailbox') return ['mail', 'code'];
  if (h.kind === 'connection') return ['login', 'token'];
  return h.kind === 'vault' ? ['login'] : [];
}

/**
 * Whether a thing found turns back an ask (`text`; `kinds`: what it lacks, missingKinds). A vault
 * entry or a connection, for a login ask, when the ask names it and it gives every kind asked:
 * "I need a GitHub token to open the pull request" names GitHub github.com, which gives a token;
 * "I need the 2FA code for billing" the entry Billing, with a 2FA secret. A command, a skill or the
 * question tool, for a tool ask, when the ask names it ("I need to install the quarvex tool":
 * vitrine quarvex) or its name and summary hold all it asks for ("I need a tool to take a
 * screenshot": vitrine shot, "Take screenshots…"). Either, as before, when it holds every word
 * asked. A mailbox, for a mail ask, whoever sent the mail: "I need the code from the confirmation
 * e-mail" is turned back by every mailbox the search found. A Composio app this session may use,
 * for an ask of any kind, when the ask names it or it holds every word asked: "I need access to
 * Gmail" is turned back by the Gmail app; one it may not use never turns an ask back. Anything
 * else, a partial match, only might be related: "I need a token for the payment provider" names
 * no connection.
 */
export function turnsBack(h: AccessHit, kinds: ReadonlySet<MissingKind>, text: string): boolean {
  if (h.kind === 'mailbox') return kinds.has('mail');
  if (h.app) {
    if (!h.usable || kinds.size === 0) return false;
    const namer = askNamer(text);
    return (
      h.partial !== true ||
      namer({ kind: 'tool', name: h.app.name }) ||
      namer({ kind: 'tool', name: h.app.toolkit })
    );
  }
  const login = h.kind === 'vault' || h.kind === 'connection';
  if (!kinds.has(login ? 'login' : 'tool')) return false;
  if (h.partial !== true) return true;
  const named = askNamer(text)(h);
  if (!login) {
    if (named) return true;
    const fit = accessFit(accessQuery(askObject(text).join(' ')), { name: h.name, text: h.what });
    return fit !== null && !fit.partial;
  }
  const gives = givesOf(h);
  // Mail is a mailbox's to give: a login is asked for the other kinds it names.
  const asked = [...accessQuery(askObject(text).join(' ')).hints].filter((k) => k !== 'mail');
  return named && asked.every((k) => gives.includes(k));
}

/** Said when more things turn an ask back than are shown. */
export const turnedBackMore = (n: number): string => `And ${n} more that may cover it.`;

/** The line, for the owner and the session, when what was found does not turn the ask back. */
export function relatedLine(hits: readonly AccessHit[]): string {
  return `Vitrine found ${things(hits.length)} that might be related: ${hits.map((h) => h.name).join(', ')}.`;
}

/** The owner's line when the session asks past what Vitrine found: names only, never a value. */
export function foundLine(hits: readonly AccessHit[]): string {
  return (
    `Vitrine found ${things(hits.length)} that might cover this; the session says ` +
    `${hits.length === 1 ? 'it does' : 'they do'} not: ${hits.map((h) => h.name).join(', ')}.`
  );
}

/**
 * What Vitrine does with an ask that reads like a missing login or tool (`kinds`: what it lacks,
 * missingKinds). The server not reached: recorded as before. The vault's and the mailboxes' states
 * decide only what the owner is told of them (askNotSearched), never whether the check runs.
 * Nothing found: recorded, saying Vitrine was searched, or, with a part the ask concerns not
 * searched, that nothing it searched matches and what it did not search. The session asks again (`again`: a nearly same ask was turned back in the
 * window) or already searched (`looked`): recorded, naming what was found, even when the added
 * words leave only partial matches. Only things that do not turn the ask (`text`) back (turnsBack:
 * a partial match it does not name, a command for a login ask...): recorded at once, naming them
 * for the owner and the session. Things that do, found or only named (`named`): turned back with
 * the best ASK_SHOWN of them, the search's order first.
 */
export function askVerdict(
  s: AskSearch,
  past: { again: boolean; looked: boolean },
  kinds: ReadonlySet<MissingKind>,
  text: string,
): AskVerdict {
  if (s.server !== null) return { pass: true, line: null, past: false, said: null };
  const unsearched = askNotSearched(s, kinds);
  const through = (found: string, said: string | null, wentPast = false): AskVerdict => ({
    pass: true,
    line: [found, ...unsearched].join(' '),
    past: wentPast,
    said,
  });
  const same = (a: AccessHit, b: AccessHit) => a.kind === b.kind && a.name === b.name;
  const named = (s.named ?? []).filter((n) => !s.hits.some((h) => same(h, n)));
  // A usable Composio app the ask names comes first: it is the most direct answer.
  const back = [...s.hits, ...named]
    .filter((h) => turnsBack(h, kinds, text))
    .sort((a, b) => Number(Boolean(b.app)) - Number(Boolean(a.app)));
  // What the owner is told of: the things found, and those named that turn the ask back.
  const shown = [...s.hits, ...back.filter((b) => !s.hits.includes(b))];
  if (shown.length === 0) {
    return through(unsearched.length > 0 ? ASK_LINE_NOTHING_PART : ASK_LINE_NOTHING, null);
  }
  if (past.again || past.looked) return through(foundLine(shown), passedPast(shown), true);
  if (back.length === 0) {
    const related = relatedLine(s.hits);
    return through(related, related);
  }
  return {
    pass: false,
    hits: back.slice(0, ASK_SHOWN),
    more: Math.max(0, back.length - ASK_SHOWN),
  };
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
