// `vitrine blocked`: what this session cannot go on without, recorded at once with the exact step
// that lifts it, cleared, and the list of what was refused (docs/blocked.md). It writes the store
// itself, so it works with the server down. Inside a session it is about that session alone, and a
// blocker Vitrine recorded is not the session's to clear.
import { hostedFor } from '../core/answers.ts';
import {
  allOpenBlockers,
  BlockedError,
  blockedEventsOf,
  clearOwn,
  dismissBlocker,
  listBlocked,
  openBlockers,
  recordBlocker,
} from '../core/blocked.ts';
import {
  sessionTitles,
  settleBlockers,
  tellBlocked,
  tellBlocker,
} from '../core/blocked-notices.ts';
import { type Db, open } from '../core/db.ts';
import { BLOCKER_NEEDS, blockerLine, refuserName } from '../shared/blocked-words.ts';
import type { BlockedEvent, Blocker } from '../shared/types.ts';
import { type CommandSpec, die, type Input } from './args.ts';
import { insideSession, namedSession, sessionId } from './common.ts';

function refusing<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof BlockedError) die(`blocked: ${error.message}`);
    throw error;
  }
}

/** The end of an id: enough to name it, as a UUIDv7's start is its time. */
export const shortId = (id: string): string => id.slice(-8);

const clock = (at: number) =>
  new Date(at).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

/** A blocker in the list: `1a2b3c4d merging pull request 99: the safety check refused (3 times, ...)`. */
export function blockerText(b: Blocker): string {
  const often = b.count > 1 ? `${b.count} times, ` : '';
  const by = b.madeBy === 'vitrine' ? ', recorded by Vitrine' : '';
  const step = b.step ? `\n  ${b.step}` : '';
  return `${shortId(b.id)} ${blockerLine(b)} (${often}since ${clock(b.since)}${by})${step}`;
}

/** A refusal in the list: when, by whom, what, and whether it went through after all. */
export const eventText = (e: BlockedEvent): string =>
  [
    `${clock(e.at)}  ${refuserName(e)}  ${e.tool}${e.target ? `: ${e.target}` : ''}`,
    e.reason ? `  ${e.reason}` : null,
    e.liftedAt ? `  went through ${clock(e.liftedAt)}` : null,
  ]
    .filter(Boolean)
    .join('\n');

function list(db: Db, input: Input): void {
  // Inside a session its own; the owner's own terminal reads one, or all.
  const sid = insideSession() ? sessionId(input) : namedSession(input);
  const blockers = sid ? openBlockers(db, sid) : allOpenBlockers(db);
  const events = sid
    ? blockedEventsOf(db, sid).events
    : listBlocked(db, {}, (ids) => sessionTitles(db, ids)).events;
  if (input.flag('json')) {
    console.log(JSON.stringify({ blockers, events }, null, 2));
    return;
  }
  if (blockers.length === 0) console.log('Nothing blocks.');
  for (const b of blockers) console.log(blockerText(b));
  if (events.length > 0) console.log(`\nRefused, newest first:`);
  for (const e of events) console.log(eventText(e));
}

function clear(db: Db, input: Input, ref: string): void {
  if (insideSession()) {
    const cleared = refusing(() => clearOwn(db, sessionId(input), ref));
    settleBlockers(db, [cleared]);
    console.log(`cleared: ${cleared.what}`);
    return;
  }
  const found = allOpenBlockers(db).find((b) => b.id === ref || b.id.endsWith(ref));
  if (!found || ref.length < 4) die(`blocked: no open blocker ${ref} (vitrine blocked --list)`);
  const dismissed = refusing(() => dismissBlocker(db, found.id));
  settleBlockers(db, [dismissed]);
  console.log(`dismissed: ${dismissed.what}`);
}

function blocked(input: Input): void {
  const what = input.str('what');
  const ref = input.str('clear');
  const lists = input.flag('list') || (!what && !ref);
  if ([Boolean(what), Boolean(ref), input.flag('list')].filter(Boolean).length > 1) {
    die('blocked: one at a time: what is blocked, --clear ID or --list');
  }
  if (lists) list(open(), input);
  else if (ref) clear(open(), input, ref);
  else record(input, what ?? '');
}

function record(input: Input, what: string): void {
  const needs = BLOCKER_NEEDS.find((n) => n === (input.str('needs') ?? 'owner'));
  if (!needs) die(`blocked: --needs is one of ${BLOCKER_NEEDS.join(', ')}`);
  const step = input.str('step');
  if (!step)
    die('blocked: say with --step what exactly lifts it: a word to say, a command, a setting');
  const sid = sessionId(input);
  const db = open();
  const hostedId = hostedFor(db, sid)?.id ?? null;
  const { blocker, fresh } = refusing(() =>
    recordBlocker(
      db,
      sid,
      { what, why: input.str('why'), needs, step },
      { hostedId, cwd: process.cwd() },
    ),
  );
  if (fresh) tellBlocker(db, blocker);
  console.log(
    `${shortId(blocker.id)} ${fresh ? 'recorded' : 'recorded before, now in these words'}: the owner sees it at the top of your page. ` +
      'Say it as the first line of your next message too, and do not get it done another way.',
  );
}

/** Words of a refusal that is the owner's to lift, as the command and the routes write them. */
const OWNERS = /\bonly the owner\b|\bthe owner[’']s alone\b|outside (?:a|any) Claude Code session/i;

/**
 * A command refused inside a session because only the owner does it: kept in the list of what was
 * refused. Never fails the command, which has failed already.
 */
export function keepOwnersRefusal(argv: readonly string[], message: string): void {
  const sid = process.env.CLAUDE_CODE_SESSION_ID;
  if (!sid || !OWNERS.test(message)) return;
  try {
    const db = open();
    tellBlocked(db, {
      sessionId: sid,
      hostedId: hostedFor(db, sid)?.id ?? null,
      tool: 'Bash',
      input: { command: `vitrine ${argv.join(' ')}` },
      by: 'vitrine',
      guard: 'owner-only',
      reason: message,
      cwd: process.cwd(),
    });
  } catch {
    // The refusal itself was said.
  }
}

export const BLOCKED: CommandSpec[] = [
  {
    name: 'blocked',
    group: 'records',
    summary: 'Say what this session cannot go on without, and the exact step that lifts it',
    details: [
      'For something that was refused, or that is missing, and without which the task stops: the owner sees ' +
        'it at the top of the session’s page, on its row and in To do, and is told. It is no question and no ' +
        'action item. The same thing again is the same blocker, its count raised.',
      'It clears by itself when what was refused goes through. --clear takes one back that this session ' +
        'recorded; one that Vitrine recorded clears by the action going through, or by the owner.',
      '--list shows what blocks and everything that was refused, with who refused and why: this session’s ' +
        'inside one, else every session’s, or one’s with --session.',
    ],
    examples: [
      'vitrine blocked "merging pull request 99" --why "the safety check refused it" --needs owner --step "say: you may merge pull request 99"',
      "vitrine blocked 'reading the error reports' --needs login --step 'run `gh auth login` in a terminal'",
      'vitrine blocked --clear 1a2b3c4d',
      'vitrine blocked --list',
    ],
    args: [{ name: 'what', help: 'what is blocked, in one line', count: '?' }],
    options: [
      { name: 'why', type: 'string', help: 'why, in the refuser’s own words' },
      {
        name: 'needs',
        type: 'string',
        help: `who or what can lift it: ${BLOCKER_NEEDS.join(', ')} (default owner)`,
      },
      {
        name: 'step',
        type: 'string',
        help: 'the exact step that lifts it: a word to say, the name of a setting, or a command in backticks, which the owner can copy (the whole in single quotes)',
      },
      { name: 'clear', type: 'string', metavar: 'ID', help: 'it is lifted: this blocker clears' },
      { name: 'list', type: 'boolean', help: 'what blocks, and what was refused' },
      { name: 'session', type: 'string', metavar: 'ID', help: 'the session (default: this one)' },
      { name: 'json', type: 'boolean', help: 'with --list: as JSON' },
    ],
    run: blocked,
  },
];
