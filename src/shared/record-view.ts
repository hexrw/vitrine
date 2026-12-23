// What a session's records say together, one way for the card (`vitrine card`), the block
// `vitrine verified` prints and the session's page: what showed that a criterion is met.
// Nothing here refuses or requires anything: it only says what the records hold.
import type {
  CriterionRecord,
  HumanActionRecord,
  VerificationRecord,
  WorkRecord,
} from './types.ts';

const byTime = (a: WorkRecord, b: WorkRecord) =>
  a.createdAt - b.createdAt || a.position - b.position;

/** What showed a criterion met: a passed check, the owner's own word, or a reason given (`na`). */
export type CriterionProof =
  | { by: 'check'; check: VerificationRecord }
  | { by: 'owner'; record: HumanActionRecord }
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
  if (record) return { by: 'owner', record };
  return criterion.na ? { by: 'reason', why: criterion.na } : { by: 'none' };
}
