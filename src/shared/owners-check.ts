// Whose word a "the owner checked it" is, one rule for the server, the command and the pages.
// The owner's own: they pressed Looks right on the session's page, or Confirm beside what the
// session reported there. Anything else is the session's report of what they told it, which
// counts as no check of theirs until they confirm it.
import type { HumanActionRecord, WorkRecord } from './types.ts';

type Said = Pick<HumanActionRecord, 'category' | 'createdBy' | 'ownerWord'>;

/** A check that is the owner's own word: said on the page, or confirmed there. */
export const ownersCheck = (r: Said): boolean =>
  r.category === 'checked' && (r.createdBy === 'owner' || r.ownerWord?.word === 'confirmed');

/** A check of the owner's that only the session says they did. */
export const reportedCheck = (r: Said): boolean => r.category === 'checked' && !ownersCheck(r);

const byTime = (a: WorkRecord, b: WorkRecord) =>
  a.createdAt - b.createdAt || a.position - b.position;

/**
 * What stands as said of the session's work: the newest of the owner's "Looks right", "Not
 * right" and the reports they confirmed, or a newer report the session wrote. A report never
 * takes the place of a check of the owner's own that still stands (no passing check is newer),
 * and one they said is not their word is no word at all. A confirmed report keeps its own time:
 * the owner confirms what they said then, not the checks made since.
 */
export function ownerVerdict(records: readonly WorkRecord[]): HumanActionRecord | null {
  const said = records
    .filter(
      (r): r is HumanActionRecord =>
        r.kind === 'human' &&
        r.state === 'done' &&
        r.ownerWord?.word !== 'disputed' &&
        (r.category === 'checked' || (r.category === 'rejected' && r.createdBy === 'owner')),
    )
    .sort(byTime);
  const newest = said.at(-1) ?? null;
  if (!newest || !reportedCheck(newest)) return newest;
  const own = said.findLast((r) => !reportedCheck(r));
  if (!own || !ownersCheck(own)) return newest;
  const lastPass = Math.max(
    0,
    ...records
      .filter((r) => r.kind === 'verification' && r.state === 'passed' && !r.notVerified)
      .map((r) => r.createdAt),
  );
  return own.createdAt >= lastPass ? own : newest;
}
