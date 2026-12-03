// The Storage page's arithmetic: shares of the whole, the largest groups, and the restore line.
import type { StorageGroup } from '@shared/types';

/** A whole percent of `whole`; "<1%" for a sliver that is not nothing. */
export function share(part: number, whole: number): string {
  if (whole <= 0 || part <= 0) return '0%';
  const percent = (part / whole) * 100;
  return percent < 1 ? '<1%' : `${Math.round(percent)}%`;
}

/** The `count` largest groups, and the rest folded into one "N more". */
export function topGroups(groups: readonly StorageGroup[], count: number): StorageGroup[] {
  const sorted = [...groups].sort((a, b) => b.bytes - a.bytes);
  if (sorted.length <= count) return sorted;
  const rest = sorted.slice(count);
  return [
    ...sorted.slice(0, count),
    {
      key: 'other',
      label: `${rest.length} more`,
      bytes: rest.reduce((sum, g) => sum + g.bytes, 0),
      items: rest.reduce((sum, g) => sum + g.items, 0),
    },
  ];
}

/** Restores the newest backup in the Downloads folder (the server must be stopped first). */
export const RESTORE_COMMAND =
  'vitrine restore "$(ls -t ~/Downloads/vitrine-backup-*.tar | head -n 1)"';
