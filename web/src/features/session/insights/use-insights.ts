import type { ActivityResponse, SessionCard } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import {
  decisionsQuery,
  diffQuery,
  planQuery,
  reportQuery,
  sessionUsageQuery,
} from '@/api/queries';
import { useNow } from '@/hooks/use-now';
import { diffSummary } from '@/lib/diff';
import { stamp } from '@/lib/format';
import { isDone } from '@/lib/needs';
import type { InsightSources } from '@/lib/rows';
import { duration } from '@/lib/timeline';
import { tokens } from '@/lib/usage';

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Which of the report, plan, what-you-did, changes and usage rows a session
 * gets, and their one-line summaries. Nothing is fetched here: the rows'
 * presence comes from what the page already has (the activity, the board's
 * card), and a row's own data, once opened, sharpens its summary.
 */
export function useInsights(
  sessionId: string,
  activity: ActivityResponse | undefined,
  card: SessionCard | undefined,
): InsightSources {
  const now = useNow();
  const commits = activity?.commits.length ?? 0;
  const report = useQuery({ ...reportQuery(sessionId), enabled: false }).data;
  const plan = useQuery({ ...planQuery(sessionId), enabled: false }).data;
  const decisions = useQuery({ ...decisionsQuery(sessionId), enabled: false }).data;
  const diff = useQuery({ ...diffQuery(sessionId, commits), enabled: false }).data;
  const usage = useQuery({ ...sessionUsageQuery(sessionId), enabled: false }).data;
  const facts = activity?.facts ?? null;

  const latest = report?.report ?? null;
  const reportSource =
    latest || facts?.lastMessage
      ? {
          summary: latest
            ? `Written ${stamp(latest.at, now)}${report?.previous.length ? `, ${count(report.previous.length, 'earlier one', 'earlier ones')}` : ''}`
            : `Written ${stamp(facts?.lastMessageAt, now)}`,
        }
      : null;

  const progress = plan?.progress ?? card?.progress ?? null;
  const planSource = progress
    ? { summary: `${progress.done} of ${progress.total} done`, progress }
    : null;

  // The decisions row's own list once opened; until then the board card's count, which the
  // server keeps for every session (the activity's timeline only for an older server).
  const decided = decisions
    ? decisions.decisions.filter(isDone).length
    : (card?.decisions?.count ??
      activity?.timeline.filter((e) => e.kind === 'decision' && e.decision && isDone(e.decision))
        .length ??
      0);

  const files = activity?.filesTotal ?? 0;
  const changesSource = diff
    ? { summary: diffSummary(diff) }
    : commits > 0
      ? { summary: count(commits, 'commit', 'commits') }
      : files > 0
        ? { summary: `${count(files, 'file', 'files')} edited` }
        : null;

  const usageSource =
    usage && usage.total.replies > 0
      ? {
          summary: `${duration(usage.workMs)} working time, ${tokens(usage.total.output)} tokens out`,
        }
      : facts && facts.workMs > 0
        ? { summary: `${duration(facts.workMs)} working time` }
        : null;

  return {
    report: reportSource,
    plan: planSource,
    human: { decisions: decided },
    changes: changesSource,
    usage: usageSource,
  };
}
