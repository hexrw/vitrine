// What a session did over time, from its transcript: the small timeline in its
// overview, and the words that sum the activity up.
import type { ActivityResponse, TimelineEntry, TimelineKind } from '@shared/types';

export interface TimelineMark {
  /** Across the track, 0 to 1. */
  x: number;
  /** 0: the owner's prompts; 1: commits and pull requests; 2: checks and published items. */
  lane: 0 | 1 | 2;
  kind: TimelineKind;
  entry: TimelineEntry;
}

export interface TimelineBreak {
  /** The middle of the break, 0 to 1. */
  x: number;
  /** How long nothing happened. */
  ms: number;
}

export interface TimelineLayout {
  marks: TimelineMark[];
  breaks: TimelineBreak[];
  start: number | null;
  end: number | null;
}

const LANE: Partial<Record<TimelineKind, 0 | 1 | 2>> = {
  prompt: 0,
  commit: 1,
  pr: 1,
  test: 2,
  build: 2,
  check: 2,
  item: 2,
};

/**
 * Places the timeline's entries on a track. Time runs linearly within a
 * stretch of work; a pause longer than `gapMs` is drawn as a narrow break of
 * its own, so a session that ran over two days does not shrink each day's work
 * to a sliver. Idle and subagent entries are left out (the breaks show the idle
 * time; subagents are part of the work around them).
 */
export function layoutTimeline(
  entries: readonly TimelineEntry[],
  { gapMs = 10 * 60_000, breakWidth = 0.03, maxBreaks = 0.3 } = {},
): TimelineLayout {
  const events = entries.filter((e) => LANE[e.kind] !== undefined).sort((a, b) => a.at - b.at);
  const first = events[0];
  const last = events[events.length - 1];
  if (!first || !last) return { marks: [], breaks: [], start: null, end: null };

  const segments: TimelineEntry[][] = [];
  for (const e of events) {
    const current = segments[segments.length - 1];
    const previous = current?.[current.length - 1];
    if (current && previous && e.at - previous.at <= gapMs) current.push(e);
    else segments.push([e]);
  }

  const gaps = segments.length - 1;
  const gap = gaps > 0 ? Math.min(breakWidth, maxBreaks / gaps) : 0;
  const room = 1 - gaps * gap;
  const spans = segments.map((s) => (s[s.length - 1]?.at ?? 0) - (s[0]?.at ?? 0));
  const total = spans.reduce((sum, d) => sum + d, 0);
  // A stretch with a single moment still gets a little room.
  const weights = spans.map((d) => (total === 0 ? 1 : Math.max(d, total * 0.02)));
  const weightSum = weights.reduce((sum, w) => sum + w, 0);

  const marks: TimelineMark[] = [];
  const breaks: TimelineBreak[] = [];
  let cursor = 0;
  segments.forEach((segment, i) => {
    const width = (room * (weights[i] ?? 0)) / weightSum;
    const span = spans[i] ?? 0;
    const start = segment[0]?.at ?? 0;
    for (const e of segment) {
      const x = cursor + (span > 0 ? ((e.at - start) / span) * width : width / 2);
      marks.push({
        x: Math.min(1, Math.max(0, x)),
        lane: LANE[e.kind] ?? 2,
        kind: e.kind,
        entry: e,
      });
    }
    cursor += width;
    const next = segments[i + 1];
    if (next) {
      const end = segment[segment.length - 1]?.at ?? 0;
      breaks.push({ x: cursor + gap / 2, ms: (next[0]?.at ?? end) - end });
      cursor += gap;
    }
  });
  return { marks, breaks, start: first.at, end: last.at };
}

/** The mark nearest `x` (0 to 1), when one is within `max`. */
export function nearestMark(
  marks: readonly TimelineMark[],
  x: number,
  max: number,
): TimelineMark | null {
  let best: TimelineMark | null = null;
  let distance = max;
  for (const mark of marks) {
    const d = Math.abs(mark.x - x);
    if (d <= distance) {
      best = mark;
      distance = d;
    }
  }
  return best;
}

/** A length of time in hours and minutes: "42 min", "1 h 43 min", "5 h". */
export function duration(ms: number): string {
  const minutes = Math.round(Math.max(0, ms) / 60_000);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The activity in one line ("7 prompts · 22 commits · …"); null when there is nothing. Pull
 * requests count every one, opened or mentioned; `pullRequests` (the session's own list, which
 * the page shows everywhere else) wins over the transcript's when given.
 */
export function activitySummary(
  activity: ActivityResponse,
  { pullRequests }: { pullRequests?: number } = {},
): string | null {
  const parts: string[] = [];
  const prompts = activity.facts?.prompts ?? 0;
  if (prompts > 0) parts.push(count(prompts, 'prompt', 'prompts'));
  if (activity.commits.length > 0) parts.push(count(activity.commits.length, 'commit', 'commits'));
  const prs = pullRequests ?? activity.pullRequests.length;
  if (prs > 0) parts.push(count(prs, 'pull request', 'pull requests'));
  if (activity.checks.length > 0) {
    const failed = activity.checks.filter((c) => c.status === 'failed').length;
    const checks = count(activity.checks.length, 'check', 'checks');
    parts.push(failed > 0 ? `${checks}, ${failed} failed` : checks);
  }
  if (activity.filesTotal > 0) parts.push(count(activity.filesTotal, 'file', 'files'));
  return parts.length > 0 ? parts.join(' · ') : null;
}

/**
 * When the session really started. The server sends the process's start, which for a resumed
 * session is the resume; the transcript's first moment and first timeline entry go further back.
 */
export function sessionStart(
  startedAt: number | null,
  activity: Pick<ActivityResponse, 'facts' | 'timeline'> | undefined,
): number | null {
  const known = [startedAt, activity?.facts?.startedAt ?? null, activity?.timeline[0]?.at ?? null];
  const times = known.filter((t): t is number => typeof t === 'number' && t > 0);
  return times.length > 0 ? Math.min(...times) : null;
}

/** A Markdown report as plain text for an excerpt: no code blocks, marks, link targets or headings' hashes. */
export function plainText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```\n?/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '• ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
