// What a session's records say together, one way for the card (`vitrine card`), the block
// `vitrine verified` prints and the session's page: what showed that a criterion is met, how a
// check was watched failing before it passed, and a session's decisions in their groups.
// Nothing here refuses or requires anything: it only says what the records hold.
import { reportedCheck } from './owners-check.ts';
import type {
  CriterionRecord,
  DecisionRecord,
  HumanActionRecord,
  VerificationRecord,
  WorkRecord,
} from './types.ts';

const byTime = (a: WorkRecord, b: WorkRecord) =>
  a.createdAt - b.createdAt || a.position - b.position;

/**
 * What showed a criterion met: a passed check, what the owner did, a check of theirs that only
 * the session reports (`report`, until they confirm it), or a reason given (`na`).
 */
export type CriterionProof =
  | { by: 'check'; check: VerificationRecord }
  | { by: 'owner'; record: HumanActionRecord }
  | { by: 'report'; record: HumanActionRecord }
  | { by: 'reason'; why: string }
  | { by: 'none' };

/**
 * What showed that a met criterion is met: the newest passed check that names it (`--meets`),
 * else the newest thing the owner did about it, else why it needs no check, else nothing. Null
 * for a criterion that is not met.
 */
export function criterionProof(
  criterion: CriterionRecord,
  records: readonly WorkRecord[],
): CriterionProof | null {
  if (criterion.state !== 'met') return null;
  const newestFirst = [...records].sort(byTime).reverse();
  const check = newestFirst.find(
    (r): r is VerificationRecord =>
      r.kind === 'verification' &&
      r.state === 'passed' &&
      !r.notVerified &&
      !!r.meets?.includes(criterion.id),
  );
  if (check) return { by: 'check', check };
  const record = newestFirst.find(
    (r): r is HumanActionRecord =>
      r.kind === 'human' && r.state === 'done' && r.relatesTo === criterion.id,
  );
  if (record) return { by: reportedCheck(record) ? 'report' : 'owner', record };
  return criterion.na ? { by: 'reason', why: criterion.na } : { by: 'none' };
}

/**
 * How a check was watched failing first: in the session's words (`--red`, on the check or on an
 * earlier run of it), or with none (`red` null) when an earlier run of it was recorded as
 * failed. Null when nothing says so. `earlier` are the runs of the same check before this one.
 */
export function watchedFailing(
  check: VerificationRecord,
  earlier: readonly VerificationRecord[],
): { red: string | null } | null {
  const red =
    check.red ??
    [...earlier]
      .sort(byTime)
      .reverse()
      .find((c) => c.red)?.red;
  if (red) return { red };
  return check.state === 'passed' && earlier.some((c) => c.state === 'failed')
    ? { red: null }
    : null;
}

/** The groups a session's decisions are shown in, in this order. */
export const DECISION_GROUPS = ['findings', 'decisions', 'leftOut'] as const;
export type DecisionGroup = (typeof DECISION_GROUPS)[number];

/** Which group a decision belongs to: what was left out counts as that, a checked fact or not. */
export function decisionGroup(d: DecisionRecord): DecisionGroup {
  if (d.outOfScope) return 'leftOut';
  return d.finding ? 'findings' : 'decisions';
}

/** The decisions among these records by group, the groups in order, each in the order given. */
export function decisionGroups(
  records: readonly WorkRecord[],
): { group: DecisionGroup; records: DecisionRecord[] }[] {
  const all = records.filter((r): r is DecisionRecord => r.kind === 'decision');
  return DECISION_GROUPS.map((group) => ({
    group,
    records: all.filter((d) => decisionGroup(d) === group),
  })).filter((g) => g.records.length > 0);
}
