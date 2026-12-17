// `vitrine remind`: a reminder (something for the owner to do at a time; it lands in their To do)
// or an event (something that happens; noted in their Inbox), made by a session or the owner
// (docs/scheduling.md, "Reminders and events").
//   remind (--at WHEN | --in DURATION) [--repeat RULE] [--event [--until WHEN] [--before NOTICE]] TITLE
//   remind --list [--all] [--json]     remind --done ID     remind --cancel ID
// It writes its rows itself, as `vitrine wake` does; the server's clock fires them. A session
// ($CLAUDE_CODE_SESSION_ID or $VITRINE_TERMINAL) makes them for the owner within the caps
// (Settings, Scheduling) and sees and changes only its own; the owner, outside a session, is not
// capped. Exit codes: 0 done, 2 refused by a cap, 1 otherwise.
import { open } from '../core/db.ts';
import { getHosted, TERMINAL_ENV } from '../core/hosted.ts';
import {
  agenda,
  cancelReminder,
  createReminder,
  dayStart,
  doneReminder,
  madeBySessions,
  matchReminders,
  type NewReminder,
  NOTICES_MS,
  reminderLimits,
  reminderRefusal,
  sessionReminderRefusal,
} from '../core/reminders.ts';
import { getSettings } from '../core/settings.ts';
import { ensureSession } from '../core/store.ts';
import {
  localZone,
  parseRepeat,
  parseTimePhrase,
  type Repeat,
  repeatWords,
} from '../shared/repeat.ts';
import { whenText } from '../shared/time-format.ts';
import type { ReminderEntry } from '../shared/types.ts';
import { parseDuration } from '../shared/when.ts';
import { type CommandSpec, die, type Input } from './args.ts';
import { fromNow } from './wake.ts';

const EXIT_REFUSED = 2;

/** The Claude session that runs the command, when it runs in one; null for the owner. */
function sessionOf(input: Input): string | null {
  const sid =
    input.str('session') || process.env.VITRINE_SESSION || process.env.CLAUDE_CODE_SESSION_ID;
  if (!sid) return null;
  if (!/^[\w.-]+$/.test(sid) || /^\.+$/.test(sid)) {
    die(`not a usable session id: ${JSON.stringify(sid)} (letters, digits, - _ and . only)`, 1);
  }
  return sid;
}

function timeOf(input: Input, now: number): { at: number; repeat: Repeat | null } {
  const inText = input.str('in');
  const atText = input.str('at');
  if ((inText === undefined) === (atText === undefined)) {
    die('give one of --at WHEN ("tomorrow 9", "fri 14:00") or --in DURATION (45m, 2h)', 1);
  }
  if (inText !== undefined) {
    const ms = parseDuration(inText);
    if (ms === null)
      die(`--in ${inText}: not a duration (45m, 2h, 1d, 1h30m, "6 minutes", "1 hour 30 min")`, 1);
    return { at: now + ms, repeat: null };
  }
  const parsed = parseTimePhrase(atText ?? '', now);
  if ('error' in parsed) die(`--at: ${parsed.error}`, 1);
  return parsed;
}

const NOTICES: Record<string, number> = {
  '5m': NOTICES_MS[0],
  '15m': NOTICES_MS[1],
  '60m': NOTICES_MS[2],
  '1h': NOTICES_MS[2],
  '1d': NOTICES_MS[3],
};

function set(input: Input): void {
  const sid = sessionOf(input);
  const now = Date.now();
  const time = timeOf(input, now);
  let repeat = time.repeat;
  const repeatText = input.str('repeat');
  if (repeatText !== undefined) {
    const parsed = parseRepeat(repeatText);
    if ('error' in parsed) die(`--repeat: ${parsed.error}`, 1);
    repeat = parsed.repeat;
  }
  const title = (input.str('title') ?? '').trim();
  if (!title) die('give the title: what the owner should do, or what happens', 1);
  const event = input.flag('event');
  let end: number | null = null;
  const until = input.str('until');
  if (until !== undefined) {
    if (!event) die('--until is for an event: add --event', 1);
    const parsed = parseTimePhrase(until, time.at - 1);
    if ('error' in parsed) die(`--until: ${parsed.error}`, 1);
    end = parsed.at;
  }
  const before = input.str('before');
  let notifyBeforeMs: number | null = null;
  if (before !== undefined) {
    if (!event) die('--before is for an event: add --event', 1);
    const ms = NOTICES[before.trim().toLowerCase()];
    if (ms === undefined) die(`--before ${before}: 5m, 15m, 1h or 1d`, 1);
    notifyBeforeMs = ms;
  }
  const db = open();
  try {
    const terminal = process.env[TERMINAL_ENV];
    const hosted = sid && terminal ? getHosted(db, terminal) : null;
    if (sid) {
      ensureSession(db, sid, { cwd: process.cwd() });
      const settings = getSettings(db);
      const refused = sessionReminderRefusal(
        madeBySessions(db, sid, dayStart(now)),
        reminderLimits(settings),
      );
      if (refused) {
        die(
          `refused: ${refused.why} (setting ${refused.setting}, now ${String(settings[refused.setting] ?? '')}; vitrine settings get ${refused.setting}). ` +
            'vitrine remind --list shows this session’s; only the owner changes the caps (Settings, Scheduling).',
          EXIT_REFUSED,
        );
      }
    }
    const r: NewReminder = {
      kind: event ? 'event' : 'reminder',
      title,
      at: time.at,
      end,
      repeat,
      tz: localZone(),
      notifyBeforeMs,
      sessionId: sid,
      hostedId: hosted && hosted.claudeSessionId === sid ? hosted.id : null,
      createdBy: sid ? 'session' : 'owner',
      createdByRef: sid,
      createdVia: 'command',
    };
    const refused = reminderRefusal(r, now);
    if (refused) die(refused, 1);
    const row = createReminder(db, r, now);
    const at = row.startAt ?? time.at;
    const when = `${whenText(at, {}, now)} (in ${fromNow(at - now)})${repeat ? `, ${repeatWords(repeat)}` : ''}`;
    const whose = sid ? 'the owner’s' : 'your';
    console.log(
      event
        ? `Event ${row.id} set for ${when}: "${row.title}". ${sid ? 'The owner' : 'You'} get${sid ? 's' : ''} an Inbox notification ${notifyBeforeMs ? 'ahead of its start' : 'at its start'}.`
        : `Reminder ${row.id} set for ${when}: "${row.title}". It shows in ${whose} To do then${sid ? ', made by this session' : ''}.`,
    );
    console.log(`vitrine remind --cancel ${row.id} takes it back.`);
  } finally {
    db.sqlite.close();
  }
}

const STATE_WORDS: Record<ReminderEntry['state'], string> = {
  upcoming: 'upcoming',
  due: 'due, in To do',
  snoozed: 'snoozed',
  started: 'started',
  done: 'done',
  cancelled: 'cancelled',
};

function line(v: ReminderEntry, now: number): string {
  const repeat = v.repeat ? `, ${repeatWords(v.repeat)}` : '';
  const kind = v.kind === 'event' ? 'event ' : '';
  return `${v.reminderId}  ${whenText(v.at, {}, now)} (${STATE_WORDS[v.state]}${repeat})  ${kind}"${v.title}"`;
}

function list(input: Input): void {
  const sid = sessionOf(input);
  const db = open();
  try {
    const now = Date.now();
    const mine =
      sid && !input.flag('all') ? new Set(matchReminders(db, '', sid).map((r) => r.id)) : null;
    const items = agenda(db, now).filter((v) => !mine || mine.has(v.reminderId));
    if (input.flag('json')) {
      console.log(JSON.stringify(items, null, 2));
      return;
    }
    if (items.length === 0) {
      console.log(mine ? 'no reminders pending from this session' : 'no reminders pending');
      return;
    }
    for (const v of items) console.log(line(v, now));
  } finally {
    db.sqlite.close();
  }
}

/** The one reminder an id (or a prefix of it) names, among those the caller may change. */
function chosen(input: Input, ref: string): string {
  const sid = sessionOf(input);
  const db = open();
  try {
    const found = matchReminders(db, ref, sid);
    if (found.length === 0) {
      die(`no reminder ${ref}${sid ? ' made by this session' : ''} (vitrine remind --list)`, 1);
    }
    if (found.length > 1) die(`${ref} names more than one reminder: give more of its id`, 1);
    return found[0]?.id ?? '';
  } finally {
    db.sqlite.close();
  }
}

function done(input: Input): void {
  const id = chosen(input, input.str('done') ?? '');
  const db = open();
  try {
    const result = doneReminder(db, id);
    if ('error' in result) die(result.error, 1);
    const next = result.entry ? `; next ${whenText(Number(result.entry.rule), {})}` : '';
    console.log(`${id} done${next}`);
  } finally {
    db.sqlite.close();
  }
}

function cancel(input: Input): void {
  const sid = sessionOf(input);
  const id = chosen(input, input.str('cancel') ?? '');
  const db = open();
  try {
    const result = cancelReminder(db, id, sid ? 'session' : 'owner');
    if ('error' in result) die(result.error, 1);
    console.log(`cancelled ${id}`);
  } finally {
    db.sqlite.close();
  }
}

async function remind(input: Input): Promise<void> {
  if (input.str('cancel') !== undefined) return cancel(input);
  if (input.str('done') !== undefined) return done(input);
  if (input.flag('list')) return list(input);
  return set(input);
}

export const REMIND: CommandSpec[] = [
  {
    name: 'remind',
    group: 'run',
    summary: 'A reminder or event for the owner: in their To do, or their Inbox, at a time',
    details: [
      'A reminder is something the owner should do at a time: it shows in their To do until they ' +
        'mark it done or snooze it, and the Inbox notes it once. An event (--event) is something ' +
        'that happens at a time or over a span (--until): the Inbox notes it at its start, or ' +
        'ahead of it (--before 5m, 15m, 1h, 1d). Not for waking this session: that is vitrine wake.',
      'Times: --at "tomorrow 9", "fri 14:00", "17 dec 10:00", "2026-12-17 09:00", 14:00, "every ' +
        'weekday 9"; --in 45m, 2h, 1d. --repeat daily, weekdays, weekly, monthly, yearly, "every ' +
        'mon,thu", "every 2 weeks". A repeat makes the next one as each comes due.',
      'From a session, it is made for the owner and shows as made by this session; --list, ' +
        '--done and --cancel see this session’s only. Caps (Settings, Scheduling; only the owner ' +
        'changes them): reminders per session per day, and all sessions together per day.',
      'Exit status: 0 done, 2 refused by a cap (the answer names the setting), 1 anything else.',
    ],
    session: true,
    args: [{ name: 'title', count: '?', help: 'what the owner should do, or what happens' }],
    options: [
      {
        name: 'at',
        type: 'string',
        metavar: 'WHEN',
        help: 'a time: "tomorrow 9", "fri 14:00", "every weekday 9"',
      },
      {
        name: 'in',
        type: 'string',
        metavar: 'DURATION',
        help: 'how long from now: 45m, 2h, 1d, "6 minutes"',
      },
      {
        name: 'repeat',
        type: 'string',
        metavar: 'RULE',
        help: 'daily, weekdays, weekly, monthly, yearly, "every mon,thu", "every 2 weeks"',
      },
      {
        name: 'event',
        type: 'boolean',
        help: 'something that happens (Inbox), not something to do (To do)',
      },
      { name: 'until', type: 'string', metavar: 'WHEN', help: 'with --event: when it ends' },
      {
        name: 'before',
        type: 'string',
        metavar: 'NOTICE',
        help: 'with --event: the notice ahead, 5m, 15m, 1h or 1d',
      },
      {
        name: 'list',
        type: 'boolean',
        help: 'pending reminders and events (this session’s, from a session)',
      },
      { name: 'all', type: 'boolean', help: 'with --list: every one' },
      { name: 'json', type: 'boolean', help: 'with --list: as JSON' },
      { name: 'done', type: 'string', metavar: 'ID', help: 'mark a reminder done' },
      { name: 'cancel', type: 'string', metavar: 'ID', help: 'take back a reminder or event' },
    ],
    examples: [
      'vitrine remind --at "tomorrow 9" "Review the release notes for 2.4"',
      'vitrine remind --in 2h "Check that the deploy of PR 412 went out"',
      'vitrine remind --event --at "fri 14:00" --until "fri 16:00" --before 15m "Release window"',
      'vitrine remind --at 9:00 --repeat weekdays "Read the overnight alerts"',
      'vitrine remind --list',
      'vitrine remind --done m-3f2a9c1d',
    ],
    run: remind,
  },
];
