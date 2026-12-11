// The toasts of new warnings: each raise once, across this browser's tabs (localStorage), and only
// those raised since the app opened in this tab (`since`), so opening a page replays nothing.
import type { InboxToast } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { useEffect } from 'react';
import { toast } from 'sonner';
import { boardQuery } from '@/api/queries';
import { readStored, writeStored } from '@/hooks/use-stored';
import { INBOX, kindLabel } from '@/lib/glossary-inbox';
import { appPath, toastKey, toastsToShow } from '@/lib/inbox';

const KEY = 'vitrine.inbox.toasted';
const KEPT = 50;
const EMPTY: readonly InboxToast[] = [];

function seen(): string[] {
  try {
    const value: unknown = JSON.parse(readStored(KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export default function InboxToasts({ since }: { since: number }) {
  const router = useRouter();
  const board = useQuery({
    ...boardQuery,
    select: (b) => b.inbox?.recent ?? EMPTY,
  }).data;
  useEffect(() => {
    if (!board) return;
    const done = seen();
    const show = toastsToShow(board, new Set(done), since, true);
    if (show.length === 0) return;
    writeStored(KEY, JSON.stringify([...done, ...show.map(toastKey)].slice(-KEPT)));
    for (const t of show) {
      const path = appPath(t.path);
      toast.warning(t.title, {
        id: toastKey(t),
        description: kindLabel(t.kind),
        duration: 8000,
        action: path
          ? { label: INBOX.open, onClick: () => void router.history.push(path) }
          : undefined,
      });
    }
  }, [board, router, since]);
  return null;
}
