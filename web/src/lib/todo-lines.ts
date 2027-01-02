// The lines of the To do page (features/todo/todo-page.tsx), as plain data: one line per thing that
// waits, in sections, each with its mark, its words and its second line; which one is current when
// the keys move or the current one leaves; what the filter field keeps. docs/web.md, "To do, the
// frame".
import { BLOCKED, blockerLine } from '@shared/blocked-words';
import { waitsOnOwner } from '@shared/late-answer';
import { systemAct, systemTarget } from '@shared/system-words';
import type {
  AnswerGone,
  ChatRequest,
  HostedSession,
  ReminderEntry,
  SessionCard,
  SystemAsk,
  TodoAutomation,
  TodoBlocker,
  TodoDialog,
  TodoImprovements,
  TodoItem,
  TodoSession,
} from '@shared/types';
import { waitingBySession } from './answers';
import type { Marks } from './card-mark';
import { clockTime } from './format';
import { WAITING_FOR_CHECK } from './glossary';
import { CARD } from './glossary-chat';
import { REMINDERS } from './glossary-reminders';
import { SYSTEM_ASKS } from './glossary-system';
import {
  ACTION_KIND,
  ANSWER,
  AUTOMATION,
  IMPROVE_TODO,
  LATE,
  LATER,
  QUESTION,
  QUESTION_CARD,
  SESSION_ENDED,
} from './glossary-todo';
import { hostedTitle, rowTitle, screenAsk } from './hosted';
import type { MarkOf } from './icons';
import { wentOnWords } from './late-answer';
import { displayTitle } from './names';
import { checkStateWords } from './owners-word';
import type { Ask } from './panel';
import { asksNow } from './session-row';
import { sessionMark } from './session-tint';
import { systemDialog } from './system-asks';
import {
  automationKey,
  blockerKey,
  improvementKey,
  reminderKey,
  sessionEnded,
  sessionWords,
  settledText,
  type TodoGroup,
  type TodoPlace,
  todoSessionTitle,
} from './todo';
import { urgencyReason } from './todo-order';

export type TodoLine =
  /** Claude Code's own dialog, or a request held for the owner. */
  | { kind: 'dialog'; key: string; ask: Ask }
  /** A session that asks on its own screen before Claude has started. */
  | { kind: 'screen'; key: string; hosted: HostedSession }
  /** What a session cannot go on without (docs/blocked.md). */
  | { kind: 'blocker'; key: string; entry: TodoBlocker }
  /** What a session asks to have done on this computer (docs/desktop.md). */
  | { kind: 'system'; key: string; ask: SystemAsk }
  /** A routine, a wake-up or a carry-on that waits for a decision. */
  | { kind: 'automation'; key: string; entry: TodoAutomation }
  | { kind: 'reminder'; key: string; entry: ReminderEntry }
  /** An open or a closed question or action item. */
  | { kind: 'item'; key: string; item: TodoItem }
  /** A session reported done that waits for the owner's look. */
  | { kind: 'check'; key: string; card: SessionCard }
  | { kind: 'improvement'; key: string; entry: TodoImprovements }
  /** A session's answers on their way to it: nothing to do, so not counted. */
  | { kind: 'answers'; key: string; items: TodoItem[]; gone: AnswerGone | null };

export interface TodoSection {
  key: string;
  /** Its heading; null for the one section of an ungrouped list. */
  label: string | null;
  /** The session its items are of: the heading leads to it, and its lines do not name it. */
  session?: TodoSession;
  /** Why it stands where it does, at the heading's right. */
  reason?: string | null;
  lines: TodoLine[];
}

export const itemLine = (item: TodoItem): TodoLine => ({
  kind: 'item',
  key: item.record.id,
  item,
});

const systemLine = (ask: SystemAsk): TodoLine => ({
  kind: 'system',
  key: `system-${ask.id}`,
  ask,
});

export interface TodoOpen {
  asks: readonly Ask[];
  screens: readonly HostedSession[];
  blockers: readonly TodoBlocker[];
  system: readonly SystemAsk[];
  automation: readonly TodoAutomation[];
  reminders: readonly ReminderEntry[];
  /** The open items' groups, in their order (arrangeTodo). */
  groups: readonly TodoGroup[];
  checks: readonly SessionCard[];
  improvements: readonly TodoImprovements[];
  waiting: readonly TodoItem[];
  waitingGone: readonly TodoItem[];
}

/**
 * The open view's sections. First what is stopped until it is answered or decided, or came due; then the items,
 * the most urgent group first; then what can wait: finished work to look at, improvements, the
 * questions their sessions went on without, and the answers on their way.
 */
export function openSections(from: TodoOpen, now: number): TodoSection[] {
  // What a session went on without can wait: apart from the items that hold one up.
  const groups = from.groups.flatMap((g) => {
    const items = g.items.filter((i) => waitsOnOwner(i.record));
    return items.length > 0 ? [{ ...g, items }] : [];
  });
  const wentOn = from.groups.flatMap((g) => g.items.filter((i) => !waitsOnOwner(i.record)));
  const total = (items: readonly TodoItem[]) =>
    waitingBySession(items).reduce((n, g) => n + g.items.length, 0);
  const answers = (items: readonly TodoItem[], kind: string): TodoLine[] =>
    waitingBySession(items).map((g) => ({
      kind: 'answers',
      key: `${kind}-${g.sessionId}`,
      items: g.items,
      gone: kind === 'left' ? (g.items[0]?.session.gone ?? 'archived') : null,
    }));
  const sections: TodoSection[] = [
    {
      key: 'blockers',
      label: BLOCKED,
      lines: from.blockers.map((entry) => ({ kind: 'blocker', key: blockerKey(entry), entry })),
    },
    {
      key: 'asks',
      label: ANSWER.dialogs,
      lines: [
        ...from.asks.map(
          (ask): TodoLine => ({ kind: 'dialog', key: `dialog-${ask.session.id}`, ask }),
        ),
        ...from.screens.map(
          (hosted): TodoLine => ({ kind: 'screen', key: `screen-${hosted.id}`, hosted }),
        ),
      ],
    },
    {
      key: 'system',
      label: SYSTEM_ASKS.section,
      lines: from.system.filter((ask) => ask.action !== 'propose').map(systemLine),
    },
    {
      key: 'proposed',
      label: SYSTEM_ASKS.proposed,
      lines: from.system.filter((ask) => ask.action === 'propose').map(systemLine),
    },
    {
      key: 'automation',
      label: AUTOMATION.section,
      lines: from.automation.map((entry) => ({
        kind: 'automation',
        key: automationKey(entry),
        entry,
      })),
    },
    {
      key: 'reminders',
      label: REMINDERS.todoSection,
      lines: from.reminders.map((entry) => ({
        kind: 'reminder',
        key: reminderKey(entry),
        entry,
      })),
    },
    ...groupSections(groups, now),
    {
      key: 'checks',
      label: WAITING_FOR_CHECK,
      lines: from.checks.map((card) => ({ kind: 'check', key: `check-${card.id}`, card })),
    },
    {
      key: 'improvements',
      label: IMPROVE_TODO.section,
      lines: from.improvements.map((entry) => ({
        kind: 'improvement',
        key: improvementKey(entry),
        entry,
      })),
    },
    { key: 'went-on', label: LATE.section, lines: wentOn.map(itemLine) },
    {
      key: 'answers',
      label: ANSWER.waitingShort(total(from.waiting)),
      lines: answers(from.waiting, 'answers'),
    },
    {
      key: 'left',
      label: ANSWER.left(total(from.waitingGone)),
      lines: answers(from.waitingGone, 'left'),
    },
  ];
  return sections.filter((s) => s.lines.length > 0);
}

/** Groups of items as sections, each with why its first item stands there (open items alone). */
export const groupSections = (groups: readonly TodoGroup[], now: number | null): TodoSection[] =>
  groups.map((g) => {
    const first = g.items[0];
    return {
      key: g.key,
      label: g.label,
      session: g.session,
      reason: first && now !== null && g.label !== null ? urgencyReason(first, now) : null,
      lines: g.items.map(itemLine),
    };
  });

/**
 * How many lines wait on the owner: the page's count. Answers on their way do not, nor does a
 * question its session went on without.
 */
export const countLines = (sections: readonly TodoSection[]): number =>
  sections.reduce(
    (n, s) =>
      n +
      s.lines.filter(
        (l) => l.kind !== 'answers' && (l.kind !== 'item' || waitsOnOwner(l.item.record)),
      ).length,
    0,
  );

// ------------------------------------------------------------------ a line's words

/**
 * What a dialog asks, in one line: its question, its plan, the call it wants allowed as the
 * session's row in the Sessions list asks it ("Run git push?"), or what it waits for. A request
 * held here (`request`) knows its questions and its call before To do's list does, which until then
 * has only Claude Code's "permission to run Bash".
 */
export function dialogWords(
  d: TodoDialog,
  request: Pick<ChatRequest, 'kind' | 'questions' | 'tool' | 'target'> | null = null,
): string {
  if (request?.kind === 'plan' || d.tool === 'ExitPlanMode') return CARD.plan;
  const question = request?.questions?.[0]?.question ?? d.asking?.questions[0]?.question;
  // A held permission is one whatever Claude Code calls its wait.
  const held = request?.kind === 'permission' ? request : null;
  if (d.kind === 'question' && !held) return question ?? d.waitingFor ?? ANSWER.otherWait;
  if (d.kind === 'permission' || held) {
    const tool = held?.tool ?? d.tool;
    const asks = asksNow({ ...d, kind: 'permission', tool, action: held?.target ?? d.action });
    return asks ?? (tool ? CARD.asks(tool) : d.waitingFor || ANSWER.permission);
  }
  return [d.tool, d.action].filter(Boolean).join(': ') || d.waitingFor || ANSWER.otherWait;
}

/** Whether its detail is a card that says the question, the call or what would be opened itself. */
export const saidByCard = (line: TodoLine): boolean =>
  line.kind === 'dialog' || line.kind === 'system' || line.kind === 'blocker';

/** A line's first words. */
export function lineText(line: TodoLine): string {
  switch (line.kind) {
    case 'dialog':
      return dialogWords(line.ask.dialog, line.ask.request);
    case 'screen':
      return screenAsk(line.hosted);
    case 'blocker':
      return blockerLine(line.entry.blocker);
    case 'system':
      return `${systemAct(line.ask)}: ${systemTarget(line.ask)}`;
    case 'automation':
    case 'reminder':
      return line.entry.title;
    case 'item':
      return line.item.record.text;
    case 'check':
      return displayTitle(line.card).name;
    case 'improvement':
      return IMPROVE_TODO.line(line.entry.waiting, line.entry.global);
    case 'answers':
      return ANSWER.waitingShort(line.items.length);
  }
}

/** "Send a message, to Design", "Question": what an item asks for. */
export function itemKind(item: TodoItem): string {
  const r = item.record;
  if (r.kind === 'question') return QUESTION;
  return r.to ? `${ACTION_KIND[r.actionKind]}, to ${r.to}` : ACTION_KIND[r.actionKind];
}

/**
 * Whose a line is, as the mark at its left: its session's, the one on that session's card in the
 * Sessions list. Null for what no session asks: a routine, a reminder of the owner's, a batch.
 */
export function lineMark(line: TodoLine, marks: Marks): MarkOf | null {
  const of = (session: TodoSession) => marks.session(session.id, todoSessionTitle(session).name);
  switch (line.kind) {
    case 'dialog':
      return of(line.ask.session);
    case 'screen':
      return sessionMark(line.hosted, rowTitle(line.hosted).name);
    case 'blocker':
      return of(line.entry.session);
    case 'system':
      return of(systemDialog(line.ask).session);
    case 'automation':
      return line.entry.sessionId ? marks.session(line.entry.sessionId, line.entry.title) : null;
    case 'reminder': {
      const { sessionId, sessionTitle } = line.entry.links;
      return sessionId ? marks.session(sessionId, sessionTitle ?? line.entry.title) : null;
    }
    case 'item':
      return of(line.item.session);
    case 'check':
      return marks.session(line.card.id, displayTitle(line.card).name);
    case 'answers': {
      const session = line.items[0]?.session;
      return session ? of(session) : null;
    }
    case 'improvement':
      return null;
  }
}

/** The session a line is about, by its Claude session's id or Vitrine's own; null for none. */
export function lineSessionId(line: TodoLine): string | null {
  switch (line.kind) {
    case 'dialog':
      return line.ask.session.id;
    case 'screen':
      return line.hosted.id;
    case 'blocker':
      return line.entry.session.id;
    case 'system':
      return systemDialog(line.ask).session.id;
    case 'automation':
      return line.entry.sessionId ?? null;
    case 'reminder':
      return line.entry.links.sessionId ?? null;
    case 'item':
      return line.item.session.id;
    case 'check':
      return line.card.id;
    case 'answers':
      return line.items[0]?.session.id ?? null;
    case 'improvement':
      return null;
  }
}

const waitsNow = (item: TodoItem, now: number): boolean =>
  item.record.kind === 'question' && (item.record.waitingUntil ?? 0) > now;

/**
 * An item's second line. Its session, unless the heading over it says it (`named` false): then
 * what the heading leaves out, the wait or the default of a question, what an action asks for.
 * `open`: its detail stands under it and says the default, so the line says what it is instead.
 */
function itemSecond(item: TodoItem, now: number, named: boolean, open: boolean): string {
  const r = item.record;
  if (r.state !== 'open') {
    return [settledText(r)?.label, sessionWords(item.session)].filter(Boolean).join(' · ');
  }
  const wentOn = r.kind === 'question' ? wentOnWords(r) : null;
  const own = waitsNow(item, now)
    ? QUESTION_CARD.waiting
    : wentOn
      ? `${LATE.row}: ${wentOn}`
      : named
        ? null
        : r.kind === 'question' && r.defaultAction && !open
          ? `${QUESTION_CARD.meanwhile}: ${r.defaultAction}`
          : itemKind(item);
  return [
    // Put off before and back at its time, until somebody changes it.
    item.backAt != null ? LATER.since(clockTime(item.backAt)) : null,
    own,
    named ? sessionWords(item.session) : null,
    sessionEnded(item.session) ? SESSION_ENDED : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

export interface LineLook {
  text: string;
  second: string;
  /** The second line's ink (LineTone in components/line.tsx). */
  tone: 'plain' | 'waiting';
  /** Its mark (components/state-shape.tsx): a diamond while a session stands still for it. */
  shape: 'waiting' | 'blocked' | 'idle' | 'done' | 'asleep';
  /** Its time (ms); null when nothing says. */
  at: number | null;
  /** It is put off: when it comes back, in place of its age. */
  until?: number;
}

/**
 * How a line is drawn. `named`: it says its session, which no heading over it does. `open`: its
 * detail stands right under it, so its second line leaves out what that says.
 */
export function lineLook(line: TodoLine, now: number, named = true, open = false): LineLook {
  const text = lineText(line);
  const ring = { text, tone: 'plain', shape: 'idle' } as const;
  switch (line.kind) {
    case 'dialog': {
      const { session, since } = line.ask;
      return {
        ...ring,
        // The mark says that it waits; whose it is, is a plain fact.
        second: sessionWords(session),
        shape: 'waiting',
        at: since ?? null,
      };
    }
    case 'screen':
      return {
        ...ring,
        second: hostedTitle(line.hosted),
        shape: 'waiting',
        at: line.hosted.startedAt,
      };
    case 'blocker':
      return {
        ...ring,
        second: sessionWords(line.entry.session),
        shape: 'blocked',
        at: line.entry.blocker.since,
      };
    case 'system':
      return {
        ...ring,
        second: sessionWords(systemDialog(line.ask).session),
        shape: 'waiting',
        at: line.ask.createdAt,
      };
    case 'automation': {
      const { entry } = line;
      // Held back, the session stands still; a routine only waits.
      const still = entry.kind === 'wake-held' || entry.kind === 'carry-on';
      return {
        ...ring,
        second: [AUTOMATION.kinds[entry.kind].what, open ? null : entry.why]
          .filter(Boolean)
          .join(' · '),
        tone: still ? 'waiting' : 'plain',
        shape: still ? 'waiting' : 'idle',
        at: entry.at,
      };
    }
    case 'reminder':
      return {
        ...ring,
        second: line.entry.links.sessionTitle
          ? REMINDERS.about(line.entry.links.sessionTitle)
          : REMINDERS.kinds[line.entry.kind],
        at: line.entry.at,
      };
    case 'item': {
      const { item } = line;
      const r = item.record;
      const second = itemSecond(item, now, named, open);
      if (r.state !== 'open') {
        const settled = r.state === 'done' || r.state === 'answered';
        return { ...ring, second, shape: settled ? 'done' : 'asleep', at: r.closedAt };
      }
      const waits = waitsNow(item, now);
      return {
        ...ring,
        second,
        tone: waits ? 'waiting' : 'plain',
        shape: waits ? 'waiting' : 'idle',
        at: r.updatedAt,
        ...(item.laterUntil != null ? { until: item.laterUntil } : {}),
      };
    }
    case 'check': {
      const { card } = line;
      return {
        ...ring,
        second: [card.checks ? checkStateWords(card.checks) : null, card.project]
          .filter(Boolean)
          .join(' · '),
        at: card.checks?.at ?? null,
      };
    }
    case 'improvement':
      return { ...ring, second: IMPROVE_TODO.started, at: line.entry.at };
    case 'answers': {
      const first = line.items[0];
      return {
        ...ring,
        second: first ? sessionWords(first.session) : '',
        shape: 'done',
        at: first?.record.updatedAt ?? null,
      };
    }
  }
}

// ------------------------------------------------------------------ the filter field

/** Everything a line can be found by. */
function searchText(line: TodoLine): string {
  const parts: (string | null | undefined)[] = [lineText(line)];
  if (line.kind === 'item') {
    const r = line.item.record;
    parts.push(sessionWords(line.item.session), line.item.session.project);
    if (r.kind === 'action') parts.push(r.why, r.where, r.to, r.draft, ACTION_KIND[r.actionKind]);
    else parts.push(r.answer, r.defaultAction, QUESTION);
  } else {
    parts.push(lineLook(line, 0).second);
  }
  return parts.filter(Boolean).join('\n').toLowerCase();
}

/** The lines that hold every word written in the field, sections left empty dropped. */
export function searchLines(sections: readonly TodoSection[], query: string): TodoSection[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...sections];
  return sections
    .map((s) => ({
      ...s,
      lines: s.lines.filter((l) => {
        const text = `${searchText(l)}\n${s.label?.toLowerCase() ?? ''}`;
        return words.every((w) => text.includes(w));
      }),
    }))
    .filter((s) => s.lines.length > 0);
}

// ------------------------------------------------------------------ the current line

/** The line a step leads to, stopping at the ends; the first when none is current. */
export function stepLine(
  ids: readonly string[],
  current: string | null,
  by: 1 | -1,
): string | null {
  const at = current === null ? -1 : ids.indexOf(current);
  if (at < 0) return ids[0] ?? null;
  return ids[Math.min(ids.length - 1, Math.max(0, at + by))] ?? null;
}

/**
 * The current line once the list has changed: the same while it is listed; the next one after it
 * that still is once it left (answered, closed), the one before when it was the last; the first of
 * a list met afresh.
 */
export function currentLine(
  before: readonly string[],
  ids: readonly string[],
  current: string | null,
): string | null {
  if (current !== null && ids.includes(current)) return current;
  const listed = new Set(ids);
  const at = current === null ? -1 : before.indexOf(current);
  if (at < 0) return ids[0] ?? null;
  return (
    before.slice(at + 1).find((id) => listed.has(id)) ??
    before.slice(0, at).findLast((id) => listed.has(id)) ??
    ids[0] ??
    null
  );
}

/**
 * Whether the views' tabs show: once another view than the open one holds something, or is shown.
 * `others`: how much each of the others holds, undefined until known (the tabs then stand, so the
 * list does not move when the answer comes).
 */
export const viewsShown = (view: TodoPlace, others: readonly (number | undefined)[]): boolean =>
  view !== 'open' || others.some((n) => n !== 0);
