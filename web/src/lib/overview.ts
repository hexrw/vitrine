// The top of a session's page: its goal and the one summary it shows, the same way for every
// session.
import type { ActivityFacts, Item, WorkRecord } from '@shared/types';
import { plainText } from './timeline';

/** Where the summary came from: the session's own words, Claude Code's recap, its report, the ask. */
export type SummarySource = 'session' | 'recap' | 'report' | 'prompt';

export interface OverviewSummary {
  text: string;
  source: SummarySource;
}

/**
 * The session's summary, or in its place, in this order: Claude Code's recap of where it
 * stands, its latest report, and what it was first asked. Null when none says anything.
 */
export function overviewSummary(
  summary: string | null,
  facts: Pick<ActivityFacts, 'recap' | 'lastMessage' | 'firstPrompt'> | null,
): OverviewSummary | null {
  const own = summary?.trim();
  if (own) return { text: own, source: 'session' };
  const recap = facts?.recap?.trim();
  if (recap) return { text: recap, source: 'recap' };
  const report = facts?.lastMessage ? plainText(facts.lastMessage) : '';
  if (report) return { text: report, source: 'report' };
  const prompt = facts?.firstPrompt?.trim();
  if (prompt) return { text: prompt, source: 'prompt' };
  return null;
}

/** A run of a summary's lines: words as written, or the points of a list. `at`: its line's number. */
export interface SummaryPart {
  kind: 'text' | 'list';
  lines: { at: number; text: string }[];
}

/** A line that only gives the pull request's address, after "Pull request:" or alone. */
const LINK_LINE =
  /^(?:(?:pull request|merge request|PR|MR):\s*https?:\/\/\S+|https?:\/\/\S+\/(?:pull|pull-requests|merge_requests)\/\d+\S*)$/i;
/** The same at the end of a line of words, for the link reports end with. */
const LINK_END = /(?<=[.!?])\s+(?:pull request|merge request|PR|MR):\s*https?:\/\/\S+$/i;
const POINT = /^\s*[•*-]\s+/;

/**
 * A summary's text in the parts it is drawn in: its points as lists, the rest as written. The pull
 * request's address at its end is left out, as the answer block's line has the pull request itself.
 */
export function summaryParts(text: string): SummaryPart[] {
  const lines = text.trimEnd().split('\n');
  const last = lines.length - 1;
  if (last > 0 && LINK_LINE.test((lines[last] ?? '').replace(POINT, '').trim())) lines.pop();
  else lines[last] = (lines[last] ?? '').replace(LINK_END, '');
  const parts: SummaryPart[] = [];
  let ended = false;
  for (const [at, line] of lines.entries()) {
    const kind = POINT.test(line) ? 'list' : 'text';
    let part = parts.at(-1);
    if (!line.trim()) {
      // A blank line ends a paragraph; between two points it is only the list's own air.
      ended = part?.kind === 'text';
      continue;
    }
    if (ended || part?.kind !== kind) {
      part = { kind, lines: [] };
      parts.push(part);
    }
    ended = false;
    part.lines.push({ at, text: kind === 'list' ? line.replace(POINT, '') : line });
  }
  return parts;
}

/** What the session is for: its newest goal that still stands; null when it recorded none. */
export function overviewGoal(records: readonly WorkRecord[]): string | null {
  const goals = records.filter((r) => r.kind === 'goal' && r.state !== 'dropped');
  const newest = goals.reduce<WorkRecord | null>(
    (best, r) => (!best || r.createdAt >= best.createdAt ? r : best),
    null,
  );
  return newest?.text.trim() || null;
}

/**
 * The proof the answer block shows beside the summary: the newest video, else the newest picture;
 * null when the session published neither.
 */
export function heroProof(items: readonly Item[]): Item | null {
  const newest = (kind: Item['kind']) =>
    items
      .filter((i) => i.kind === kind)
      .reduce<Item | null>((best, i) => (!best || i.createdAt > best.createdAt ? i : best), null);
  return newest('video') ?? newest('image');
}
