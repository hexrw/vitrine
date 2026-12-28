// The Sessions page's home pane (features/terminal/home-pane.tsx), as plain logic: its one
// sentence, what needs the owner in To do's order, the since-mark (the server's, lib/read-marks.ts)
// and the wall of pictures and videos made after it (docs/web.md, "The home pane").
import type {
  Day,
  HostedSession,
  MilestoneThumb,
  SessionCard,
  TodoDialog,
  TodoItem,
  TodoResponse,
} from '@shared/types';
import { isoDay } from './days';
import { WAITING_FOR_CHECK } from './glossary';
import { HOME } from './glossary-home';
import { REMINDERS } from './glossary-reminders';
import { ACTION_KIND, AUTOMATION, IMPROVE_TODO } from './glossary-todo';
import { screenAsk } from './hosted';
import { isArchived } from './lifecycle';
import { lastActive } from './names';
import { asksOnScreen } from './needs-you';
import { checkStateWords } from './owners-word';
import { automationKey, filterTodo, improvementKey, reminderKey, sessionsToCheck } from './todo';
import { stateWords, wakeUpsOf } from './wake-ups';

const DAY = 86_400_000;

/** How far back the wall looks at most, whatever the mark says. */
export const WALL_DAYS = 7;
/** Tiles the wall shows before Show more, and how many more each press adds. */
export const WALL_CAP = 12;

// ---------------------------------------------------------------- the sentence

export interface HomeCounts {
  /** What needs the owner (lib/needs-you.ts). */
  needs: number;
  /** Sessions working now. */
  working: number;
  images: number;
  videos: number;
}

/**
 * "2 need you. 3 working. 9 new pictures since you last looked, at 08:40.": each part left out
 * when its count is zero, a quiet line when every one is. `at` is the mark as a clock time, null
 * when the owner never marked it (the wall then holds the last day).
 */
export function homeSentence(counts: HomeCounts, at: string | null): string {
  const parts = [
    counts.needs > 0 ? HOME.needs(counts.needs) : null,
    counts.working > 0 ? HOME.working(counts.working) : null,
    counts.images + counts.videos > 0 ? HOME.fresh(counts.images, counts.videos, at) : null,
  ].filter((p): p is string => p !== null);
  return parts.length > 0 ? parts.join(' ') : HOME.quiet;
}

// ---------------------------------------------------------------- needs you

export type NeedsCard =
  | { kind: 'dialog'; key: string; dialog: TodoDialog }
  | { kind: 'item'; key: string; item: TodoItem };

/**
 * What needs the owner, in To do's order: Claude Code's own dialogs (a question, a held
 * permission), then the open action items and questions as To do lists them (`filterTodo`).
 */
export function needsCards(todo: Pick<TodoResponse, 'items' | 'dialogs'> | undefined): NeedsCard[] {
  if (!todo) return [];
  return [
    ...(todo.dialogs ?? []).map(
      (dialog): NeedsCard => ({ kind: 'dialog', key: `dialog-${dialog.session.id}`, dialog }),
    ),
    ...filterTodo(todo.items, 'all').map(
      (item): NeedsCard => ({ kind: 'item', key: item.record.id, item }),
    ),
  ];
}

/** One line of the pane: what a session waits for, or what became of it, and where to go. */
export interface HomeLine {
  key: string;
  /** The session it belongs to: its lines stand together (`homeBlocks`). */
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
   * key there, which the address takes, and the name of a block no session names.
   */
  todo?: { key: string; title: string };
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
    key: string,
    title: string,
    over: Pick<HomeLine, 'what' | 'text' | 'at'> & { session?: string },
  ): HomeLine => ({
    key,
    session: key,
    card: null,
    hosted: null,
    check: null,
    todo: { key, title },
    ...over,
  });
  if (kinds === 'last') {
    return (todo.improvements ?? []).map((e) =>
      line(improvementKey(e), IMPROVE_TODO.section, {
        what: IMPROVE_TODO.line(e.waiting, e.global),
        text: null,
        at: e.at,
      }),
    );
  }
  return [
    ...(todo.automation ?? []).map((a) =>
      line(automationKey(a), a.title, {
        what: AUTOMATION.kinds[a.kind].what,
        text: a.why || null,
        at: a.at,
        // A wake-up or a carry-on held is its session's; a routine stands under its own name.
        ...(a.kind === 'wake-held' || a.kind === 'carry-on'
          ? { session: a.sessionId ?? automationKey(a) }
          : {}),
      }),
    ),
    ...(todo.reminders ?? []).map((e) =>
      line(reminderKey(e), e.title, { what: REMINDERS.kinds[e.kind], text: e.notes, at: e.at }),
    ),
  ];
}

/**
 * What "Needs you" lists, the most urgent first: Claude Code's own dialogs, the sessions Vitrine
 * runs that ask on their own screen before Claude has a status, the routines and held wake-ups and
 * the reminders that came due, the open items (`needsCards`), the sessions that wait for the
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
    ...cards.flatMap((c) => (c.kind === 'dialog' ? [dialogLine(c)] : [])),
    ...screens,
    ...todoLines(todo, 'first'),
    ...cards.flatMap((c) => (c.kind === 'item' ? [itemLine(c)] : [])),
    ...checks,
    ...todoLines(todo, 'last'),
  ];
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

/** One session's lines, the most urgent first. */
export interface HomeBlock {
  /** The session's id (HomeLine.session). */
  key: string;
  lines: HomeLine[];
}

/** Blocks a list of the pane shows before Show all. */
export const BLOCK_CAP = 6;

/** The lines by session: a session comes where its most urgent line would, its lines in order. */
export function homeBlocks(lines: readonly HomeLine[]): HomeBlock[] {
  const blocks = new Map<string, HomeBlock>();
  for (const line of lines) {
    const block = blocks.get(line.session);
    if (block) block.lines.push(line);
    else blocks.set(line.session, { key: line.session, lines: [line] });
  }
  return [...blocks.values()];
}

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

export interface WallTile extends WallItem {
  /** The newest video: twice the size of the others. */
  wide: boolean;
}

export interface WallLayout {
  tiles: WallTile[];
  /** How many Show more would bring. */
  more: number;
  images: number;
  videos: number;
  /** How many sessions made them. */
  sessions: number;
}

/**
 * The wall: the newest video first and twice the size, then the rest newest first, `shown` of
 * them (WALL_CAP, then more with each Show more). `items` come newest first (newItems).
 */
export function wallLayout(items: readonly WallItem[], shown: number = WALL_CAP): WallLayout {
  const video = items.find((i) => i.kind === 'video');
  const ordered = video ? [video, ...items.filter((i) => i !== video)] : [...items];
  const tiles = ordered.slice(0, Math.max(0, shown)).map((i) => ({ ...i, wide: i === video }));
  const videos = items.filter((i) => i.kind === 'video').length;
  return {
    tiles,
    more: ordered.length - tiles.length,
    images: items.length - videos,
    videos,
    sessions: new Set(items.map((i) => i.sessionId)).size,
  };
}
