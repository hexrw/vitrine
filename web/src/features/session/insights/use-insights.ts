import type { ActivityResponse, SessionCard, SessionWork } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import {
  decisionsQuery,
  diffQuery,
  planQuery,
  reportQuery,
  sessionUsageQuery,
} from '@/api/page-queries';
import { reviewBriefQuery } from '@/api/review';
import { useNow } from '@/hooks/use-now';
import { isDone } from '@/lib/decisions';
import { diffSummary } from '@/lib/diff';
import { stamp } from '@/lib/format';
import { REVIEW } from '@/lib/glossary-review';
import type { InsightSources } from '@/lib/rows';
import { duration } from '@/lib/timeline';
import { tokens } from '@/lib/usage';

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Which of the report, plan, what-you-did, changes and usage rows a session
 * gets, and their one-line summaries. The rows' presence comes from what the
 * page already has (the activity, the board's card), and a row's own data, once
 * opened, sharpens its summary. Only the comments not sent yet are asked for
 * here: nobody would open the changes again to find them.
 */
export function useInsights(
  sessionId: string,
  activity: ActivityResponse | undefined,
  card: SessionCard | undefined,
  work: SessionWork | undefined,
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
  const changes = diff
    ? { summary: diffSummary(diff) }
    : commits > 0
      ? { summary: count(commits, 'commit', 'commits') }
      : files > 0
        ? { summary: `${count(files, 'file', 'files')} edited` }
        : null;
  const review = useQuery({ ...reviewBriefQuery(sessionId), enabled: changes !== null }).data;
  const notSent = review?.draft ? REVIEW.notSent(review.draft.comments.length) : null;
  const changesSource =
    changes && notSent ? { summary: `${changes.summary}, ${notSent}`, short: notSent } : changes;

  const usageSource =
    usage && usage.total.replies > 0
      ? {
          summary: `${duration(usage.workMs)} working time, ${tokens(usage.total.output)} tokens out`,
          short: duration(usage.workMs),
        }
      : facts && facts.workMs > 0
        ? { summary: `${duration(facts.workMs)} working time`, short: duration(facts.workMs) }
        : null;

  // The row's line shows the start of the prompt; the row has all of it.
  const prompt = facts?.firstPrompt?.replace(/\s+/g, ' ').trim().slice(0, 160);
  const items = work?.workItems.length ?? 0;
  const prs = work?.pullRequests.length ?? 0;
  const linksSource =
    items + prs > 0
      ? {
          summary: [
            items > 0 ? count(items, 'ticket', 'tickets') : null,
            prs > 0 ? count(prs, 'pull request', 'pull requests') : null,
          ]
            .filter((p) => p !== null)
            .join(' · '),
          short: String(items + prs),
        }
      : null;

  return {
    prompt: prompt ? { summary: prompt } : null,
    report: reportSource,
    plan: planSource,
    human: { decisions: decided },
    changes: changesSource,
    links: linksSource,
    usage: usageSource,
  };
}
