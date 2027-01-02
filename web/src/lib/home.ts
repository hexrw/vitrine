// The Sessions page's home pane (features/terminal/home-pane.tsx), as plain logic: what needs the
// owner in To do's order, a line each, the since-mark (the server's, lib/read-marks.ts) and the row
// of pictures and videos made after it (docs/web.md, "The home pane").
import { BLOCKED, blockerLine } from '@shared/blocked-words';
import { waitsOnOwner } from '@shared/late-answer';
import type {
  Day,
  HostedSession,
  MilestoneThumb,
  SessionCard,
  SystemAsk,
  TodoBlocker,
  TodoDialog,
  TodoItem,
  TodoResponse,
  TodoSession,
} from '@shared/types';
import type { Marks } from './card-mark';
import { isoDay } from './days';
import { WAITING_FOR_CHECK } from './glossary';
import { HOME } from './glossary-home';
import { REMINDERS } from './glossary-reminders';
import { SYSTEM_ASKS } from './glossary-system';
import { ACTION_KIND, AUTOMATION, IMPROVE_TODO } from './glossary-todo';
import { rowTitle, screenAsk } from './hosted';
import type { MarkOf } from './icons';
import { isArchived } from './lifecycle';
import { displayTitle, lastActive } from './names';
import { asksOnScreen } from './needs-you';
import { checkStateWords } from './owners-word';
import { asksNow } from './session-row';
import { sessionMark } from './session-tint';
import { systemDialog } from './system-asks';
import {
  automationKey,
  blockerKey,
  filterTodo,
  improvementKey,
  reminderKey,
  sessionsToCheck,
  todoSessionTitle,
} from './todo';
import { stateWords, wakeUpsOf } from './wake-ups';

const DAY = 86_400_000;

/** How far back the wall looks at most, whatever the mark says. */
export const WALL_DAYS = 7;
/** Tiles the wall shows before Show all: one row at a desk. */
export const WALL_CAP = 4;

// ---------------------------------------------------------------- needs you

export type NeedsCard =
  | { kind: 'dialog'; key: string; dialog: TodoDialog }
  | { kind: 'system'; key: string; dialog: TodoDialog; ask: SystemAsk }
  | { kind: 'blocker'; key: string; entry: TodoBlocker }
  | { kind: 'item'; key: string; item: TodoItem };

/**
 * What needs the owner, in To do's order: what blocks a session, Claude Code's own dialogs (a question, a held
 * permission), what sessions ask the desktop app to do (`system`), then the open action items and
 * questions as To do lists them (`filterTodo`), without those their sessions went on without.
 */
export function needsCards(
  todo: Pick<TodoResponse, 'items' | 'dialogs' | 'blockers'> | undefined,
  system: readonly SystemAsk[] = [],
): NeedsCard[] {
  if (!todo) return [];
  return [
    ...(todo.blockers ?? []).map(
      (entry): NeedsCard => ({ kind: 'blocker', key: blockerKey(entry), entry }),
    ),
    ...(todo.dialogs ?? []).map(
      (dialog): NeedsCard => ({ kind: 'dialog', key: `dialog-${dialog.session.id}`, dialog }),
    ),
    ...system.map(
      (ask): NeedsCard => ({
        kind: 'system',
        key: `system-${ask.id}`,
        dialog: systemDialog(ask),
        ask,
      }),
    ),
    ...filterTodo(todo.items, 'all')
      .filter((item) => waitsOnOwner(item.record))
      .map((item): NeedsCard => ({ kind: 'item', key: item.record.id, item })),
  ];
}

/** One line of the pane: what a session waits for, or what became of it, and where to go. */
export interface HomeLine {
  key: string;
  /** The session it belongs to: its Claude session's id, else the hosted one's. */
  session: string;
  /** What kind of wait it is ("Question", "Send a message", "Stopped with an error"). */
  what: string;
  /** Its own words: the question, the command, the exit; null when nothing says. */
  text: string | null;
  /** Since when (ms); null when nothing says. */
  at: number | null;
  /** The card that unfolds under it; null when its action leads to the session. */
  card: NeedsCard | null;
  /** The session Vitrine runs, for a line that leads to it. */
  hosted: HostedSession | null;
  /** The session whose checks wait for a look, for a line that leads to them. */
  check: SessionCard | null;
  /**
   * A line decided on To do (a routine, a wake-up held, a reminder, a batch of improvements): its
   * key there, which the address takes, the name of a block no session names, and which it is.
   */
  todo?: { key: string; title: string; kind: 'automation' | 'reminder' | 'improvement' };
}

const hostedKey = (s: HostedSession): string => s.claudeSessionId ?? s.id;

function dialogLine(card: Extract<NeedsCard, { kind: 'dialog' }>): HomeLine {
  const { session, kind, asking, tool, action, waitingFor, since } = card.dialog;
  const base = {
    key: card.key,
    session: session.id,
    at: since ?? null,
    card,
    hosted: null,
    check: null,
  };
  if (kind === 'question') {
    const text = asking?.questions[0]?.question ?? waitingFor;
    return { ...base, what: HOME.waits.question, text: text ?? null };
  }
  if (kind === 'permission') {
    const asked = [tool, action].filter(Boolean).join(', ');
    // Claude's own words when no call is known: "permission to run Bash".
    const said = waitingFor?.replace(/^permission to /i, '') ?? null;
    return { ...base, what: HOME.waits.permission, text: asked || said };
  }
  return { ...base, what: HOME.waits.other, text: waitingFor ?? null };
}

/** "Open here: Open an address: http://localhost:5173/". */
function systemLine(card: Extract<NeedsCard, { kind: 'system' }>): HomeLine {
  const { session, tool, action, since } = card.dialog;
  return {
    key: card.key,
    session: session.id,
    what: card.ask.action === 'propose' ? SYSTEM_ASKS.whatProposed : SYSTEM_ASKS.what,
    text: [tool, action].filter(Boolean).join(': '),
    at: since,
    card,
    hosted: null,
    check: null,
  };
}

function blockerLineOf(card: Extract<NeedsCard, { kind: 'blocker' }>): HomeLine {
  const { blocker, session } = card.entry;
  return {
    key: card.key,
    session: session.id,
    what: BLOCKED,
    text: blockerLine(blocker),
    at: blocker.since,
    card,
    hosted: null,
    check: null,
  };
}

/** The session a card is about. */
export const cardSession = (card: NeedsCard): TodoSession =>
  card.kind === 'item'
    ? card.item.session
    : card.kind === 'blocker'
      ? card.entry.session
      : card.dialog.session;

function itemLine(card: Extract<NeedsCard, { kind: 'item' }>): HomeLine {
  const r = card.item.record;
  return {
    key: card.key,
    session: card.item.session.id,
    what: r.kind === 'question' ? HOME.waits.question : ACTION_KIND[r.actionKind],
    text: r.text,
    at: r.updatedAt,
    card,
    hosted: null,
    check: null,
  };
}

/** A line that leads to a session Vitrine runs. */
const hostedLine = (
  s: HostedSession,
  kind: string,
  line: Pick<HomeLine, 'what' | 'text' | 'at'>,
): HomeLine => ({
  ...line,
  key: `${kind}-${s.id}`,
  session: hostedKey(s),
  card: null,
  hosted: s,
  check: null,
});

/** What To do lists beside the sessions' own items. */
export type HomeTodo = Pick<TodoResponse, 'automation' | 'reminders' | 'improvements'>;

/** Lines that are decided on To do, each with the way to its line there. */
function todoLines(todo: HomeTodo, kinds: 'first' | 'last'): HomeLine[] {
  const line = (
    kind: NonNullable<HomeLine['todo']>['kind'],
    key: string,
    title: string,
    over: Pick<HomeLine, 'what' | 'text' | 'at'> & { session?: string },
  ): HomeLine => ({
    key,
    session: key,
    card: null,
    hosted: null,
    check: null,
    todo: { key, title, kind },
    ...over,
  });
  if (kinds === 'last') {
    return (todo.improvements ?? []).map((e) =>
      line('improvement', improvementKey(e), IMPROVE_TODO.line(e.waiting, e.global), {
        what: IMPROVE_TODO.section,
        text: null,
        at: e.at,
      }),
    );
  }
  return [
    ...(todo.automation ?? []).map((a) =>
      line('automation', automationKey(a), a.title, {
        what: AUTOMATION.kinds[a.kind].what,
        text: a.why || null,
        at: a.at,
        // A wake-up or a carry-on held, and a proposal, is its session's; a routine stands under its own name.
        ...(a.kind === 'wake-held' ||
        a.kind === 'carry-on' ||
        a.kind === 'charter' ||
        (a.kind === 'lesson' && a.sessionId)
          ? { session: a.sessionId ?? automationKey(a) }
          : {}),
      }),
    ),
    ...(todo.reminders ?? []).map((e) =>
      line('reminder', reminderKey(e), e.title, {
        what: REMINDERS.kinds[e.kind],
        text: e.notes,
        at: e.at,
      }),
    ),
  ];
}

/**
 * What "Needs you" lists, the most urgent first: what blocks a session, Claude Code's own dialogs, the sessions Vitrine
 * runs that ask on their own screen before Claude has a status, what sessions ask to have done on
 * this computer, the routines and held wake-ups and the reminders that came due, the open items (`needsCards`), the sessions that wait for the
 * owner's check, newest first, and the improvements to decide. As many lines as `needsYou`
 * (lib/needs-you.ts) counts from the same answers.
 */
export function needsLines(
  cards: readonly NeedsCard[],
  sessions: readonly SessionCard[],
  hosted: readonly HostedSession[],
  todo: HomeTodo = {},
): HomeLine[] {
  const asked = new Set(cards.flatMap((c) => (c.kind === 'dialog' ? [c.dialog.session.id] : [])));
  const screens = asksOnScreen(hosted, asked).map((s) =>
    hostedLine(s, 'screen', {
      what: HOME.waits.other,
      text: screenAsk(s),
      at: s.startedAt,
    }),
  );
  const checks = sessionsToCheck(sessions).map(
    (s): HomeLine => ({
      key: `check-${s.id}`,
      session: s.id,
      what: WAITING_FOR_CHECK,
      text: s.checks ? checkStateWords(s.checks) : null,
      at: s.checks?.at ?? null,
      card: null,
      hosted: null,
      check: s,
    }),
  );
  return [
    ...cards.flatMap((c) => (c.kind === 'blocker' ? [blockerLineOf(c)] : [])),
    ...cards.flatMap((c) => (c.kind === 'dialog' ? [dialogLine(c)] : [])),
    ...screens,
    ...cards.flatMap((c) => (c.kind === 'system' ? [systemLine(c)] : [])),
    ...todoLines(todo, 'first'),
    ...cards.flatMap((c) => (c.kind === 'item' ? [itemLine(c)] : [])),
    ...checks,
    ...todoLines(todo, 'last'),
  ];
}

/**
 * Whose a line is, as the mark its card draws and takes its colour from: the one on that session's
 * card in the list. Null for what no session asks (a routine, a reminder, a batch).
 */
export function homeMark(line: HomeLine, marks: Marks): MarkOf | null {
  const { hosted, check, card, todo } = line;
  if (hosted) return sessionMark(hosted, rowTitle(hosted).name);
  if (check) return marks.session(check.id, displayTitle(check).name);
  if (todo) return line.session === line.key ? null : marks.session(line.session, todo.title);
  const from = card && cardSession(card);
  return from ? marks.session(from.id, todoSessionTitle(from).name) : null;
}

/** A session that stopped with an error keeps its line for a day: after that it is history. */
const STOPPED_FOR = DAY;

/**
 * What stopped or came due without asking anything, so it is not counted under "Needs you": the
 * sessions Vitrine ran that stopped with an error in the last day (newest first), then the
 * wake-ups that are due or held (soonest first). An archived session has no line, nor has a wake-up
 * "Needs you" lists already (`listed`: its id).
 */
export function stoppedOrDue(
  hosted: readonly HostedSession[],
  now: number,
  listed: ReadonlySet<string> = new Set(),
): HomeLine[] {
  const live = hosted.filter((s) => !isArchived(s));
  const stopped = live
    .filter(
      (s) =>
        s.state === 'exited' && s.exitReason === 'crashed' && now - (s.exitedAt ?? 0) < STOPPED_FOR,
    )
    .sort((a, b) => (b.exitedAt ?? 0) - (a.exitedAt ?? 0))
    .map((s) =>
      hostedLine(s, 'stopped', {
        what: HOME.waits.stopped,
        text: HOME.exit(s.exitCode),
        at: s.exitedAt,
      }),
    );
  const wakes = live
    .flatMap((s) => {
      const due = wakeUpsOf(s).find(
        (w) => (w.state === 'held' || w.at <= now) && !listed.has(w.id),
      );
      return due ? [{ s, due }] : [];
    })
    .sort((a, b) => a.due.at - b.due.at)
    .map(({ s, due }) =>
      hostedLine(s, 'wake', {
        what: HOME.waits.wakeUp,
        text: [stateWords(due, now), due.note].filter(Boolean).join(' '),
        at: Math.min(due.at, now),
      }),
    );
  return [...stopped, ...wakes];
}

/** Lines a list of the pane shows before Show all. */
export const LINE_CAP = 8;

/**
 * A line's words: the question, the command as a question (as the session's row in the list says
 * it), the item's own text; with what kind of wait it is only where the words alone do not say.
 * What is decided on To do is named as it is there: the routine, the reminder.
 */
export function lineTitle(line: HomeLine): string {
  if (line.todo) return line.todo.title;
  // The session whose checks wait, as To do names the line.
  if (line.check) return displayTitle(line.check).name;
  // What a session asks to have done here names itself: "Open an address: http://localhost:5173/".
  if (line.card && line.card.kind !== 'dialog') return line.text ?? line.what;
  const asks = line.card?.kind === 'dialog' ? asksNow(line.card.dialog) : null;
  return asks ?? (line.text ? `${line.what}: ${line.text}` : line.what);
}

/**
 * Under the name of what is decided on To do, and of a session whose checks wait: what kind it is,
 * then why it waits. Null for a batch of improvements, whose name says both.
 */
export const todoSecond = (line: HomeLine): string | null =>
  line.todo?.kind === 'improvement' ? null : [line.what, line.text].filter(Boolean).join(' · ');

/** A session stands still until this is answered: its mark is the diamond, any other's a ring. */
export const holdsUp = (line: Pick<HomeLine, 'card' | 'hosted'>): boolean =>
  line.card?.kind === 'blocker' ||
  line.card?.kind === 'dialog' ||
  // The session goes on while the action it proposed is unread.
  (line.card?.kind === 'system' && line.card.ask.action !== 'propose') ||
  line.hosted !== null;

/** What works now, as the board counts it (boardTally): the latest active first. */
export const workingNow = (sessions: readonly SessionCard[]): SessionCard[] =>
  sessions
    .filter((s) => s.status === 'busy' && !s.archived)
    .sort((a, b) => lastActive(b) - lastActive(a));

/**
 * Whether the Sessions page with no session open shows the home pane rather than its intro:
 * whenever something needs the owner (`needs`: needsCards' count, whoever runs the session,
 * Vitrine or a terminal of the owner's own), and while Vitrine runs a session or its list is still
 * loading (`hosted`: how many, null until known). No session run by Vitrine and nothing needing
 * the owner: the intro, which says how to start one.
 */
export const homeShows = (hosted: number | null, needs: number): boolean =>
  needs > 0 || hosted !== 0;

// ---------------------------------------------------------------- the since-mark

/** Since when the wall shows what is new: the mark, else the last day; a week back at most. */
export function sinceOf(seen: number | null, now: number): number {
  return Math.max(seen ?? now - DAY, now - WALL_DAYS * DAY);
}

/** The days the wall asks the day view for (GET /api/days), from the mark's day to today. */
export function wallRange(since: number, now: number): { from: string; to: string } {
  return { from: isoDay(since), to: isoDay(now) };
}

// ---------------------------------------------------------------- the wall

export interface WallItem {
  itemId: number;
  sessionId: string;
  kind: 'image' | 'video';
  /** The item's title; null when it has none. */
  title: string | null;
  at: number;
  /** An image's thumbnail or a video's poster; null for a video without one. */
  thumb: MilestoneThumb | null;
}

/**
 * The pictures and videos added after `since`, across sessions, from the day view's item
 * milestones: newest first, each once. An image always has a picture; a video may lack a poster.
 */
export function newItems(days: readonly Pick<Day, 'milestones'>[], since: number): WallItem[] {
  const seen = new Set<number>();
  const out: WallItem[] = [];
  for (const day of days) {
    for (const m of day.milestones) {
      if (m.kind !== 'item' || m.at <= since) continue;
      const kind = m.itemKind;
      if (kind !== 'image' && kind !== 'video') continue;
      const thumb = m.thumb ?? null;
      if (kind === 'image' && !thumb) continue;
      const itemId = Number(m.ref);
      if (!Number.isInteger(itemId) || seen.has(itemId)) continue;
      seen.add(itemId);
      out.push({ itemId, sessionId: m.sessionId, kind, title: m.text, at: m.at, thumb });
    }
  }
  return out.sort((a, b) => b.at - a.at || b.itemId - a.itemId);
}

/**
 * The wall's tiles: the newest video first (it shows the most), then the rest newest first, `shown`
 * of them. `items` come newest first (newItems).
 */
export function wallTiles(items: readonly WallItem[], shown: number = WALL_CAP): WallItem[] {
  const video = items.find((i) => i.kind === 'video');
  const ordered = video ? [video, ...items.filter((i) => i !== video)] : [...items];
  return ordered.slice(0, Math.max(0, shown));
}
