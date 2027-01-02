// What "Needs you" means wherever it is counted: everything that waits on the owner, across
// sessions. One rule for the pages (To do's count, the phone's bar, the home pane) and for the
// desktop app's menu bar, which reads it from the server (GET /api/desktop/status). The home pane
// lists the same things (needsLines in web/src/lib/home.ts). A session that asks something right
// now is the narrower thing, with a word of its own (ASKING in web/src/lib/glossary.ts): the
// Sessions list's filter, the board's section, the window's title.
import type { HostedSession, SessionCard, TodoCounts } from './types.ts';

export interface NeedsYou {
  /** Sessions asking now: Claude Code's own dialogs, and those that ask on their own screen. */
  asking: number;
  /** Open questions, action items and what sessions ask the desktop app to do, without those the owner put off. */
  items: number;
  /** Sessions reported done that wait for the owner's check. */
  checks: number;
  /** Reminders that came due; this and the next two only where the server counts them. */
  reminders?: number;
  /** Routines and held wake-ups that wait for the owner. */
  automation?: number;
  /** Batches of improvements to decide. */
  improvements?: number;
  /** What sessions cannot go on without (docs/blocked.md); only where the server counts them. */
  blockers?: number;
  /** All of them: the number "Needs you" shows. */
  count: number;
}

/** What the rule reads of a board card. */
export type NeedsCard = Pick<
  SessionCard,
  'id' | 'status' | 'archived' | 'openQuestions' | 'openActions' | 'systemAsks' | 'checks'
>;

/** What it reads of a session Vitrine runs. */
export type NeedsHosted = Pick<
  HostedSession,
  'claudeSessionId' | 'state' | 'status' | 'dialog' | 'archivedAt'
>;

/**
 * Claude Code asks whether to trust the folder before it starts (docs/sessions.md, "The folder
 * trust dialog"): answered in the terminal, and nothing is read or written before it is.
 */
export const asksTrust = (s: {
  state: string;
  status: string | null;
  dialog?: string | null;
}): boolean => s.state === 'running' && !s.status && s.dialog === 'trust';

/** Its login shell asks something before Claude starts. */
export const asksInShell = (s: {
  state: string;
  status: string | null;
  dialog?: string | null;
}): boolean => s.state === 'running' && !s.status && s.dialog === 'shell';

/** Sessions whose own dialog waits on the owner now. */
export const askingCards = <S extends NeedsCard>(sessions: readonly S[]): S[] =>
  sessions.filter((s) => s.status === 'waiting' && !s.archived);

/**
 * Sessions Vitrine runs that ask on their own screen before Claude has a status (the folder's
 * trust, a login shell's question). `asked`: the Claude session ids whose dialog is known already.
 */
export const asksOnScreen = <S extends NeedsHosted>(
  hosted: readonly S[],
  asked: ReadonlySet<string>,
): S[] =>
  hosted.filter(
    (s) =>
      s.archivedAt == null &&
      (asksTrust(s) || asksInShell(s)) &&
      !(s.claudeSessionId && asked.has(s.claudeSessionId)),
  );

/** Sessions reported done that wait for the owner's look, newest first. */
export const sessionsToCheck = <S extends NeedsCard>(sessions: readonly S[]): S[] =>
  sessions
    .filter((s) => s.checks?.waiting && !s.archived)
    .sort((a, b) => (b.checks?.at ?? 0) - (a.checks?.at ?? 0));

/**
 * What needs the owner, counted from the board's cards, the sessions Vitrine runs and what To do
 * lists beside them (`BoardResponse.todo`; absent from an older server, whose count is the rest).
 */
export function needsYou(
  sessions: readonly NeedsCard[],
  hosted: readonly NeedsHosted[],
  more?: TodoCounts | null,
): NeedsYou {
  const waiting = askingCards(sessions);
  const asking = waiting.length + asksOnScreen(hosted, new Set(waiting.map((s) => s.id))).length;
  const open = sessions.reduce(
    (n, s) => n + (s.openQuestions ?? 0) + (s.openActions ?? 0) + (s.systemAsks ?? 0),
    0,
  );
  const checks = sessionsToCheck(sessions).length;
  if (!more) return { asking, items: open, checks, count: asking + open + checks };
  const { reminders, automation, improvements, blockers } = more;
  const items = Math.max(0, open - more.later);
  const count = asking + items + checks + reminders + automation + improvements + (blockers ?? 0);
  const counted = { asking, items, checks, reminders, automation, improvements, count };
  return blockers === undefined ? counted : { ...counted, blockers };
}
