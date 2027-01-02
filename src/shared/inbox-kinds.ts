// The kinds of notification the Inbox holds (docs/inbox.md): what each is called, how loud it is
// by default and whether it is on until the owner mutes it. The settings registry lists them for
// `inboxMuted`, the server checks what a session may send against them, and the Inbox page takes
// their labels from here. Which mark a kind's line has is the web app's (web/src/lib/inbox.ts).
import type { InboxPage, InboxSeverity } from './types.ts';

export interface InboxKindInfo {
  kind: string;
  /** The kind's name on every screen: one or two words. */
  label: string;
  /** One line: what raises it. */
  description: string;
  /** How loud it is when the raiser does not say. */
  severity: InboxSeverity;
  /** On until the owner mutes it (Settings, Inbox). */
  on: boolean;
  /** Who raises it: Vitrine itself, or a session (`vitrine notify`) and the API. */
  from: 'vitrine' | 'session';
  /** Housekeeping: quiet until the owner says otherwise (`inboxQuiet`). */
  quiet?: true;
  /**
   * Only the owner clears it, on the Inbox page on this Mac: no session, command, agent of
   * Vitrine's or paired device dismisses it, and it cannot be muted.
   */
  ownerOnly?: true;
  /**
   * It tells the owner what a session, or Vitrine for one, did by itself: no session, command run
   * in one or agent of Vitrine's marks, dismisses or mutes it. The owner does, on any page.
   */
  ownerMarks?: true;
}

/** Every kind, in the order Settings lists them: what sessions send, then Vitrine's own. */
export const INBOX_KINDS: readonly InboxKindInfo[] = [
  {
    kind: 'note',
    label: 'Note',
    description: 'Something a session or a script tells you with vitrine notify.',
    severity: 'info',
    on: true,
    from: 'session',
  },
  {
    kind: 'done',
    label: 'Done',
    description: 'A session says a piece of work is finished.',
    severity: 'info',
    on: true,
    from: 'session',
  },
  {
    kind: 'problem',
    label: 'Problem',
    description: 'A session says something went wrong that you should know about.',
    severity: 'warning',
    on: true,
    from: 'session',
  },
  {
    kind: 'answer',
    label: 'Answer not sent',
    description:
      'An answer you gave could not be sent now; it waits for the session’s next prompt.',
    severity: 'warning',
    on: true,
    from: 'vitrine',
  },
  {
    kind: 'resumed',
    label: 'Resumed after a restart',
    description:
      'A forced restart stopped a session and Vitrine resumed it; a warning when it cut off a turn.',
    severity: 'notice',
    on: true,
    from: 'vitrine',
    quiet: true,
  },
  {
    kind: 'slept',
    label: 'Slept when idle',
    description: 'Sessions nobody used for the idle limit were put to sleep.',
    severity: 'info',
    on: false,
    from: 'vitrine',
    quiet: true,
  },
  {
    kind: 'archived',
    label: 'Archived',
    description:
      'Sessions nobody touched for the archive limit, or whose folder is gone, were archived, or one archived itself.',
    severity: 'info',
    on: true,
    from: 'vitrine',
    quiet: true,
  },
  {
    kind: 'helper-limit',
    label: 'Helper limit',
    description: 'The helper used its daily limit and waits for tomorrow.',
    severity: 'notice',
    on: true,
    from: 'vitrine',
  },
  {
    kind: 'master-limit',
    label: 'Master limit',
    description: 'The master used its daily limit and waits for tomorrow.',
    severity: 'notice',
    on: true,
    from: 'vitrine',
  },
  {
    kind: 'master-checkin',
    label: 'Check-in',
    description:
      'The master wrote a check-in at one of its set times; a newer one replaces it while it waits.',
    severity: 'info',
    on: true,
    from: 'vitrine',
  },
  {
    kind: 'plugin-update',
    label: 'Plugin update',
    description: 'A newer version of an installed plugin is in its marketplace.',
    severity: 'info',
    on: true,
    from: 'vitrine',
    quiet: true,
  },
  {
    kind: 'cache',
    label: 'Cache expiring',
    description:
      'A session waiting on you is about to lose its prompt cache; one a day per session.',
    severity: 'notice',
    on: false,
    from: 'vitrine',
  },
  {
    kind: 'store',
    label: 'Store updated',
    description: 'An update moved the store to a new schema.',
    severity: 'info',
    on: true,
    from: 'vitrine',
    quiet: true,
  },
  {
    kind: 'daemon',
    label: 'Daemon restarted',
    description: 'The session daemon restarted, so the sessions it ran were put to sleep.',
    severity: 'notice',
    on: true,
    from: 'vitrine',
    quiet: true,
  },
  {
    kind: 'heavy-use',
    label: 'Heavy use',
    description:
      'A session, or one of its subagents, costs far more than yours usually do; once per step, a warning at the higher ones.',
    severity: 'notice',
    on: true,
    from: 'vitrine',
  },
  {
    kind: 'plan-limit',
    label: 'Plan limit',
    description:
      'A window of your Claude plan (5 hours, the week, a model’s week) is near its limit or reached it; once per window until it resets.',
    severity: 'warning',
    on: true,
    from: 'vitrine',
  },
  {
    kind: 'plan-held',
    label: 'Waits for the plan’s limits',
    description:
      'Work that starts by itself (a routine, a wake-up, a session another session starts, a long-living session’s going on) is held back so that some of the 5-hour window stays yours: when it runs by itself is in it, said once. Also when a plan limit stopped a session again right after it was carried on, or did not say when it resets.',
    severity: 'info',
    on: true,
    from: 'vitrine',
  },
  {
    kind: 'import',
    label: 'Sessions to import',
    description:
      'Claude sessions running in another tool that Vitrine could bring over; said once, the first time it sees them.',
    severity: 'info',
    on: true,
    from: 'vitrine',
    quiet: true,
  },
  {
    kind: 'wake-held',
    label: 'Wake-up held',
    description:
      'A wake-up a session asked for was not delivered: a cap, scheduling turned off, missed while the Mac slept for over a week, or the session runs elsewhere. Its note is in it.',
    severity: 'notice',
    on: true,
    from: 'vitrine',
  },
  {
    kind: 'start-held',
    label: 'Starts held',
    description:
      'This machine is under load, so a routine, a wake-up, a session started by a session or the heavy slot waits. Said once while it lasts, and once more after half an hour.',
    severity: 'notice',
    on: true,
    from: 'vitrine',
  },
  {
    kind: 'mac-slept',
    label: 'Mac slept during work',
    description:
      'This Mac went to sleep while sessions were working, which stood still until it woke: from when to when, and how many. Once per sleep, with a link to Keep this Mac awake.',
    severity: 'notice',
    on: true,
    from: 'vitrine',
  },
  {
    kind: 'daemon-restart',
    label: 'Session daemon restart',
    description:
      'A session asked to restart the session daemon when nothing works, with what that waits for and Cancel; that it was restarted, and how many sessions were brought back; that no quiet moment came in time, or that it failed. One per request.',
    severity: 'info',
    on: true,
    from: 'vitrine',
    ownerMarks: true,
  },
  {
    kind: 'after-sleep',
    label: 'Carry on held',
    description:
      'A session stopped when this Mac slept mid-response and Vitrine did not carry it on by itself: its cache had expired, it would cost more than a wake-up may spend, or it was carried on three times in a day. One per session, the newest replacing the older.',
    severity: 'notice',
    on: true,
    from: 'vitrine',
  },
  {
    kind: 'long-stopped',
    label: 'Long-living session stopped',
    description:
      'A long-living session does not go on by itself any more: it needs your answer, a budget or your plan’s pace was reached, nothing came of its work, or something is wrong that only you can put right. One per session, the newest replacing the older.',
    severity: 'warning',
    on: true,
    from: 'vitrine',
  },
  {
    kind: 'long-digest',
    label: 'Daily digest',
    description:
      'What a long-living session did since the last one: steps done, lessons learned, each with Undo, where it is stuck, what it spent and which way its score goes. One per session and day, at the hour set in Settings, Sessions; none for a day it did not work. Also for a routine that keeps a memory, when its runs learned something.',
    severity: 'info',
    on: true,
    from: 'vitrine',
  },
  {
    kind: 'wake-limit',
    label: 'Wake-up limit',
    description:
      'A woken session reached its spend limit for the wake-up: it was asked to stop and put to sleep.',
    severity: 'notice',
    on: true,
    from: 'vitrine',
  },
  {
    kind: 'wake-nothing',
    label: 'Waited for nothing',
    description:
      'A session waited for something (a pull request’s checks, a file, another session, a check command) and its last moment came first. It is woken all the same, and told so.',
    severity: 'notice',
    on: true,
    from: 'vitrine',
  },
  {
    kind: 'wake-owner',
    label: 'Wake-up for you',
    description:
      'A session Vitrine does not run asked to be woken; it cannot be, so its note comes to you at the time.',
    severity: 'notice',
    on: true,
    from: 'vitrine',
  },
  {
    kind: 'reminder-due',
    label: 'Reminder',
    description:
      'A reminder came due: it waits in To do until you mark it done or snooze it. Said once per time it comes.',
    severity: 'notice',
    on: true,
    from: 'vitrine',
  },
  {
    kind: 'event-start',
    label: 'Event',
    description: 'An event starts now, or soon when it gives a notice ahead.',
    severity: 'notice',
    on: true,
    from: 'vitrine',
  },
  {
    kind: 'work-finished',
    label: 'Work finished',
    description:
      'A session worked for a while and ended while you were not looking: how long it took and what it ended with. One per session, the newest replacing the older.',
    severity: 'info',
    on: true,
    from: 'vitrine',
  },
  {
    kind: 'routine-finished',
    label: 'Routine finished',
    description:
      'A routine’s run ended: how long it worked and what it spent, or a script’s exit code and last lines, for routines set to tell you always. Once too when a routine reached its last day or its last run.',
    severity: 'info',
    on: true,
    from: 'vitrine',
  },
  {
    kind: 'routine-failed',
    label: 'Routine failed',
    description:
      'A routine’s run failed, could not start, reached its time, spend or deadline, or was refused by a cap or the switch (the cap and its setting are named).',
    severity: 'notice',
    on: true,
    from: 'vitrine',
  },
  {
    kind: 'routine-waiting',
    label: 'Routine waits for you',
    description: 'A routine’s run has waited an hour on a question or a permission prompt.',
    severity: 'notice',
    on: true,
    from: 'vitrine',
  },
  {
    kind: 'routine-paused',
    label: 'Routine paused itself',
    description:
      'Three runs of a routine in a row failed or reached a limit, or one failed in a way that cannot pass (its folder, its command or a login is gone), so it paused itself; nothing runs until you resume it.',
    severity: 'notice',
    on: true,
    from: 'vitrine',
  },
  {
    kind: 'routine-missed',
    label: 'Routine missed its time',
    description:
      'A routine came due while the Mac slept or Vitrine was not running and is set to ask: run it now from its page, or leave it.',
    severity: 'notice',
    on: true,
    from: 'vitrine',
  },
  {
    kind: 'routine-proposed',
    label: 'Routine proposed',
    description:
      'A session proposed a routine. Nothing runs until you accept it on the Routines page.',
    severity: 'notice',
    on: true,
    from: 'vitrine',
  },
  {
    kind: 'auto-accepted',
    label: 'Accepted by itself',
    description:
      'Vitrine accepted a session’s permission prompt for you (Settings, Permission prompts); one a day per session, counting them.',
    severity: 'info',
    on: true,
    from: 'vitrine',
    ownerMarks: true,
  },
  {
    kind: 'auto-declined',
    label: 'Declined while away',
    description:
      'A permission prompt nobody answered was declined while you were away (Settings, Permission prompts). Allow it now lets the session run that one command and tells it so.',
    severity: 'notice',
    on: true,
    from: 'vitrine',
    ownerMarks: true,
  },
  {
    kind: 'never-run',
    label: 'Never run',
    description:
      'A session tried a command on your never-run list and was refused; once per session and line of the list.',
    severity: 'warning',
    on: true,
    from: 'vitrine',
    ownerMarks: true,
  },
  {
    kind: 'blocked',
    label: 'Blocked',
    description:
      'A session cannot go on with something: what, why, and the step that lifts it. Once per blocker; read by itself once it is lifted.',
    severity: 'warning',
    on: true,
    from: 'vitrine',
    ownerMarks: true,
  },
  {
    kind: 'unanswered',
    label: 'Still waiting for you',
    description:
      'A question or a permission prompt nobody answered, told again after a while and a last time some hours later (Settings, Sessions).',
    severity: 'notice',
    on: true,
    from: 'vitrine',
  },
  {
    kind: 'session-sent',
    label: 'Session to session',
    description:
      'A session sent a prompt or keys to another session, one it did not start, or stopped, archived, renamed, woke or brought it back, with a command; one of each per pair of sessions, counting them. Or it took Vitrine’s hooks out of Claude Code.',
    severity: 'notice',
    on: true,
    from: 'vitrine',
    ownerMarks: true,
  },
  {
    kind: 'team-made',
    label: 'Team made',
    description:
      'A session made a team of itself and of sessions it started; Undo ends the team, its sessions stay.',
    severity: 'notice',
    on: true,
    from: 'vitrine',
    ownerMarks: true,
  },
  {
    kind: 'team-limit',
    label: 'Team writes a lot',
    description:
      'The sessions of a team wrote to one another as often as they may in an hour or a day; what came after was refused. Once per team and hour.',
    severity: 'notice',
    on: true,
    from: 'vitrine',
    ownerMarks: true,
  },
  {
    kind: 'team-paused',
    label: 'Team paused',
    description:
      'A team used up its budget for the day, so nothing starts by itself in its sessions until the next day, or until you say so.',
    severity: 'notice',
    on: true,
    from: 'vitrine',
    ownerMarks: true,
  },
  {
    kind: 'improve-applied',
    label: 'Improvements applied',
    description:
      'Approved improvements were written to their files (the global instructions, a skill, a project’s); Undo is on the Improvements page.',
    severity: 'notice',
    on: true,
    from: 'vitrine',
  },
  {
    kind: 'improve-prune',
    label: 'Prune batch waiting',
    description:
      'The reviewer looked again at rules the loop added past their review date and proposes changes; decide them on the Improvements page.',
    severity: 'notice',
    on: true,
    from: 'vitrine',
  },
  {
    kind: 'prompt-audit',
    label: 'Prompt audit',
    description:
      'The monthly check of what Claude Code is told on this Mac found something new, listed on the Improvements page; or it did not finish, and why.',
    severity: 'notice',
    on: true,
    from: 'vitrine',
  },
  {
    kind: 'remote-access',
    label: 'Remote access',
    description:
      'Remote access was turned on, or a device was paired or a computer linked with this Mac, and from where; or it went off by itself.',
    severity: 'warning',
    on: true,
    from: 'vitrine',
    ownerOnly: true,
  },
  {
    kind: 'remote-device',
    label: 'Paired devices',
    description:
      'A paired device was revoked, or a link with a computer ended, from Settings or by itself.',
    severity: 'notice',
    on: true,
    from: 'vitrine',
  },
  {
    kind: 'vault',
    label: 'Vault',
    description:
      'A session asked for a login or a code while the vault was locked (one, folded), or added a login to it.',
    severity: 'notice',
    on: true,
    from: 'vitrine',
  },
];

/** The kind's description, or undefined for a kind this build does not know. */
export const inboxKind = (kind: string): InboxKindInfo | undefined =>
  INBOX_KINDS.find((k) => k.kind === kind);

/** The title of one notice that stands for `n` of a kind raised at once. */
export function togetherTitle(kind: string, n: number): string {
  switch (kind) {
    case 'resumed':
      return `Resumed ${n} sessions after a restart`;
    case 'plugin-update':
      return `${n} plugin updates are available`;
    case 'wake-held':
      return `${n} wake-ups held`;
    case 'routine-missed':
      return `${n} routines missed their time`;
    default:
      return `${inboxKind(kind)?.label ?? kind}: ${n} at once`;
  }
}

/** The kinds only the owner clears, on the page; they cannot be muted. */
export const OWNER_KINDS: readonly string[] = INBOX_KINDS.filter((k) => k.ownerOnly).map(
  (k) => k.kind,
);

/** Those, and the ones no session or agent marks, dismisses or mutes. */
export const OWNER_MARKED: readonly string[] = INBOX_KINDS.filter(
  (k) => k.ownerOnly || k.ownerMarks,
).map((k) => k.kind);

/** The kinds a session (or the API) may send. */
export const SENT_KINDS: readonly string[] = INBOX_KINDS.filter((k) => k.from === 'session').map(
  (k) => k.kind,
);

/** The kinds muted until the owner says otherwise: the default of `inboxMuted`. */
export const MUTED_BY_DEFAULT: readonly string[] = INBOX_KINDS.filter((k) => !k.on).map(
  (k) => k.kind,
);

/** The kinds that arrive read until the owner says otherwise: the default of `inboxQuiet`. */
export const QUIET_BY_DEFAULT: readonly string[] = INBOX_KINDS.filter((k) => k.quiet).map(
  (k) => k.kind,
);

/** The pages a notification may point at by name, and where each is. */
export const INBOX_PAGES: Record<InboxPage, { label: string; path: string }> = {
  board: { label: 'Everything', path: '/everything' },
  unread: { label: 'Unread', path: '/everything?unread=true' },
  inbox: { label: 'Inbox', path: '/inbox' },
  todo: { label: 'To do', path: '/todo' },
  sessions: { label: 'Sessions', path: '/sessions' },
  skills: { label: 'Skills', path: '/skills' },
  plugins: { label: 'Plugins', path: '/skills/plugins' },
  projects: { label: 'Projects', path: '/projects' },
  days: { label: 'Day by day', path: '/days' },
  usage: { label: 'Usage', path: '/usage' },
  /** Every Claude subscription's limits, a page under Usage. */
  limits: { label: 'Plan limits', path: '/usage/limits' },
  storage: { label: 'Storage and backup', path: '/storage' },
  trash: { label: 'Trash', path: '/trash' },
  settings: { label: 'Settings', path: '/settings' },
  /** Remote access's group in Settings, found by its search. */
  'remote-access': { label: 'Remote access', path: '/settings?q=Remote%20access' },
  /** The linked computers' group in Settings. */
  computers: { label: 'Computers', path: '/settings?group=computers' },
  /** The import's row in Settings (Sessions), found by its search. */
  'herdr-import': { label: 'Import from herdr', path: '/settings?q=herdr' },
  /** The session daemon's row there, with Cancel while a restart waits. */
  'daemon-restart': {
    label: 'Restart the session daemon',
    path: '/settings?q=Restart%20the%20session%20daemon',
  },
  agenda: { label: 'Agenda', path: '/agenda' },
  routines: { label: 'Routines', path: '/routines' },
  improvements: { label: 'Improvements', path: '/improvements?view=batches' },
  /** The suggestions themselves, New first; and the Reviewer view, where the prompt audit is. */
  'improvements-new': { label: 'Improvements', path: '/improvements' },
  'improvements-reviewer': { label: 'Improvements', path: '/improvements?view=reviewer' },
  master: { label: 'Master', path: '/master' },
};

export const isInboxPage = (value: string): value is InboxPage => Object.hasOwn(INBOX_PAGES, value);

/** Severities, quietest first. */
export const INBOX_SEVERITIES: readonly InboxSeverity[] = ['info', 'notice', 'warning'];
