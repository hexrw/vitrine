import type { TrashedItem } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { RotateCcw, Trash2 } from 'lucide-react';
import { type ReactElement, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { usePurge, useRestoreItem } from '@/api/item-mutations';
import { trashQuery } from '@/api/queries';
import { EmptyLine } from '@/components/empty-state';
import { KindIcon } from '@/components/kind-icon';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { GROUP, GROUP_NOTE } from '@/components/page-group';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { toastFailure } from '@/features/errors/toast-failure';
import { onlyOnMac } from '@/features/remote/caller';
import { OnMac } from '@/features/remote/on-mac';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import { fileUrl } from '@/lib/files';
import { ago } from '@/lib/format';
import { EMPTY } from '@/lib/glossary';
import { groupOf, KIND_LABEL } from '@/lib/kinds';
import { cn } from '@/lib/utils';

const DAY = 86_400_000;

const nameOf = (item: TrashedItem) => item.title || KIND_LABEL[item.kind];

function daysLeft(item: TrashedItem, now: number): string {
  const days = Math.max(0, Math.ceil((item.purgeAt - now) / DAY));
  if (days === 0) return 'Deleted for good today';
  return `Deleted for good in ${days} ${days === 1 ? 'day' : 'days'}`;
}

/** A picture of the item where it has one, its kind's icon otherwise. */
function Thumb({ item }: { item: TrashedItem }) {
  const key = item.thumbKey ?? item.posterKey ?? (item.kind === 'image' ? item.objectKey : null);
  return (
    <div className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-sm bg-muted text-muted-foreground">
      {key ? (
        <img
          src={fileUrl(key)}
          alt=""
          loading="lazy"
          decoding="async"
          className="size-full object-cover object-top"
        />
      ) : (
        <KindIcon group={groupOf(item.kind)} className="size-4" />
      )}
    </div>
  );
}

function Confirm({
  title,
  description,
  action,
  onConfirm,
  children,
}: {
  title: string;
  description: string;
  action: string;
  onConfirm: () => void;
  children: ReactElement;
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>{children}</AlertDialogTrigger>
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onConfirm}>
            {action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Items moved to the trash, newest first: restore one, delete one for good, or empty it. */
export function TrashPage() {
  useDocumentTitle('Trash');
  const now = useNow();
  const { data } = useQuery(trashQuery);
  const restore = useRestoreItem();
  const purge = usePurge();
  const [busy, setBusy] = useState<number | null>(null);
  const items = data?.items ?? [];
  // Deleting for good cannot be undone: a paired device restores, and the Mac deletes.
  const away = onlyOnMac();
  // When an item leaves the list (restored or deleted), the focus goes to its neighbour's
  // Restore, or to the page's heading when it was the last.
  const [leaving, setLeaving] = useState<{ id: number; next: number | null } | null>(null);
  useEffect(() => {
    if (!leaving || items.some((i) => i.id === leaving.id)) return;
    setLeaving(null);
    const target =
      (leaving.next !== null &&
        document.querySelector<HTMLElement>(`[data-trash="${leaving.next}"] button`)) ||
      document.querySelector<HTMLElement>('#main h1');
    target?.focus();
  }, [items, leaving]);
  const leave = (item: TrashedItem) => {
    const at = items.findIndex((i) => i.id === item.id);
    const next = items[at + 1] ?? items[at - 1] ?? null;
    setLeaving({ id: item.id, next: next?.id ?? null });
  };

  const onRestore = (item: TrashedItem) => {
    setBusy(item.id);
    leave(item);
    restore.mutate(
      { itemId: item.id, sessionId: item.sessionId },
      {
        onSuccess: () => toast.success(`Restored ${nameOf(item)}`),
        onError: (error) => toastFailure('Could not restore it', error),
        onSettled: () => setBusy(null),
      },
    );
  };
  const onPurge = (item: TrashedItem | null) => {
    if (item) leave(item);
    purge.mutate(item ? item.id : null, {
      onSuccess: () =>
        toast.success(item ? `Deleted ${nameOf(item)} for good` : 'Emptied the trash'),
      onError: (error) => toastFailure('Could not delete', error),
    });
  };

  return (
    <PageFrame
      crumb="Trash"
      underBoard={false}
      ground="grouped"
      count={items.length > 0 ? items.length : undefined}
      actions={
        items.length > 0 && (
          <Confirm
            title="Empty the trash?"
            description={`${items.length} ${items.length === 1 ? 'item and its file are' : 'items and their files are'} deleted for good. This cannot be undone.`}
            action="Empty the trash"
            onConfirm={() => onPurge(null)}
          >
            <Button
              variant="outline"
              size="sm"
              disabled={purge.isPending || away !== null}
              title={away ?? undefined}
            >
              <Trash2 aria-hidden="true" />
              Empty the trash
            </Button>
          </Confirm>
        )
      }
    >
      <PageTitle>Trash</PageTitle>
      <p className={GROUP_NOTE}>
        {data
          ? `Removed items stay here ${data.retentionDays} days, then they and their files are deleted for good.`
          : 'Removed items stay here for a while before they are deleted for good.'}{' '}
        <Link
          to="/settings"
          search={{ group: 'retention' }}
          className="no-underline hover:underline"
        >
          Change how long
        </Link>
        {away !== null && items.length > 0 && (
          <>
            {' '}
            Deleting for good: <OnMac>{null}</OnMac>
          </>
        )}
      </p>
      {!data ? (
        <div role="status" aria-label="Loading the trash" className="mt-2 grid gap-1">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-14 rounded-xl" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyLine icon={Trash2} className="mt-2">
          {EMPTY.trash}
        </EmptyLine>
      ) : (
        <ul className={cn(GROUP, 'mt-2')}>
          {items.map((item) => (
            <li
              key={item.id}
              data-trash={item.id}
              className="flex min-h-(--row-two-h) flex-wrap items-center gap-x-3 gap-y-1 rounded-sm px-2 py-1 hover:bg-fill phone:py-2"
            >
              <Thumb item={item} />
              <div className="min-w-0 flex-[1_1_16rem]">
                <p className="truncate">{nameOf(item)}</p>
                <p className="truncate text-muted-foreground text-xs">
                  {KIND_LABEL[item.kind]} from{' '}
                  <Link
                    to="/s/$id"
                    params={{ id: item.sessionId }}
                    className="no-underline hover:underline"
                  >
                    {item.sessionName ?? item.sessionId.slice(0, 8)}
                  </Link>
                  {' · '}removed {ago(item.trashedAt, now)} · {daysLeft(item, now)}
                </p>
              </div>
              <div className="ml-auto flex shrink-0 items-center gap-1.5">
                <Button
                  variant="outline"
                  size="sm"
                  aria-disabled={busy === item.id}
                  onClick={() => {
                    if (busy !== item.id) onRestore(item);
                  }}
                  className="aria-disabled:opacity-50"
                >
                  <RotateCcw aria-hidden="true" />
                  Restore
                </Button>
                <Confirm
                  title={`Delete ${nameOf(item)} for good?`}
                  description="It and its file are deleted now. This cannot be undone."
                  action="Delete for good"
                  onConfirm={() => onPurge(item)}
                >
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-destructive"
                    disabled={away !== null}
                    title={away ?? undefined}
                  >
                    Delete for good
                  </Button>
                </Confirm>
              </div>
            </li>
          ))}
        </ul>
      )}
    </PageFrame>
  );
}
