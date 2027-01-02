// What the commands share: the session, the printed report, the page check, small helpers.
import { existsSync, realpathSync, statSync } from 'node:fs';
import { basename, isAbsolute, relative, resolve, sep } from 'node:path';
import { buildCard, type Card, parseRef, refOf } from '../core/card.ts';
import { type Db, open } from '../core/db.ts';
import { getHosted, TERMINAL_ENV } from '../core/hosted.ts';
import { dbPath, sessionUrl } from '../core/paths.ts';
import { addEvidence, findRecord, getRecord } from '../core/records.ts';
import { sayHere } from '../core/say.ts';
import { type OwnerToldAct, tellOwnerOfAct } from '../core/session-sends.ts';
import { ensureSession, getSession, sessionItems, setSession } from '../core/store.ts';
import type { Item, WorkRecord } from '../shared/types.ts';
import { die, type Input, type OptionSpec } from './args.ts';

/**
 * What a Claude Code session may still name another session for: the commands that only read (one
 * with several uses, with the option that makes it read). Everything else a session runs is about
 * that session alone: compact, wake, remind and suggest have an allow rule, so believing --session
 * there let a session write another's handoff, or cancel its wake-ups, with no prompt
 * (docs/architecture.md, "What a session's commands may not do"). The owner, at a shell outside
 * any session, names any session for all of them.
 */
export const READS_ANY = [
  'card',
  'verified',
  'ls',
  'url',
  'open',
  'action list',
  'compact --status',
  'wake --list',
  'remind --list',
  'suggest list',
] as const;
export type ReadsAny = (typeof READS_ANY)[number];

/** Whether the command runs inside a Claude Code session, its own or one Vitrine runs. */
export const insideSession = (): boolean =>
  !!(process.env.CLAUDE_CODE_SESSION_ID || process.env[TERMINAL_ENV]);

/**
 * Ends the command inside a Claude Code session, with where the owner does it: `what` names what
 * only they change ("a login is something"), `command` how they do it in their own terminal.
 */
export function refuseInSession(what: string, place: string, command: string): void {
  if (!insideSession()) return;
  die(
    `${what} only the owner changes: in ${place}, or with ${command} outside a Claude Code session`,
    2,
  );
}

/**
 * Tells the owner what a command run inside a session did to Vitrine itself (tellOwnerOfAct). It
 * never holds that command up: with a store that cannot be opened only the notice is lost.
 */
export function tellOfAct(act: OwnerToldAct): void {
  if (!insideSession() || !existsSync(dbPath())) return;
  try {
    tellOwnerOfAct(open(), act);
  } catch (error) {
    warn(`the owner was not told: ${error instanceof Error ? error.message : error}`);
  }
}

/** The Claude session that runs the command; null at a shell, or when it cannot be told. */
function callerId(): string | null {
  if (process.env.CLAUDE_CODE_SESSION_ID) return process.env.CLAUDE_CODE_SESSION_ID;
  const terminal = process.env[TERMINAL_ENV];
  if (!terminal) return null;
  const db = open();
  try {
    return getHosted(db, terminal)?.claudeSessionId ?? null;
  } finally {
    db.sqlite.close();
  }
}

/**
 * The session a command is about: --session, else the environment's; null when none is named (the
 * owner at a shell). Inside a session, another one's id is refused unless `reads` says which
 * reading use this is.
 */
export function namedSession(input: Input, reads?: ReadsAny): string | null {
  const given = input.str('session');
  const sid = given || process.env.VITRINE_SESSION || process.env.CLAUDE_CODE_SESSION_ID;
  if (!sid) return null;
  if (!/^[\w.-]+$/.test(sid) || /^\.+$/.test(sid)) {
    die(`not a usable session id: ${JSON.stringify(sid)} (letters, digits, - _ and . only)`);
  }
  if (!reads && insideSession() && sid !== callerId()) {
    die(
      `${input.command}: inside a Claude Code session this is about that session alone, not session ${sid}: ` +
        `${given ? 'leave --session out' : 'unset VITRINE_SESSION'}. The owner names another session, ` +
        'in their own terminal outside any session, or does it on that session’s page in Vitrine',
    );
  }
  return sid;
}

/** namedSession, for a command that needs one. */
export function sessionId(input: Input, reads?: ReadsAny): string {
  const sid = namedSession(input, reads);
  if (!sid) {
    die('no session id: pass --session ID (inside Claude Code it is $CLAUDE_CODE_SESSION_ID)');
  }
  return sid;
}

/**
 * Refuses, inside a Claude Code session, a change to what the owner said themselves in Vitrine:
 * the question they answered (its words, their answer, or opening it again), their own word on
 * the work ("Looks right", "Not right") and the session's report of their check once they
 * confirmed it or said it is not what they said. All show as theirs, so a session that changed one would
 * speak for them. Evidence may still be added.
 */
export function keepOwnersWord(command: string, record: WorkRecord, patch: object): void {
  if (!insideSession() || Object.keys(patch).every((key) => key === 'evidence')) return;
  const answered = record.kind === 'question' && record.closedBy === 'owner';
  const said = record.kind === 'human' && (record.createdBy === 'owner' || !!record.ownerWord);
  if (!answered && !said) return;
  const what = answered
    ? 'the owner answered this question'
    : record.createdBy === 'owner'
      ? 'the owner wrote this'
      : 'the owner answered this report';
  die(
    `${command}: ${refOf(record)} is not changed inside a Claude Code session: ${what} in Vitrine, and it shows as their word. ` +
      'They change it on the session’s page; what they tell you in the chat is a record of its own (vitrine human)',
  );
}

/** The store, with a row for this session (created on its first publish). */
export function openSession(input: Input, reads?: ReadsAny): { db: Db; sid: string } {
  const sid = sessionId(input, reads);
  const db = open();
  ensureSession(db, sid, { cwd: process.cwd() });
  return { db, sid };
}

export function printView(sid: string): void {
  console.log(`view: ${sessionUrl(sid)}`);
}

/** The `added #N kind "title" (detail)` line. The command prints the view line once, last. */
export function printAdded(
  id: number,
  kind: string,
  title: string | null | undefined,
  detail?: string | null,
): void {
  console.log(`added #${id} ${kind} "${title ?? ''}"${detail ? ` (${detail})` : ''}`);
}

export function warn(message: string): void {
  process.stderr.write(`vitrine: ${sayHere(message)}\n`);
}

export function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** True when `path` is `dir` or inside it. */
const inside = (dir: string, path: string) => {
  const rel = relative(dir, path);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
};

/**
 * A regular file given to a command that keeps its text, by its real path when that is in one of
 * `folders`; else what is wrong with it. For commands with an allow rule: without the check a
 * session reads any file of the owner's through them, past Claude Code's own rules on reading.
 */
export function fileWithin(
  given: string,
  folders: readonly string[],
): { path: string } | { wrong: 'missing' | 'outside' } {
  let path: string;
  try {
    path = realpathSync(resolve(given));
    if (!statSync(path).isFile()) return { wrong: 'missing' };
  } catch {
    return { wrong: 'missing' };
  }
  const real = folders.map((folder) => {
    try {
      return realpathSync(folder);
    } catch {
      return resolve(folder);
    }
  });
  return real.some((folder) => inside(folder, path)) ? { path } : { wrong: 'outside' };
}

/** The text itself, or standard input when it is "-". */
export async function textOrStdin(text: string): Promise<string> {
  return text === '-' ? await Bun.stdin.text() : text;
}

export const TITLE: OptionSpec = {
  name: 'title',
  short: 't',
  type: 'string',
  help: 'what the item shows and in what state, such as "Cart total after removing a coupon"',
};

export const CAPTION: OptionSpec = {
  name: 'caption',
  short: 'c',
  type: 'string',
  help: 'one or two sentences on what this shows and what to look at',
};

export const SECTION: OptionSpec = {
  name: 'section',
  type: 'string',
  metavar: 'NAME',
  help:
    'heading to group the item under on the page, such as "Before", "After" or "Staging"; ' +
    "the title of one of the project's sections puts it in that section (vitrine section lists them)",
};

// ---------------------------------------------------------------- page check

/** Kinds read on their own; every other kind needs a caption saying what to look at. */
const NO_CAPTION_NEEDED = new Set<string>(['link', 'note']);

/** A title that is empty or only the stored file's name. A note's text is its own title. */
const untitled = (item: Item) =>
  item.kind !== 'note' &&
  (!item.title?.trim() || (!!item.meta.source && item.title === basename(item.meta.source)));

const uncaptioned = (item: Item) => !NO_CAPTION_NEEDED.has(item.kind) && !item.caption?.trim();

const ids = (list: Item[]) => list.map((i) => `#${i.id}`).join(' ');

/** "title on #3, caption on #3 #4", or '' when every item has both. */
function itemGaps(list: Item[]): { text: string; fix: string } {
  const title = list.filter(untitled);
  const caption = list.filter(uncaptioned);
  const parts: string[] = [];
  if (title.length > 0) parts.push(`title on ${ids(title)}`);
  if (caption.length > 0) parts.push(`caption on ${ids(caption)}`);
  const flags = [title.length > 0 ? '-t' : '', caption.length > 0 ? '-c' : ''].filter(Boolean);
  return {
    text: parts.join(', '),
    fix: flags.length > 0 ? `vitrine edit ID ${flags.join(' ')}` : '',
  };
}

/**
 * What a session's page and card still lack, as the one line `ls` and `card`
 * end with: the page first, then what the session's task type expects.
 */
export function missingLine(db: Db, sid: string): string {
  const session = getSession(db, sid);
  const list = sessionItems(db, sid);
  const parts: string[] = [];
  const fixes: string[] = [];
  if (list.length === 0) parts.push('items');
  if (!session?.summary) {
    parts.push('summary');
    fixes.push('vitrine summary');
  }
  if (!session?.prUrl) {
    parts.push('PR link');
    fixes.push('vitrine set --pr URL');
  }
  const gaps = itemGaps(list);
  if (gaps.text) {
    parts.push(gaps.text);
    fixes.push(gaps.fix);
  }
  for (const gap of buildCard(db, sid).gaps) {
    parts.push(gap.text);
    if (!fixes.includes(gap.fix)) fixes.push(gap.fix);
  }
  if (parts.length === 0) return 'missing: nothing';
  return `missing: ${parts.join(', ')}${fixes.length > 0 ? ` (${fixes.join(', ')})` : ''}`;
}

/** The card's suggestions on how the work was confirmed, under a soft heading; nothing when none. */
export function printHints(card: Pick<Card, 'hints'>): void {
  if (card.hints.length === 0) return;
  console.log('worth a look (suggestions; skip what does not apply, --na says why):');
  for (const hint of card.hints) console.log(`  ${hint.text} (${hint.fix})`);
}

// ------------------------------------------------------------------ records

export const EVIDENCE: OptionSpec = {
  name: 'evidence',
  short: 'e',
  type: 'string',
  multiple: true,
  metavar: 'ID',
  help: 'an item that proves it, by id (vitrine ls shows them; 12 or #12)',
};

export const FOR: OptionSpec = {
  name: 'for',
  type: 'string',
  multiple: true,
  metavar: 'REF',
  help: 'also make what this publishes evidence of a record, such as c1 or v2 (vitrine card lists them)',
};

/** The item ids given with -e: 12, #12 or 12,13. */
export function itemIdsOf(input: Input): number[] {
  const ids: number[] = [];
  for (const text of input.strs('evidence')) {
    for (const part of text.split(',')) {
      const value = part.trim().replace(/^#/, '');
      if (!/^\d+$/.test(value) || Number(value) <= 0) die(`-e: not an item id: '${part.trim()}'`);
      ids.push(Number(value));
    }
  }
  return [...new Set(ids)];
}

/** The record a short name (c2) or full id names in this session; dies when there is none. */
export function resolveRef(db: Db, sid: string, ref: string): WorkRecord {
  const short = parseRef(ref);
  const record = short
    ? findRecord(db, sid, short.kind, short.position)
    : /^[\w-]{8,64}$/.test(ref)
      ? getRecord(db, ref)
      : null;
  if (!record || record.sessionId !== sid) {
    die(`no record ${ref} in this session (vitrine card lists them)`);
  }
  return record;
}

/** The records named by --for, checked before anything is published. */
export function forRecords(db: Db, sid: string, input: Input): WorkRecord[] {
  return input.strs('for').map((ref) => resolveRef(db, sid, ref));
}

/** Makes published items evidence of the --for records and says so. */
export function attachEvidence(db: Db, records: WorkRecord[], ids: number[]): void {
  if (ids.length === 0) return;
  for (const record of records) {
    const updated = addEvidence(db, record.id, ids, 'agent');
    if (updated) {
      console.log(`evidence: ${ids.map((id) => `#${id}`).join(' ')} -> ${refOf(updated)}`);
    }
  }
}

/** After a publish: one line on stderr naming the new items that lack a title or caption. */
export function hintGaps(db: Db, sid: string, added: number[]): void {
  const fresh = new Set(added);
  const gaps = itemGaps(sessionItems(db, sid).filter((i) => fresh.has(i.id)));
  if (gaps.text) {
    warn(`missing ${gaps.text}; add it: vitrine edit ID -t "what it shows" -c "what to look at"`);
  }
}

// -------------------------------------------------------------- pull requests

// GitHub (and GitHub Enterprise) pull requests, GitLab merge requests.
const PULL_REQUEST = [
  /^(https?:\/\/[^/\s]+\/[^/\s]+\/[^/\s]+\/pull\/\d+)(?:[/?#]\S*)?$/,
  /^(https?:\/\/[^/\s]+\/\S+?\/-\/merge_requests\/\d+)(?:[/?#]\S*)?$/,
];

/** The pull request's own address when the URL points into one, else null. */
export function pullRequestUrl(url: string): string | null {
  for (const pattern of PULL_REQUEST) {
    const match = pattern.exec(url.trim());
    if (match?.[1]) return match[1];
  }
  return null;
}

/**
 * Makes a pull request link the session's PR when it has none. Returns the line to
 * print, or null when the URL is no pull request or is the PR already set.
 */
export function adoptPullRequest(db: Db, sid: string, url: string): string | null {
  const pr = pullRequestUrl(url);
  if (!pr) return null;
  const current = getSession(db, sid)?.prUrl;
  if (current === pr) return null;
  if (current) return `pr: kept ${current} (vitrine set --pr URL changes it)`;
  setSession(db, sid, { prUrl: pr });
  return `pr: ${pr} is now this session's pull request`;
}

// ------------------------------------------------------------------- opening

/** The command that opens a URL in a browser here, or null when there is no display. */
export function browserOpener(
  platform: string,
  env: Record<string, string | undefined>,
  which: (command: string) => string | null,
): string | null {
  if (platform === 'darwin') return which('open');
  if (!env.DISPLAY && !env.WAYLAND_DISPLAY) return null;
  return which('xdg-open');
}
