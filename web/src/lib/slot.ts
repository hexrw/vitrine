// The heavy slot as the Sessions page shows it: the bar's indicator, the mark on the rows of the
// sessions that hold it or wait for it, and the panel's lines. Plain data in, words out.
import type { HostedSession, SlotHistoryEvent, SlotHolder, SlotResponse } from '@shared/types';
import { clockTime } from './format';
import { SLOT } from './glossary-terminal';

/** How the indicator looks: off (hidden), free, held, kept. */
export type SlotTone = 'off' | 'free' | 'held' | 'kept';

export interface SlotLook {
  tone: SlotTone;
  /** The bar's words, short. */
  short: string;
  /** All of it, for a screen reader and the tooltip. */
  long: string;
  waiting: number;
}

/** 45 s, 12 min, 3 h 5 min. */
export function spanWords(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s} s`;
  const minutes = Math.floor(s / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

/** Kept until when, or null when not kept. */
export function keptWords(holder: SlotHolder, locale?: string): string | null {
  if (holder.keptForever) return SLOT.keptForever;
  if (holder.keptUntil) return SLOT.keptUntil(clockTime(holder.keptUntil, locale));
  return null;
}

/**
 * The indicator. Hidden (off) while coordinating is off and nothing holds the slot; a hold that
 * outlived turning it off still shows.
 */
export function slotLook(view: SlotResponse | undefined, now: number, locale?: string): SlotLook {
  const waiting = view?.queue.length ?? 0;
  const holder = view?.holder ?? null;
  if (!view || (!view.enabled && !holder)) return { tone: 'off', short: '', long: '', waiting };
  const queue = waiting > 0 ? `, ${SLOT.waiting(waiting)}` : '';
  if (!holder) {
    return { tone: 'free', short: SLOT.free, long: `${SLOT.name}: ${SLOT.free}${queue}`, waiting };
  }
  const kept = keptWords(holder, locale);
  const span = spanWords(now - holder.since);
  const long = [
    `${SLOT.name}: ${SLOT.heldBy(holder.name)} ${SLOT.forTime(span)}`,
    kept,
    waiting > 0 ? SLOT.waiting(waiting) : null,
  ]
    .filter(Boolean)
    .join(', ');
  return {
    tone: kept ? 'kept' : 'held',
    short: kept ? SLOT.keptBy(holder.name) : SLOT.heldBy(holder.name),
    long,
    waiting,
  };
}

export type SlotRole = { role: 'holds' } | { role: 'waits'; place: number } | null;

/** Whether a hosted session holds the slot or waits for it (its place in line, from 1). */
export function slotRole(
  view: SlotResponse | undefined,
  session: Pick<HostedSession, 'id' | 'claudeSessionId'>,
): SlotRole {
  if (!view) return null;
  const mine = (s: { session: string; hosted: string | null }) =>
    s.hosted === session.id ||
    (session.claudeSessionId !== null && s.session === session.claudeSessionId);
  if (view.holder && mine(view.holder)) return { role: 'holds' };
  const place = view.queue.findIndex(mine);
  return place >= 0 ? { role: 'waits', place: place + 1 } : null;
}

/** One line of the history. */
export function historyLine(event: SlotHistoryEvent, locale?: string): string {
  const name = event.name ?? '';
  const detail = event.detail ?? '';
  const words = SLOT.event;
  switch (event.what) {
    case 'granted':
      return words.granted(name, detail);
    case 'refused':
      return words.refused(name, detail);
    case 'waiting':
      return words.waiting(name);
    case 'released':
      return words.released(name, detail);
    case 'reaped':
      return words.reaped(name, detail);
    case 'kept':
      return words.kept(
        name,
        /^\d+$/.test(detail) ? SLOT.keptUntil(clockTime(Number(detail), locale)) : SLOT.keptForever,
      );
    case 'unkept':
      return words.unkept(name);
  }
}

/** The holder's facts in one line: what it took the slot for, what is recorded, a dev server. */
export function holderFacts(holder: SlotHolder, now: number): string {
  return [
    SLOT.heldFor(spanWords(now - holder.since), holder.phrase),
    holder.processes > 0 ? SLOT.processes(holder.processes) : null,
    holder.server ? SLOT.serverUp : null,
  ]
    .filter(Boolean)
    .join(', ');
}

/** The reaper's limits in words. */
export function limitWords(view: SlotResponse): string {
  const { capMinutes, idleServerMinutes, idleEmptyMinutes } = view.limits;
  return SLOT.limits(spanWords(capMinutes * 60_000), idleServerMinutes, idleEmptyMinutes);
}

/** Patterns as typed in the editor: one a line, blank lines and surrounding spaces dropped. */
export function patternLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

/** Why a pattern line cannot be used, or null. */
export function patternProblem(pattern: string): string | null {
  if (pattern.length > 300) return 'longer than 300 characters';
  try {
    new RegExp(pattern);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : 'not a regular expression';
  }
}
