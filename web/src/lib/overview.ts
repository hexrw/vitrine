// The top of a session's page: the one summary it shows, the same way for every session.
import type { ActivityFacts, Item } from '@shared/types';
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
