// What the owner did and decided, as the session page lists it. Kept apart from needs.ts, which
// the first load carries for the sidebar.
import type {
  DecisionKind,
  DecisionOutcome,
  HumanActionRecord,
  HumanDecision,
  WorkRecord,
} from '@shared/types';

/** "mcp__github__merge_pull_request" → "github: merge pull request"; other tools as named. */
export function toolName(tool: string | null | undefined): string | null {
  if (!tool) return null;
  const mcp = /^mcp__([^_]+(?:_[^_]+)*?)__(.+)$/.exec(tool);
  if (!mcp) return tool;
  return `${mcp[1]}: ${(mcp[2] ?? '').replace(/_/g, ' ')}`;
}

/** What the owner did, in the words of the decision's kind. */
export function decisionVerb({
  kind,
  outcome,
}: {
  kind: DecisionKind;
  outcome: DecisionOutcome;
}): string {
  if (outcome === 'pending') return 'Still waiting';
  if (outcome === 'unanswered') return 'Never answered';
  if (kind === 'interrupt' || outcome === 'interrupted') return 'Stopped it';
  switch (kind) {
    case 'permission':
      return outcome === 'approved' ? 'Allowed' : 'Refused';
    case 'plan':
      return outcome === 'approved' ? 'Approved the plan' : 'Sent the plan back';
    default:
      return outcome === 'rejected' ? 'Dismissed the question' : 'Answered';
  }
}

export type YouDidEntry =
  | { type: 'decision'; at: number; decision: HumanDecision }
  | { type: 'record'; at: number; record: HumanActionRecord; about: WorkRecord | null };

const DONE: readonly DecisionOutcome[] = ['answered', 'approved', 'rejected', 'interrupted'];

/**
 * What the owner did in one list, newest first: the decisions Claude Code
 * recorded (answers, plan and permission verdicts, interrupts) and the actions
 * the session recorded for them, each with the record it relates to. Waits
 * still open, questions never answered and retracted records are left out.
 */
export function youDid(
  decisions: readonly HumanDecision[],
  humans: readonly HumanActionRecord[],
  records: readonly WorkRecord[] = [],
): YouDidEntry[] {
  const byId = new Map(records.map((r) => [r.id, r]));
  const entries: YouDidEntry[] = [];
  for (const decision of decisions) {
    if (!DONE.includes(decision.outcome)) continue;
    entries.push({ type: 'decision', at: decision.at ?? decision.askedAt ?? 0, decision });
  }
  for (const record of humans) {
    if (record.state === 'retracted') continue;
    const about = record.relatesTo ? (byId.get(record.relatesTo) ?? null) : null;
    entries.push({ type: 'record', at: record.createdAt, record, about });
  }
  return entries.sort((a, b) => b.at - a.at);
}

/** What the owner did with a decision of each kind, for counting in a row's header. */
export const isDone = (decision: Pick<HumanDecision, 'outcome'>) => DONE.includes(decision.outcome);
