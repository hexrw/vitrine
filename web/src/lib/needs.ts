// What a waiting session needs from the owner, and what the owner did and decided.
import type {
  DecisionKind,
  DecisionOutcome,
  HumanActionRecord,
  HumanDecision,
  NeedsBrief,
  NeedsKind,
  WorkRecord,
} from '@shared/types';

/** What each kind of wait is called, above the detail. */
export const NEEDS_TITLE: Record<NeedsKind, string> = {
  question: 'It asks you',
  plan: 'A plan to approve',
  permission: 'It asks for permission',
  input: 'Waiting for your input',
  dialog: 'A dialog is open in Claude Code',
};

const capital = (text: string) => (text ? (text[0] ?? '').toUpperCase() + text.slice(1) : text);

/**
 * One line for a card or the sidebar: what the session asks, or, when Claude
 * Code gave no detail (kind input), plainly that it waits for input.
 */
export function needsLine(
  needs: NeedsBrief | null | undefined,
  waitingFor: string | null | undefined,
): string {
  if (needs) return needs.kind === 'input' ? NEEDS_TITLE.input : needs.text;
  if (waitingFor?.trim()) return capital(waitingFor.trim());
  return 'Waiting on you';
}

/** How long the session has waited: "12 min", "3 h"; null when unknown. */
export function waitedFor(since: number | null | undefined, now: number): string | null {
  if (!since) return null;
  const minutes = Math.floor(Math.max(0, now - since) / 60_000);
  if (minutes < 1) return 'under a minute';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
}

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
