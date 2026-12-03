// The day view: a day's milestones folded for reading, and the sessions' lanes on its clock.
import type { Day, DaySession, Milestone } from '@shared/types';

const CHECKS = new Set<Milestone['kind']>(['test', 'build', 'check']);

export type DayEntry =
  | { type: 'milestone'; at: number; milestone: Milestone }
  | {
      type: 'checks';
      at: number;
      lastAt: number;
      count: number;
      failed: number;
      passed: number;
      milestones: Milestone[];
    }
  | { type: 'items'; at: number; items: Milestone[] };

/**
 * One session's milestones of a day, for reading: checks run back to back
 * fold into one entry with their results, items published back to back into
 * one strip. Order is kept.
 */
export function dayEntries(milestones: readonly Milestone[]): DayEntry[] {
  const entries: DayEntry[] = [];
  for (const milestone of milestones) {
    const last = entries[entries.length - 1];
    if (CHECKS.has(milestone.kind)) {
      if (last?.type === 'checks') {
        last.count++;
        last.lastAt = milestone.at;
        last.milestones.push(milestone);
        if (milestone.status === 'failed') last.failed++;
        if (milestone.status === 'passed') last.passed++;
      } else {
        entries.push({
          type: 'checks',
          at: milestone.at,
          lastAt: milestone.at,
          count: 1,
          failed: milestone.status === 'failed' ? 1 : 0,
          passed: milestone.status === 'passed' ? 1 : 0,
          milestones: [milestone],
        });
      }
    } else if (milestone.kind === 'item') {
      if (last?.type === 'items') last.items.push(milestone);
      else entries.push({ type: 'items', at: milestone.at, items: [milestone] });
    } else {
      entries.push({ type: 'milestone', at: milestone.at, milestone });
    }
  }
  return entries;
}

export interface LaneMark {
  /** Across the day's clock, 0 to 1. */
  x: number;
  milestone: Milestone;
}

export interface Lane {
  session: DaySession;
  marks: LaneMark[];
  /** Where the session's first and last milestone sit, 0 to 1. */
  from: number;
  to: number;
}

export interface DayLanes {
  start: number;
  end: number;
  lanes: Lane[];
  /** Whole hours on the clock, at most about eight labelled. */
  ticks: { at: number; x: number; label: boolean }[];
}

const HOUR = 3_600_000;

/**
 * A day as lanes on one clock: one lane per session, the first to start on
 * top, each milestone a mark where it happened. The clock runs from the hour
 * of the first milestone to the hour after the last.
 */
export function dayLanes(day: Day): DayLanes {
  const times = day.milestones.map((m) => m.at);
  if (times.length === 0) return { start: 0, end: 0, lanes: [], ticks: [] };
  const first = Math.min(...times);
  const last = Math.max(...times);
  const startDate = new Date(first);
  startDate.setMinutes(0, 0, 0);
  const endDate = new Date(last);
  if (endDate.getMinutes() > 0 || endDate.getSeconds() > 0 || endDate.getMilliseconds() > 0) {
    endDate.setHours(endDate.getHours() + 1, 0, 0, 0);
  }
  const start = startDate.getTime();
  const end = Math.max(endDate.getTime(), start + HOUR);
  const x = (at: number) => Math.min(1, Math.max(0, (at - start) / (end - start)));

  const bySession = new Map<string, Milestone[]>();
  for (const milestone of day.milestones) {
    const list = bySession.get(milestone.sessionId);
    if (list) list.push(milestone);
    else bySession.set(milestone.sessionId, [milestone]);
  }
  const lanes: Lane[] = [];
  for (const session of day.sessions) {
    const list = bySession.get(session.sessionId) ?? [];
    if (list.length === 0) continue;
    const marks = list.map((milestone) => ({ x: x(milestone.at), milestone }));
    lanes.push({
      session,
      marks,
      from: marks[0]?.x ?? 0,
      to: marks[marks.length - 1]?.x ?? 0,
    });
  }
  lanes.sort((a, b) => (a.marks[0]?.milestone.at ?? 0) - (b.marks[0]?.milestone.at ?? 0));

  const hours = Math.round((end - start) / HOUR);
  const step = hours <= 8 ? 1 : hours <= 16 ? 2 : 3;
  const ticks: DayLanes['ticks'] = [];
  for (let i = 0; i <= hours; i++) {
    const at = new Date(
      startDate.getFullYear(),
      startDate.getMonth(),
      startDate.getDate(),
      startDate.getHours() + i,
    ).getTime();
    ticks.push({ at, x: x(at), label: i % step === 0 });
  }
  return { start, end, lanes, ticks };
}

/** Where a milestone lives on its session's page: the fragment that opens its row. */
export function milestoneAnchor(milestone: Milestone): string | null {
  switch (milestone.kind) {
    case 'item':
      return milestone.ref ? `item-${milestone.ref}` : null;
    case 'record':
      return milestone.ref ? `record-${milestone.ref}` : null;
    case 'decision':
      return milestone.ref ? `decision-${milestone.ref}` : null;
    case 'start':
      return null;
    default:
      return 'activity';
  }
}
