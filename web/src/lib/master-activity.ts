// The master agent's acts on a session as lines of its Activity, among its calls and compactions:
// what it did, who decided (a card pressed, the owner's @ and words, Send as mine), and whether it
// was put back since. Plain data in and out.
import type { MasterActionRecord } from '@shared/types';
import { MASTER_ACTIVITY } from './glossary-master';
import type { CompactEntry } from './self-compact';

export function masterEntries(records: readonly MasterActionRecord[] | undefined): CompactEntry[] {
  return (records ?? []).map((r) => {
    const failed = r.outcome.startsWith('failed');
    return {
      key: `master:${r.id}`,
      at: r.at,
      kind: 'master',
      title: MASTER_ACTIVITY.title(r.tool),
      detail:
        [
          MASTER_ACTIVITY.by[r.approvedBy] ?? r.approvedBy,
          r.text,
          r.undone ? MASTER_ACTIVITY.undone : null,
          failed ? r.outcome : null,
        ]
          .filter(Boolean)
          .join(' · ') || null,
      link: null,
      failed,
    };
  });
}
