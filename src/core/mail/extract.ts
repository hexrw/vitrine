// The mail extractor: one mail in (its headers and its text and HTML parts, already decoded), its
// class and its code and link candidates out, each with its score and why, and for codes and for
// links the one picked or the few it cannot choose between. Pure: no network, no store, no
// model, no eval. Every scan is a single pass or a bounded slice, and at most MAX_TEXT characters
// of each part are read (the rest is ignored), so a long hostile mail costs at most a fixed
// amount of work. Nothing reaches it yet: the IMAP reader and `vitrine mail` are later stages.
// docs/mail.md has the rules; the words and formats are in formats.ts.

import {
  ABBREVIATIONS,
  CURRENCIES,
  DROP_LINK_WORDS,
  DROP_PATH_WORDS,
  FOOTER_MARKERS,
  IMAGE_EXTENSIONS,
  KNOWN_FORMATS,
  LABEL_TAILS,
  LINK_PATH_WORDS,
  LINK_QUERY_KEYS,
  LINK_WORDS,
  NEVER_LABELS,
  RESET_PATH_WORDS,
  RESET_WORDS,
  SOCIAL_HOSTS,
  TRACKER_HOSTS,
  VERIFICATION_WORDS,
  type WordList,
} from './formats.ts';
import { dropInvisible, type HtmlText, htmlToText, lowerKeepLength, MAX_TEXT } from './html.ts';
import { hostIn, registrableDomain, senderAddress } from './sender.ts';

/** What the provider's Authentication-Results said of DKIM or DMARC for the From domain. */
export type AuthResult = 'pass' | 'fail' | 'absent';

export interface MailIn {
  /** The From header: `address` is all that counts; a display name never does. */
  from: { address: string; name?: string };
  subject: string;
  date: Date | null;
  headers: {
    listId?: string;
    precedence?: string;
    listUnsubscribe?: string;
  };
  /**
   * Filled by the caller from Authentication-Results: 'pass' when DKIM or DMARC passed for the
   * From domain, 'fail' when the header is there and neither passed, 'absent' when there is none.
   */
  dkim: AuthResult;
  /** The text/plain part, decoded. */
  text?: string;
  /** The text/html part, decoded. */
  html?: string;
}

export type MailClass = 'verification' | 'sign-in-link' | 'password-reset' | 'bulk' | 'other';

export interface Candidate {
  value: string;
  score: number;
  why: string[];
}

export interface CodeCandidate extends Candidate {
  /** As the mail shows it ("123 456"); `value` drops the space or dash. */
  shown: string;
}

export interface LinkCandidate extends Candidate {
  host: string;
  /** On a click tracker's host, not the sender's. */
  tracker: boolean;
}

export type Pick =
  | { kind: 'one'; value: string }
  | { kind: 'ambiguous'; values: string[] }
  | { kind: 'none' }
  | { kind: 'refused'; reason: 'password-reset' };

export interface Extracted {
  class: MailClass;
  /** Best first; empty for a bulk mail and for a refused reset mail. */
  codes: CodeCandidate[];
  links: LinkCandidate[];
  code: Pick;
  link: Pick;
  /** Hosts of links that scored but share neither the sender's registrable domain nor a tracker's. */
  refusedHosts: string[];
}

export interface ExtractOptions {
  /** Return a password-reset mail's code or link (a mailbox for agents, a named project). */
  allowReset?: boolean;
}

/** The best candidate wins only when it leads the next by this many points. */
export const LEAD = 2;
/** A code needs at least this score, a link at least MIN_LINK_SCORE. */
export const MIN_CODE_SCORE = 3;
export const MIN_LINK_SCORE = 2;
/** "Near" a verification word: within this many characters. */
const NEAR = 80;
const MAX_SUBJECT = 1_000;
const MAX_OCCURRENCES = 500;
const MAX_HITS = 2_000;
const MAX_URL = 2_048;
const MAX_LINKS = 300;
const MAX_REFUSED = 10;
const WORD_CHAR = /[\p{L}\p{N}]/u;

const NONE: Pick = { kind: 'none' };
const REFUSED: Pick = { kind: 'refused', reason: 'password-reset' };

/** A part's text with line ends unified, invisible characters dropped and spaces collapsed. */
export function normalizeText(raw: string): string {
  return dropInvisible(raw)
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const capped = (s: string, max: number): string => (s.length > max ? s.slice(0, max) : s);

const isWordAt = (s: string, k: number): boolean =>
  k >= 0 && k < s.length && WORD_CHAR.test(s[k] ?? '');

interface Hit {
  start: number;
  end: number;
  word: string;
}

/** Where the list's words stand in a lowercased text, in order (formats.ts, WordList). */
export function findWords(lower: string, words: WordList, limit = MAX_HITS): Hit[] {
  const hits: Hit[] = [];
  for (const entry of words) {
    const prefix = entry.endsWith('*');
    const word = prefix ? entry.slice(0, -1) : entry;
    if (!word) continue;
    for (let at = lower.indexOf(word); at !== -1; at = lower.indexOf(word, at + 1)) {
      if (hits.length >= limit) break;
      if (isWordAt(lower, at - 1)) continue;
      let end = at + word.length;
      if (prefix) {
        while (end < lower.length && end - at < 40 && isWordAt(lower, end)) end++;
      } else if (isWordAt(lower, end)) continue;
      hits.push({ start: at, end, word: entry });
    }
  }
  return hits.sort((a, b) => a.start - b.start);
}

const hasWord = (lower: string, words: WordList): boolean => findWords(lower, words, 1).length > 0;

const entryMatches = (list: WordList, word: string): boolean =>
  list.some((e) => (e.endsWith('*') ? word.startsWith(e.slice(0, -1)) : word === e));

/** Where the footer starts: the line of the first unsubscribe or postal-footer marker. */
export function footerStart(text: string): number {
  const lower = lowerKeepLength(text);
  let cut = text.length;
  for (const marker of FOOTER_MARKERS) {
    const at = lower.indexOf(marker);
    if (at !== -1 && at < cut) cut = at;
  }
  return cut === text.length ? cut : text.lastIndexOf('\n', cut) + 1;
}

const LABEL_SCAN = /[\p{L}\p{N}]+|[.!?#№]/gu;

/**
 * The text before a number (lowercased) ends with a never-label of the same sentence: "#",
 * "order", "invoice no.", "call us at" (formats.ts, NEVER_LABELS and LABEL_TAILS).
 */
function labelled(before: string): boolean {
  const t = before.trimEnd();
  if (t.endsWith('#') || t.endsWith('№')) return true;
  const words: string[] = [];
  for (const m of t.matchAll(LABEL_SCAN)) {
    const w = m[0];
    if (w === '.') {
      if (!ABBREVIATIONS.has(words[words.length - 1] ?? '')) words.length = 0;
    } else if (w === '!' || w === '?' || w === '#' || w === '№') {
      words.length = 0;
    } else {
      words.push(w);
    }
  }
  while (words.length > 0 && LABEL_TAILS.has(words[words.length - 1] ?? '')) words.pop();
  const last = words[words.length - 1];
  return last !== undefined && entryMatches(NEVER_LABELS, last);
}

/** A number next to a currency (one space allowed) is a price. */
function price(lower: string, s: number, e: number): boolean {
  let before = lower.slice(Math.max(0, s - 5), s);
  if (before.endsWith(' ')) before = before.slice(0, -1);
  let after = lower.slice(e, e + 5);
  if (after.startsWith(' ')) after = after.slice(1);
  return CURRENCIES.some((c) => {
    const word = isWordAt(c, 0);
    if (before.endsWith(c) && (!word || !isWordAt(before, before.length - c.length - 1))) {
      return true;
    }
    return after.startsWith(c) && (!word || !isWordAt(after, c.length));
  });
}

const TRAIL = new Set([' ', ':', '-', '–', '—', '"', "'", '“', '”', '„', '«', '»', '(']);
const squeeze = (s: string): string => s.replace(/\s+/g, ' ');

/** The known format (formats.ts) the code at [s, e) stands in, or null. */
function knownFormat(lower: string, s: number, e: number): string | null {
  let before = squeeze(lower.slice(Math.max(0, s - NEAR), s));
  let k = before.length;
  while (k > 0 && TRAIL.has(before[k - 1] ?? '')) k--;
  before = before.slice(0, k);
  const after = squeeze(lower.slice(e, e + NEAR)).trimStart();
  for (const format of KNOWN_FORMATS) {
    for (const phrase of format.before ?? []) {
      if (!before.endsWith(phrase) || isWordAt(before, before.length - phrase.length - 1)) continue;
      if (labelled(before.slice(0, before.length - phrase.length))) continue;
      return format.name;
    }
    for (const start of format.after?.starts ?? []) {
      if (!after.startsWith(start) || isWordAt(after, start.length)) continue;
      const rest = after.slice(start.length, start.length + 40);
      const hit = findWords(rest, format.after?.followedBy ?? [], 1)[0];
      if (!hit) continue;
      const between = rest.slice(0, hit.start).match(/[\p{L}\p{N}]+/gu) ?? [];
      if (between.some((w) => entryMatches(NEVER_LABELS, w))) continue;
      return format.name;
    }
  }
  return null;
}

const URL_STOP = new Set([' ', '\n', '\t', '<', '>', '"', "'"]);

function urlEnd(text: string, from: number): number {
  let k = from;
  while (k < text.length && !URL_STOP.has(text[k] ?? ' ')) k++;
  return k;
}

/** Where web addresses stand in a lowercased text; a digit inside one is never a code. */
function urlRanges(lower: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  for (const marker of ['http://', 'https://', 'www.']) {
    let at = lower.indexOf(marker);
    while (at !== -1 && ranges.length < MAX_HITS) {
      const end = urlEnd(lower, at);
      ranges.push([at, end]);
      at = lower.indexOf(marker, Math.max(end, at + 1));
    }
  }
  return ranges;
}

interface Occurrence {
  shown: string;
  value: string;
  start: number;
  end: number;
  known: string | null;
  year: boolean;
}

type AtomKind = 'digits' | 'mixed' | 'other';

interface Atom {
  s: number;
  e: number;
  kind: AtomKind;
}

/** Runs of ASCII letters and digits; "mixed": capitals and digits with at least one of each. */
function atomsOf(text: string): Atom[] {
  const atoms: Atom[] = [];
  const n = text.length;
  let i = 0;
  while (i < n) {
    const s = i;
    let digits = 0;
    let upper = 0;
    let lower = 0;
    while (i < n) {
      const c = text.charCodeAt(i);
      if (c >= 48 && c <= 57) digits++;
      else if (c >= 65 && c <= 90) upper++;
      else if (c >= 97 && c <= 122) lower++;
      else break;
      i++;
    }
    if (i === s) {
      i++;
      continue;
    }
    const kind: AtomKind =
      upper === 0 && lower === 0 ? 'digits' : lower === 0 && digits > 0 ? 'mixed' : 'other';
    atoms.push({ s, e: i, kind });
  }
  return atoms;
}

/** Characters that glue two runs into one token ("REF-123456", "12/05", "v1.2"). */
const GLUE = new Set(['-', '.', '/', '_']);
/** Between two digit runs these make a time or a thousands figure ("10:30", "1,299"). */
const DIGIT_JOIN = new Set([':', ',']);
const BAD_BEFORE = new Set(['@', '#', '+', '=', '&', '?', '%', '~', '^', '*', '|', '\\', '°']);
const BAD_AFTER = new Set(['@', '%', '=', '&', '*', '|', '\\', '°', '+']);

interface Token {
  s: number;
  e: number;
  kind: 'digits' | 'mixed' | 'pair' | 'other';
  value: string;
}

/**
 * Glued runs as one token. Two digit runs of the same length (3 to 5) joined by one dash are a
 * code ("123-456"); any other glued group (a date, a time, a phone number, an identifier) is no
 * candidate at all.
 */
function tokensOf(text: string, atoms: Atom[]): Token[] {
  const joined = (a: Atom, b: Atom): boolean => {
    if (b.s !== a.e + 1) return false;
    const sep = text[a.e] ?? '';
    return GLUE.has(sep) || (DIGIT_JOIN.has(sep) && a.kind === 'digits' && b.kind === 'digits');
  };
  const tokens: Token[] = [];
  let k = 0;
  while (k < atoms.length) {
    let m = k;
    while (m + 1 < atoms.length && joined(atoms[m] as Atom, atoms[m + 1] as Atom)) m++;
    const a = atoms[k] as Atom;
    const b = atoms[m] as Atom;
    const width = a.e - a.s;
    if (m === k) {
      tokens.push({ s: a.s, e: a.e, kind: a.kind, value: text.slice(a.s, a.e) });
    } else if (
      m === k + 1 &&
      a.kind === 'digits' &&
      b.kind === 'digits' &&
      text[a.e] === '-' &&
      b.e - b.s === width &&
      width >= 3 &&
      width <= 5
    ) {
      tokens.push({
        s: a.s,
        e: b.e,
        kind: 'pair',
        value: text.slice(a.s, a.e) + text.slice(b.s, b.e),
      });
    } else {
      tokens.push({ s: a.s, e: b.e, kind: 'other', value: '' });
    }
    k = m + 1;
  }
  return tokens;
}

/** Every code candidate in a text (the subject or the body before its footer), in order. */
function scanCodes(text: string, lower: string): Occurrence[] {
  const tokens = tokensOf(text, atomsOf(text));
  const urls = urlRanges(lower);
  const out: Occurrence[] = [];

  const consider = (s: number, e: number, value: string, kind: 'digits' | 'mixed' | 'pair') => {
    const n = value.length;
    if (kind === 'digits' ? n < 4 || n > 10 : kind === 'mixed' ? n < 6 || n > 8 : n < 6 || n > 10) {
      return;
    }
    if (BAD_BEFORE.has(text[s - 1] ?? '') || BAD_AFTER.has(text[e] ?? '')) return;
    // Glued to a letter or digit of another script.
    if (isWordAt(text, s - 1) || isWordAt(text, e)) return;
    if (urls.some(([from, to]) => s >= from && s < to)) return;
    if (price(lower, s, e)) return;
    const known = knownFormat(lower, s, e);
    if (!known && labelled(lower.slice(Math.max(0, s - 60), s))) return;
    const year =
      !known && kind === 'digits' && n === 4 && Number(value) >= 1900 && Number(value) <= 2099;
    out.push({ shown: text.slice(s, e), value, start: s, end: e, known, year });
  };

  let k = 0;
  while (k < tokens.length && out.length < MAX_OCCURRENCES) {
    const t = tokens[k] as Token;
    if (t.kind !== 'digits') {
      if (t.kind === 'mixed' || t.kind === 'pair') consider(t.s, t.e, t.value, t.kind);
      k++;
      continue;
    }
    // Digit runs one space apart: two of the same length (3 to 5) are one code ("123 456");
    // three or more, or a run after "+", are a phone, card or account number.
    let m = k;
    for (;;) {
      const cur = tokens[m] as Token;
      const next = tokens[m + 1];
      if (next?.kind !== 'digits' || next.s !== cur.e + 1 || text[cur.e] !== ' ') break;
      m++;
    }
    if (text[t.s - 1] !== '+') {
      if (m === k) consider(t.s, t.e, t.value, 'digits');
      else if (m === k + 1) {
        const u = tokens[m] as Token;
        const width = t.e - t.s;
        if (u.e - u.s === width && width >= 3 && width <= 5) {
          consider(t.s, u.e, t.value + u.value, 'pair');
        } else {
          consider(t.s, t.e, t.value, 'digits');
          consider(u.s, u.e, u.value, 'digits');
        }
      }
    }
    k = m + 1;
  }
  return out;
}

const END_PUNCT = new Set([' ', '.', ',', ';', ':', '!', ')', '"', "'"]);

/** The text at [s, e) stands alone on its line (or in its table cell), punctuation aside. */
function aloneInLine(text: string, s: number, e: number): boolean {
  let k = s - 1;
  while (
    k >= 0 &&
    s - k < 20 &&
    (text[k] === ' ' || text[k] === '"' || text[k] === "'" || text[k] === '(')
  ) {
    k--;
  }
  if (k >= 0 && text[k] !== '\n') return false;
  let m = e;
  while (m < text.length && m - e < 20 && END_PUNCT.has(text[m] ?? '')) m++;
  return m >= text.length || text[m] === '\n';
}

function inMarks(marks: Array<[number, number]>, at: number): boolean {
  let lo = 0;
  let hi = marks.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const [from, to] = marks[mid] as [number, number];
    if (at < from) hi = mid - 1;
    else if (at >= to) lo = mid + 1;
    else return true;
  }
  return false;
}

/** The HTML sets this text apart somewhere: bold, a heading, a large font, alone in its cell. */
function apartInHtml(html: HtmlText, shown: string): boolean {
  let tries = 0;
  for (
    let at = html.text.indexOf(shown);
    at !== -1 && tries < 20;
    at = html.text.indexOf(shown, at + 1)
  ) {
    tries++;
    if (inMarks(html.marks, at) || aloneInLine(html.text, at, at + shown.length)) return true;
  }
  return false;
}

const seenOnlyHidden = (html: HtmlText, ...forms: string[]): boolean =>
  forms.some((f) => html.hidden.includes(f)) && !forms.some((f) => html.text.includes(f));

interface CodeFound extends CodeCandidate {
  known: boolean;
  /** Where it first stands in the body; -1 when only in the subject. */
  firstAt: number;
}

interface Body {
  subject: string;
  lowerSubject: string;
  /** The text part, else the HTML's visible text, up to its footer. */
  text: string;
  lower: string;
  html: HtmlText | null;
  /** `text` is the HTML's visible text (positions are the same). */
  fromHtml: boolean;
}

function findCodes(b: Body): CodeFound[] {
  const subjectHits = findWords(b.lowerSubject, VERIFICATION_WORDS);
  const bodyHits = findWords(b.lower, VERIFICATION_WORDS);
  if (subjectHits.length === 0 && bodyHits.length === 0) return [];
  const nearWord = (hits: Hit[], s: number, e: number): string | null => {
    for (const h of hits) {
      if (h.start > e + NEAR) break;
      if (h.end >= s - NEAR) return h.word;
    }
    return null;
  };
  interface Acc {
    value: string;
    shown: string;
    known: string | null;
    subject: boolean;
    near: string | null;
    apart: boolean;
    firstAt: number;
  }
  const byValue = new Map<string, Acc>();
  const take = (o: Occurrence, inSubject: boolean) => {
    if (o.year) return;
    if (!inSubject && b.html && !b.fromHtml && seenOnlyHidden(b.html, o.shown, o.value)) return;
    let acc = byValue.get(o.value);
    if (!acc) {
      acc = {
        value: o.value,
        shown: o.shown,
        known: null,
        subject: false,
        near: null,
        apart: false,
        firstAt: -1,
      };
      byValue.set(o.value, acc);
    }
    acc.known ??= o.known;
    acc.near ??= nearWord(inSubject ? subjectHits : bodyHits, o.start, o.end);
    if (inSubject) {
      acc.subject = true;
      return;
    }
    if (acc.firstAt === -1) acc.firstAt = o.start;
    if (!acc.apart) {
      acc.apart =
        aloneInLine(b.text, o.start, o.end) ||
        (b.html !== null &&
          (b.fromHtml ? inMarks(b.html.marks, o.start) : apartInHtml(b.html, o.shown)));
    }
  };
  for (const o of scanCodes(b.subject, b.lowerSubject)) take(o, true);
  for (const o of scanCodes(b.text, b.lower)) take(o, false);

  const found: CodeFound[] = [];
  for (const a of byValue.values()) {
    const why: string[] = [];
    let score = 0;
    if (a.known) {
      score += 10;
      why.push(`known format "${a.known}"`);
    }
    if (a.subject) {
      score += 3;
      why.push('in the subject');
    }
    if (a.near) {
      score += 3;
      why.push(`within ${NEAR} characters of "${a.near}"`);
    }
    if (a.apart) {
      score += 2;
      why.push('set apart');
    }
    if (a.value.length === 6) {
      score += 1;
      why.push('six characters');
    }
    if (score >= MIN_CODE_SCORE) {
      found.push({
        value: a.value,
        shown: a.shown,
        score,
        why,
        known: a.known !== null,
        firstAt: a.firstAt,
      });
    }
  }
  const known = found.filter((f) => f.known);
  return (known.length > 0 ? known : found).sort((x, y) => y.score - x.score);
}

interface LinkFound extends LinkCandidate {
  reset: boolean;
}

/**
 * The text before a web address in its line and sentence, at most NEAR characters; the line
 * above when the address starts its line ("Sign in to Example:" over the address).
 */
function contextBefore(text: string, at: number): string {
  const lines = text.slice(Math.max(0, at - NEAR), at).split('\n');
  let ctx = lines.pop() ?? '';
  if (ctx.trim() === '') ctx = lines.pop() ?? '';
  const stop = Math.max(ctx.lastIndexOf('. '), ctx.lastIndexOf('? '), ctx.lastIndexOf('! '));
  return stop === -1 ? ctx : ctx.slice(stop + 2);
}

const URL_TRAIL = new Set(['.', ',', ';', ':', '!', '?', ')', ']', '}']);

function trimUrl(url: string): string {
  let k = url.length;
  while (k > 0 && URL_TRAIL.has(url[k - 1] ?? '')) k--;
  return url.slice(0, k);
}

/** A link scored, a host refused (string), or null for a link that is dropped or never counts. */
function scoreLink(
  raw: string,
  contextRaw: string,
  senderDomain: string | null,
  allowReset: boolean,
): LinkFound | string | null {
  const value = raw.trim();
  if (value.length > MAX_URL || !value.toLowerCase().startsWith('https://')) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  const path = url.pathname.toLowerCase();
  const context = lowerKeepLength(squeeze(contextRaw)).trim();
  if (
    hostIn(host, SOCIAL_HOSTS) ||
    IMAGE_EXTENSIONS.some((x) => path.endsWith(x)) ||
    DROP_PATH_WORDS.some((w) => path.includes(w)) ||
    hasWord(context, DROP_LINK_WORDS)
  ) {
    return null;
  }
  const tracker = hostIn(host, TRACKER_HOSTS);
  const why: string[] = [];
  let score = 0;
  const word = findWords(context, LINK_WORDS, 1)[0];
  if (word) {
    score += 3;
    why.push(`link text "${word.word}"`);
  }
  const resetPath = RESET_PATH_WORDS.find((w) => path.includes(w));
  if (tracker) {
    why.push('click tracker');
  } else {
    const p = LINK_PATH_WORDS.find((w) => path.includes(w));
    if (p) {
      score += 2;
      why.push(`path "${p}"`);
    }
    const q = LINK_QUERY_KEYS.find((key) => url.searchParams.has(key));
    if (q) {
      score += 1;
      why.push(`"${q}=" in the query`);
    }
    if (allowReset && resetPath && !p) {
      score += 2;
      why.push(`path "${resetPath}"`);
    }
  }
  const own = senderDomain !== null && registrableDomain(host) === senderDomain;
  if (!own && !tracker) return score >= MIN_LINK_SCORE ? host : null;
  const reset = resetPath !== undefined || hasWord(context, RESET_WORDS);
  return { value, score, why, host, tracker, reset };
}

function findLinks(
  b: Body,
  senderDomain: string | null,
  allowReset: boolean,
): { links: LinkFound[]; refusedHosts: string[] } {
  const sources: Array<{ url: string; context: string }> = [];
  const html = b.html;
  const visibleHrefs = new Set<string>();
  const hiddenHrefs = new Set<string>();
  if (html) {
    const cut = b.fromHtml ? b.text.length : footerStart(html.text);
    for (const a of html.anchors) {
      if (a.hidden) {
        hiddenHrefs.add(a.href);
        continue;
      }
      visibleHrefs.add(a.href);
      const label = a.text.trim();
      if (a.at >= cut || (a.image && !label)) continue;
      const urlText = label === '' || /^https?:/i.test(label);
      sources.push({ url: a.href, context: urlText ? contextBefore(html.text, a.at) : label });
    }
  }
  let at = b.lower.indexOf('https://');
  while (at !== -1 && sources.length < MAX_LINKS) {
    const end = urlEnd(b.text, at);
    const url = trimUrl(b.text.slice(at, end));
    const hiddenOnly =
      html !== null &&
      !b.fromHtml &&
      !visibleHrefs.has(url) &&
      (hiddenHrefs.has(url) || seenOnlyHidden(html, url));
    if (!hiddenOnly) sources.push({ url, context: contextBefore(b.text, at) });
    at = b.lower.indexOf('https://', Math.max(end, at + 1));
  }

  const byUrl = new Map<string, LinkFound>();
  const refused = new Set<string>();
  for (const src of sources.slice(0, MAX_LINKS)) {
    const r = scoreLink(src.url, src.context, senderDomain, allowReset);
    if (r === null) continue;
    if (typeof r === 'string') {
      if (refused.size < MAX_REFUSED) refused.add(r);
      continue;
    }
    const had = byUrl.get(r.value);
    if (!had || had.score < r.score) byUrl.set(r.value, r);
  }
  let links = [...byUrl.values()].filter((l) => l.score >= MIN_LINK_SCORE);
  // A tracker's link counts only when no direct link to the sender's site does.
  if (links.some((l) => !l.tracker)) links = links.filter((l) => !l.tracker);
  return { links: links.sort((x, y) => y.score - x.score), refusedHosts: [...refused] };
}

/** The one that leads by LEAD points, else up to three within LEAD of the best. */
export function pickOf(list: ReadonlyArray<{ value: string; score: number }>): Pick {
  const first = list[0];
  if (!first) return NONE;
  const close = list.filter((c) => first.score - c.score < LEAD);
  if (close.length === 1) return { kind: 'one', value: first.value };
  return { kind: 'ambiguous', values: close.slice(0, 3).map((c) => c.value) };
}

function isListMail(headers: MailIn['headers']): boolean {
  const precedence = headers.precedence?.trim().toLowerCase();
  return (
    Boolean(headers.listId?.trim()) ||
    precedence === 'bulk' ||
    precedence === 'list' ||
    precedence === 'junk'
  );
}

/** Reads one mail: its class, its code and link candidates, and the pick of each. */
export function extract(mail: MailIn, options: ExtractOptions = {}): Extracted {
  const nothing = (cls: MailClass, pick: Pick): Extracted => ({
    class: cls,
    codes: [],
    links: [],
    code: pick,
    link: pick,
    refusedHosts: [],
  });
  if (isListMail(mail.headers)) return nothing('bulk', NONE);

  const subject = normalizeText(capped(mail.subject, MAX_SUBJECT)).replace(/\n/g, ' ');
  const html = mail.html?.trim() ? htmlToText(capped(mail.html, MAX_TEXT)) : null;
  const textPart = mail.text?.trim() ? normalizeText(capped(mail.text, MAX_TEXT)) : null;
  const full = textPart ?? html?.text ?? '';
  const text = full.slice(0, footerStart(full));
  const body: Body = {
    subject,
    lowerSubject: lowerKeepLength(subject),
    text,
    lower: lowerKeepLength(text),
    html,
    fromHtml: textPart === null && html !== null,
  };
  const sender = senderAddress(mail.from.address);
  const senderDomain = sender ? registrableDomain(sender.domain) : null;
  const allowReset = options.allowReset === true;

  const codes = findCodes(body);
  const { links, refusedHosts } = findLinks(body, senderDomain, allowReset);

  const top = codes[0];
  const reset =
    hasWord(body.lowerSubject, RESET_WORDS) ||
    links.some((l) => l.reset) ||
    (top !== undefined &&
      top.firstAt >= 0 &&
      hasWord(body.lower.slice(Math.max(0, top.firstAt - NEAR), top.firstAt), RESET_WORDS));
  if (reset && !allowReset) return nothing('password-reset', REFUSED);

  // A List-Unsubscribe mail counts only with a verification word in its subject or a code in a
  // known format: transactional senders add the header too.
  if (
    mail.headers.listUnsubscribe?.trim() &&
    !hasWord(body.lowerSubject, VERIFICATION_WORDS) &&
    !codes.some((c) => c.known)
  ) {
    return nothing('bulk', NONE);
  }

  const code = pickOf(codes);
  const link = pickOf(links);
  const cls: MailClass = reset
    ? 'password-reset'
    : code.kind !== 'none'
      ? 'verification'
      : link.kind !== 'none'
        ? 'sign-in-link'
        : 'other';
  return {
    class: cls,
    codes: codes.map(({ value, shown, score, why }) => ({ value, shown, score, why })),
    links: links.map(({ value, score, why, host, tracker }) => ({
      value,
      score,
      why,
      host,
      tracker,
    })),
    code,
    link,
    refusedHosts,
  };
}
