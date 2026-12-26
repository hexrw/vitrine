import type { AppSettings, StorageGroup, StorageItem, StorageResponse } from '@shared/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Download, HardDrive, Trash2 } from 'lucide-react';
import { type ReactNode, useId } from 'react';
import { toast } from 'sonner';
import { usePurge } from '@/api/item-mutations';
import { usePatchSettings } from '@/api/mutations';
import { settingsQuery, storageQuery, trashQuery } from '@/api/queries';
import { CopyButton } from '@/components/copy-button';
import { DaysField } from '@/components/days-field';
import { EmptyState, Phrase } from '@/components/empty-state';
import { KindIcon } from '@/components/kind-icon';
import { PageFrame, PageTitle } from '@/components/page-frame';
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
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { toastFailure } from '@/features/errors/toast-failure';
import { onlyOnMac } from '@/features/remote/caller';
import { OnMac } from '@/features/remote/on-mac';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import { ago, bytes } from '@/lib/format';
import { REMOVE_FOR_GOOD } from '@/lib/glossary';
import { groupOf, isItemKind, KIND_LABEL } from '@/lib/kinds';
import { RESTORE_COMMAND, share, topGroups } from '@/lib/storage';
import { cn } from '@/lib/utils';

const CARD = 'card';
const HEADING = 'type-section';
const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** A group's name: a kind's word, a project's or session's name, "No project". */
function groupName(group: StorageGroup, by: 'kind' | 'project' | 'session'): ReactNode {
  if (by === 'kind') return isItemKind(group.key) ? KIND_LABEL[group.key] : group.key;
  if (group.key === 'other') return <span className="text-muted-foreground">{group.label}</span>;
  if (by === 'project') {
    return group.key === 'none' ? (
      <span className="text-muted-foreground">No project</span>
    ) : (
      <Link
        to="/p/$id"
        params={{ id: group.key }}
        className="text-foreground no-underline hover:underline"
      >
        {group.label ?? group.key}
      </Link>
    );
  }
  return (
    <Link
      to="/s/$id"
      params={{ id: group.key }}
      className="text-foreground no-underline hover:underline"
    >
      {group.label ?? <span className="text-muted-foreground">Unnamed session</span>}
    </Link>
  );
}

/** Groups ranked by size: a thin bar each in the accent, the largest the full width. */
function BarList({
  groups,
  by,
  whole,
}: {
  groups: readonly StorageGroup[];
  by: 'kind' | 'project' | 'session';
  whole: number;
}) {
  const max = Math.max(...groups.map((g) => g.bytes), 1);
  if (groups.length === 0) return <p className="text-muted-foreground text-sm">Nothing stored.</p>;
  return (
    <ol className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
      {groups.map((g) => (
        <li key={g.key} className="flex min-w-0 flex-col gap-1">
          <div className="flex items-baseline justify-between gap-4 text-sm">
            <span className="min-w-0 truncate">{groupName(g, by)}</span>
            <span className="shrink-0 tabular-nums">
              {bytes(g.bytes)}
              <span className="ml-2 inline-block w-9 text-right text-muted-foreground">
                {share(g.bytes, whole)}
              </span>
            </span>
          </div>
          <span className="block h-1.5 rounded-full bg-fill" aria-hidden="true">
            <span
              className={cn(
                'block h-full rounded-full',
                g.key === 'other' ? 'bg-idle' : 'bg-primary',
              )}
              style={{ width: `${Math.max(0.5, (g.bytes / max) * 100)}%` }}
            />
          </span>
          <span className="sr-only">{plural(g.items, 'item', 'items')}</span>
        </li>
      ))}
    </ol>
  );
}

function Largest({ items, now }: { items: readonly StorageItem[]; now: number }) {
  if (items.length === 0)
    return <p className="px-4 py-3 text-muted-foreground">Nothing stored yet.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[40rem] table-fixed text-sm">
        <caption className="sr-only">The largest items, largest first</caption>
        <colgroup>
          <col className="w-[46%]" />
          <col className="w-[32%]" />
          <col className="w-[11%]" />
          <col className="w-[11%]" />
        </colgroup>
        <thead>
          <tr className="text-muted-foreground text-xs">
            <th scope="col" className="px-4 pt-3 pb-2 text-left font-normal">
              Item
            </th>
            <th scope="col" className="px-3 pt-3 pb-2 text-left font-normal">
              Session
            </th>
            <th scope="col" className="px-3 pt-3 pb-2 text-right font-normal">
              Size
            </th>
            <th scope="col" className="px-4 pt-3 pb-2 text-right font-normal">
              Added
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.itemId} className="border-t">
              <th scope="row" className="max-w-0 px-4 py-2 text-left font-normal">
                <span className="flex min-w-0 items-center gap-2">
                  <KindIcon
                    group={groupOf(item.kind)}
                    className="size-3.5 shrink-0 text-muted-foreground"
                  />
                  {item.trashed ? (
                    <Link
                      to="/trash"
                      className="min-w-0 truncate text-foreground no-underline hover:underline"
                    >
                      {item.title ?? KIND_LABEL[item.kind]}
                    </Link>
                  ) : (
                    <Link
                      to="/s/$id"
                      params={{ id: item.sessionId }}
                      hash={`item-${item.itemId}`}
                      className="min-w-0 truncate text-foreground no-underline hover:underline"
                    >
                      {item.title ?? KIND_LABEL[item.kind]}
                    </Link>
                  )}
                  {item.trashed && (
                    <span className="shrink-0 rounded-full bg-fill px-2 text-xs text-muted-foreground leading-5">
                      In the trash
                    </span>
                  )}
                </span>
              </th>
              <td className="max-w-0 truncate px-3 py-2 text-muted-foreground">
                {item.sessionName ?? 'Unnamed session'}
              </td>
              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                {bytes(item.bytes)}
              </td>
              <td className="whitespace-nowrap px-4 py-2 text-right text-muted-foreground">
                {ago(item.createdAt, now)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const DEFAULT_VIDEO_DAYS = 90;

function Retention({ settings }: { settings: AppSettings }) {
  const trashId = useId();
  const videoId = useId();
  const patch = usePatchSettings();
  const queryClient = useQueryClient();
  const save = (change: Partial<AppSettings>, done: string) =>
    patch.mutate(change, {
      onSuccess: () => {
        toast.success(done);
        void queryClient.invalidateQueries({ queryKey: storageQuery.queryKey });
      },
      onError: (error) => toastFailure('Could not save the setting', error),
    });
  const videoDays = settings.videoRetentionDays ?? null;
  return (
    <div className={cn(CARD, 'divide-y')}>
      <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3 px-5 py-4">
        <div className="min-w-0 flex-[1_1_18rem]">
          <Label htmlFor={trashId} className="font-semibold text-[0.9375rem]">
            Keep trashed items for
          </Label>
          <p className="mt-0.5 text-muted-foreground text-sm">
            Then they and their files are deleted for good, unless restored.
          </p>
        </div>
        <DaysField
          id={trashId}
          value={settings.trashRetentionDays}
          onSave={(trashRetentionDays) =>
            save({ trashRetentionDays }, `Trashed items are kept ${trashRetentionDays} days`)
          }
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3 px-5 py-4">
        <div className="min-w-0 flex-[1_1_18rem]">
          <Label htmlFor={`${videoId}-on`} className="font-semibold text-[0.9375rem]">
            Move old videos to the trash
          </Label>
          <p className="mt-0.5 text-muted-foreground text-sm">
            The hourly cleanup moves videos older than this to the trash, except those of pinned
            sessions. Off keeps videos for good.
          </p>
        </div>
        <div className="flex items-center gap-4">
          <Switch
            id={`${videoId}-on`}
            aria-label="Move old videos to the trash"
            checked={videoDays !== null}
            onCheckedChange={(on) =>
              save(
                { videoRetentionDays: on ? DEFAULT_VIDEO_DAYS : null },
                on
                  ? `Videos older than ${DEFAULT_VIDEO_DAYS} days move to the trash`
                  : 'Videos are kept for good',
              )
            }
          />
          <DaysField
            id={videoId}
            label="Move videos to the trash after"
            value={videoDays ?? DEFAULT_VIDEO_DAYS}
            disabled={videoDays === null}
            onSave={(days) =>
              save({ videoRetentionDays: days }, `Videos older than ${days} days move to the trash`)
            }
          />
        </div>
      </div>
    </div>
  );
}

function EmptyTrashButton({ items, size }: { items: number; size: number }) {
  const purge = usePurge();
  const queryClient = useQueryClient();
  const away = onlyOnMac();
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        {/* Unavailable rather than disabled once empty: emptying it keeps the focus here. */}
        <Button
          variant="outline"
          size="sm"
          disabled={away !== null}
          title={away ?? undefined}
          aria-disabled={items === 0 || purge.isPending}
          onClick={(event) => {
            if (items === 0 || purge.isPending) event.preventDefault();
          }}
          className="aria-disabled:opacity-50"
        >
          <Trash2 aria-hidden="true" />
          Empty trash
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>Empty the trash?</AlertDialogTitle>
          <AlertDialogDescription>
            {plural(items, 'item', 'items')} and their files ({bytes(size)}) are deleted for good.
            This cannot be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() =>
              purge.mutate(null, {
                onSuccess: () => {
                  toast.success('The trash is empty');
                  void queryClient.invalidateQueries({ queryKey: storageQuery.queryKey });
                  void queryClient.invalidateQueries({ queryKey: trashQuery.queryKey });
                },
                onError: (error) => toastFailure('The trash could not be emptied', error),
              })
            }
          >
            Empty the trash
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * Where the disk goes (by kind, project and session, and the largest items),
 * what a cleanup frees, how long trashed items and videos are kept, and the
 * backup: one archive of the database and every file, with the line that
 * restores it.
 */
export function StoragePage() {
  useDocumentTitle('Storage and backup');
  const now = useNow();
  const { data, error } = useQuery(storageQuery);
  const settings = useQuery(settingsQuery).data?.settings;

  return (
    <PageFrame crumb="Storage and backup" underBoard={false}>
      <PageTitle>Storage and backup</PageTitle>
      {error ? (
        <EmptyState icon={HardDrive} title="The storage could not be measured">
          <p>The server said: {error.message}</p>
        </EmptyState>
      ) : !data ? (
        <div role="status" aria-label="Measuring the storage" className="mt-6 grid gap-4">
          <Skeleton className="h-16 w-full max-w-3xl rounded-2xl" />
          <Skeleton className="h-72 w-full rounded-2xl" />
        </div>
      ) : (
        <StorageBody data={data} settings={settings} now={now} />
      )}
    </PageFrame>
  );
}

function StorageBody({
  data,
  settings,
  now,
}: {
  data: StorageResponse;
  settings: AppSettings | undefined;
  now: number;
}) {
  const total = data.databaseBytes + data.filesBytes;
  const stored = data.byKind.reduce((sum, g) => sum + g.bytes, 0);
  const cleanup = data.cleanup.trashBytes + data.cleanup.videoBytes;
  return (
    <>
      <p className="mt-1 text-muted-foreground">
        {bytes(total)} in all: {bytes(data.filesBytes)} of files and {bytes(data.databaseBytes)} of
        database.
      </p>
      {(data.archivedSessions ?? 0) > 0 && (
        // Where removing for good is found: the archived sessions, listed on the board.
        <p className="mt-1 text-muted-foreground text-sm" data-archived-sessions="">
          {REMOVE_FOR_GOOD.storage(data.archivedSessions ?? 0)}{' '}
          <Link to="/everything" search={{ hidden: true }}>
            {REMOVE_FOR_GOOD.storageLink}
          </Link>
        </p>
      )}

      <dl className="mt-6 grid max-w-4xl grid-cols-2 gap-x-8 gap-y-4 sm:grid-cols-4">
        {[
          { label: 'files', value: bytes(data.filesBytes) },
          { label: 'database', value: bytes(data.databaseBytes) },
          {
            label: `in the trash, ${plural(data.trash.items, 'item', 'items')}`,
            value: bytes(data.trash.bytes),
          },
          { label: 'a cleanup would free', value: bytes(cleanup) },
        ].map((f) => (
          <div key={f.label} className="flex flex-col-reverse">
            <dt className="text-muted-foreground text-xs">{f.label}</dt>
            <dd className="font-semibold text-[1.375rem] tabular-nums leading-7">{f.value}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-6 grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
        <section aria-labelledby="storage-kind" className={cn(CARD, 'min-w-0 card-pad-compact')}>
          <h2 id="storage-kind" className={cn(HEADING, 'mb-3')}>
            By kind
          </h2>
          <BarList groups={data.byKind.filter((g) => g.bytes > 0)} by="kind" whole={stored} />
        </section>
        <section aria-labelledby="storage-project" className={cn(CARD, 'min-w-0 card-pad-compact')}>
          <h2 id="storage-project" className={cn(HEADING, 'mb-3')}>
            By project
          </h2>
          <BarList groups={topGroups(data.byProject, 6)} by="project" whole={stored} />
        </section>
        <section aria-labelledby="storage-session" className={cn(CARD, 'min-w-0 card-pad-compact')}>
          <h2 id="storage-session" className={cn(HEADING, 'mb-3')}>
            By session
          </h2>
          <BarList groups={data.bySession.slice(0, 8)} by="session" whole={stored} />
          {data.bySession.length > 8 && (
            <p className="mt-3 text-muted-foreground text-xs">
              The 8 largest of {data.bySession.length} sessions with files.
            </p>
          )}
        </section>
      </div>

      <section aria-labelledby="storage-largest" className="mt-8">
        <h2 id="storage-largest" className={cn(HEADING, 'mb-3')}>
          Largest items
        </h2>
        <div className={CARD}>
          <Largest items={data.largest} now={now} />
        </div>
      </section>

      <div className="mt-8 grid grid-cols-1 items-start gap-x-6 gap-y-8 xl:grid-cols-2">
        <section aria-labelledby="storage-cleanup">
          <h2 id="storage-cleanup" className={cn(HEADING, 'mb-3')}>
            Cleanup
          </h2>
          <div className={cn(CARD, 'grid grid-cols-1 gap-3 card-pad-compact text-sm')}>
            <p>
              Emptying the trash now frees{' '}
              <strong className="font-semibold">{bytes(data.cleanup.trashBytes)}</strong> (
              {plural(data.trash.items, 'item', 'items')}).
              {data.trash.expiringItems > 0 &&
                ` The next hourly purge deletes ${data.trash.expiringItems.toLocaleString('en-US')} of them (${bytes(data.trash.expiringBytes)}) for good anyway.`}
            </p>
            <p>
              {data.cleanup.videoRetentionDays === null ? (
                'Videos are kept for good; turn on the video setting below to move old ones to the trash.'
              ) : data.cleanup.videos > 0 ? (
                <>
                  The next purge moves {plural(data.cleanup.videos, 'video', 'videos')} older than{' '}
                  {data.cleanup.videoRetentionDays} days to the trash (
                  <span className="tabular-nums">{bytes(data.cleanup.videoBytes)}</span>).
                </>
              ) : (
                `No video is older than ${data.cleanup.videoRetentionDays} days.`
              )}
            </p>
            {data.orphanFiles > 0 && (
              <p className="text-muted-foreground">
                {plural(data.orphanFiles, 'file', 'files')} ({bytes(data.orphanBytes)}) in the files
                folder belong to no item; nothing deletes them.
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <EmptyTrashButton items={data.trash.items} size={data.trash.bytes} />
              <OnMac>{null}</OnMac>
              <Button asChild variant="ghost" size="sm">
                <Link to="/trash" className="no-underline">
                  Open the trash
                </Link>
              </Button>
            </div>
          </div>
        </section>

        <section aria-labelledby="storage-backup">
          <h2 id="storage-backup" className={cn(HEADING, 'mb-3')}>
            Backup
          </h2>
          <div className={cn(CARD, 'grid grid-cols-1 gap-3 card-pad-compact text-sm')}>
            <p>
              One archive of the database and every stored file, about {bytes(total)}. It is safe to
              download while the server runs.
            </p>
            <div>
              <OnMac>
                <Button asChild size="sm">
                  <a href="/api/backup" download className="no-underline">
                    <Download aria-hidden="true" />
                    Download backup
                  </a>
                </Button>
              </OnMac>
            </div>
            <div className="grid min-w-0 grid-cols-1 gap-1.5">
              <p className="text-muted-foreground">
                To restore it, stop the server, then run this in a terminal. It restores the newest
                backup in Downloads; <Phrase>--force</Phrase> replaces a store in use and keeps it
                aside.
              </p>
              <div className="flex items-center gap-2 rounded-xl bg-muted py-1 pr-1 pl-3">
                <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-[0.75rem]">
                  {RESTORE_COMMAND}
                </code>
                <CopyButton text={RESTORE_COMMAND} what="the restore command" />
              </div>
            </div>
          </div>
        </section>
      </div>

      <section aria-labelledby="storage-retention" className="mt-8 max-w-3xl">
        <h2 id="storage-retention" className={cn(HEADING, 'mb-3')}>
          Retention
        </h2>
        {settings ? <Retention settings={settings} /> : <Skeleton className="h-36 rounded-2xl" />}
      </section>
    </>
  );
}
