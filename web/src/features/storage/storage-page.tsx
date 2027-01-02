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
import { GROUP, GROUP_HEADING, GROUP_NOTE } from '@/components/page-group';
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
import { WorktreeGroup } from '@/features/worktrees/worktree-group';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import { ago, bytes } from '@/lib/format';
import { REMOVE_FOR_GOOD } from '@/lib/glossary';
import { LOAD } from '@/lib/glossary-load';
import { groupOf, isItemKind, KIND_LABEL } from '@/lib/kinds';
import { RESTORE_COMMAND, share, topGroups } from '@/lib/storage';
import { cn } from '@/lib/utils';
import { MachineLoadView } from './machine-load';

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
        className="text-foreground no-underline hover:underline phone:inline-block phone:max-w-full phone:truncate phone:py-3 phone:align-top"
      >
        {group.label ?? group.key}
      </Link>
    );
  }
  return (
    <Link
      to="/s/$id"
      params={{ id: group.key }}
      className="text-foreground no-underline hover:underline phone:inline-block phone:max-w-full phone:truncate phone:py-3 phone:align-top"
    >
      {group.label ?? <span className="text-muted-foreground">Unnamed session</span>}
    </Link>
  );
}

/** Groups ranked by size, a line each: the name, a 2 px bar (the largest's is full), size and share. */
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
  if (groups.length === 0)
    return <p className="card px-3 py-2.5 text-muted-foreground text-sm">Nothing stored.</p>;
  return (
    <ol className={cn(GROUP, 'min-w-0')}>
      {groups.map((g) => (
        <li
          key={g.key}
          className="grid min-h-(--row-h) min-w-0 grid-cols-[minmax(0,1fr)_4rem_4.5rem_2.25rem] items-center gap-x-3 px-2 text-sm"
        >
          <span className="min-w-0 truncate">
            {groupName(g, by)}
            <span className="sr-only">, {plural(g.items, 'item', 'items')}</span>
          </span>
          <span aria-hidden="true">
            <span
              className="block h-1 rounded-full bg-mark-quiet"
              style={{ width: `${Math.max(1.5, (g.bytes / max) * 100)}%` }}
            />
          </span>
          <span className="text-right font-mono text-xs tabular-nums">{bytes(g.bytes)}</span>
          <span className="fact text-right">{share(g.bytes, whole)}</span>
        </li>
      ))}
    </ol>
  );
}

function Largest({ items, now }: { items: readonly StorageItem[]; now: number }) {
  if (items.length === 0)
    return <p className="card px-3 py-2.5 text-muted-foreground">Nothing stored yet.</p>;
  return (
    <div className="card overflow-x-auto">
      <table className="page-table w-full min-w-[36rem] table-fixed text-sm">
        <caption className="sr-only">The largest items, largest first</caption>
        <colgroup>
          <col className="w-[42%]" />
          <col className="w-[31%]" />
          <col className="w-[13%]" />
          <col className="w-[14%]" />
        </colgroup>
        <thead>
          <tr className="h-7 border-b text-muted-foreground text-xs">
            <th scope="col" className="pr-3 text-left font-normal">
              Item
            </th>
            <th scope="col" className="px-3 text-left font-normal">
              Session
            </th>
            <th scope="col" className="px-3 text-right font-normal">
              Size
            </th>
            <th scope="col" className="pl-3 text-right font-normal">
              Added
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.itemId} className="h-(--row-h) hover:bg-fill">
              <th scope="row" className="max-w-0 pr-3 text-left font-normal">
                <span className="flex min-w-0 items-center gap-2">
                  <KindIcon
                    group={groupOf(item.kind)}
                    className="size-3.5 shrink-0 text-muted-foreground"
                  />
                  {item.trashed ? (
                    <Link
                      to="/trash"
                      className="min-w-0 truncate text-foreground no-underline hover:underline phone:py-3"
                    >
                      {item.title ?? KIND_LABEL[item.kind]}
                    </Link>
                  ) : (
                    <Link
                      to="/s/$id"
                      params={{ id: item.sessionId }}
                      hash={`item-${item.itemId}`}
                      className="min-w-0 truncate text-foreground no-underline hover:underline phone:py-3"
                    >
                      {item.title ?? KIND_LABEL[item.kind]}
                    </Link>
                  )}
                  {item.trashed && (
                    <span className="shrink-0 text-muted-foreground text-xs">In the trash</span>
                  )}
                </span>
              </th>
              <td className="max-w-0 truncate px-3 text-muted-foreground">
                {item.sessionName ?? 'Unnamed session'}
              </td>
              <td className="whitespace-nowrap px-3 text-right font-mono text-xs tabular-nums">
                {bytes(item.bytes)}
              </td>
              <td className="fact whitespace-nowrap pl-3 text-right">{ago(item.createdAt, now)}</td>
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
    <div className="card divide-y">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-8 gap-y-2 px-3 py-2">
        <div className="min-w-0 flex-[1_1_18rem]">
          <Label htmlFor={trashId} className="font-normal text-sm">
            Keep trashed items for
          </Label>
          <p className="text-muted-foreground text-xs">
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
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-8 gap-y-2 px-3 py-2">
        <div className="min-w-0 flex-[1_1_18rem]">
          <Label htmlFor={`${videoId}-on`} className="font-normal text-sm">
            Move old videos to the trash
          </Label>
          <p className="text-muted-foreground text-xs">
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
    <PageFrame crumb="Storage and backup" underBoard={false} ground="grouped">
      <PageTitle>Storage and backup</PageTitle>
      {error ? (
        <EmptyState icon={HardDrive} title="The storage could not be measured">
          <p>The server said: {error.message}</p>
        </EmptyState>
      ) : !data ? (
        <div role="status" aria-label="Measuring the storage" className="grid gap-4">
          <Skeleton className="h-10 w-full max-w-3xl rounded-xl" />
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      ) : (
        <StorageBody data={data} settings={settings} now={now} />
      )}
      <section aria-labelledby="machine-load" className="mt-5">
        <h2 id="machine-load" className={GROUP_HEADING}>
          {LOAD.title}
        </h2>
        <MachineLoadView />
      </section>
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
      {/* The page's one large figure is all of it; what it is made of follows on the line. */}
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-3">
        <p className="font-semibold text-lg tabular-nums">{bytes(total)}</p>
        <dl className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          {[
            { label: 'files', value: bytes(data.filesBytes) },
            { label: 'database', value: bytes(data.databaseBytes) },
            {
              label: `in the trash, ${plural(data.trash.items, 'item', 'items')}`,
              value: bytes(data.trash.bytes),
            },
            { label: 'a cleanup would free', value: bytes(cleanup) },
          ].map((f) => (
            <div key={f.label} className="flex flex-row-reverse items-baseline gap-1.5">
              <dt className="text-muted-foreground text-xs">{f.label}</dt>
              <dd className="font-mono text-xs tabular-nums">{f.value}</dd>
            </div>
          ))}
        </dl>
      </div>
      {(data.archivedSessions ?? 0) > 0 && (
        // Where removing for good is found: the archived sessions, listed on the board.
        <p className="mt-1 px-3 text-muted-foreground text-sm" data-archived-sessions="">
          {REMOVE_FOR_GOOD.storage(data.archivedSessions ?? 0)}{' '}
          <Link to="/everything" search={{ hidden: true }}>
            {REMOVE_FOR_GOOD.storageLink}
          </Link>
        </p>
      )}

      {/* By the page's own width, not the window's: the sessions list may stand beside it. */}
      <div className="@container mt-4">
        <div className="grid grid-cols-1 items-start gap-x-5 gap-y-5 @2xl:grid-cols-2 @5xl:grid-cols-3">
          <section aria-labelledby="storage-kind" className="min-w-0">
            <h2 id="storage-kind" className={GROUP_HEADING}>
              By kind
            </h2>
            <BarList groups={data.byKind.filter((g) => g.bytes > 0)} by="kind" whole={stored} />
          </section>
          <section aria-labelledby="storage-project" className="min-w-0">
            <h2 id="storage-project" className={GROUP_HEADING}>
              By project
            </h2>
            <BarList groups={topGroups(data.byProject, 6)} by="project" whole={stored} />
          </section>
          <section aria-labelledby="storage-session" className="min-w-0">
            <h2 id="storage-session" className={GROUP_HEADING}>
              By session
            </h2>
            <BarList groups={data.bySession.slice(0, 8)} by="session" whole={stored} />
            {data.bySession.length > 8 && (
              <p className={cn(GROUP_NOTE, 'mt-1.5')}>
                The 8 largest of {data.bySession.length} sessions with files.
              </p>
            )}
          </section>
        </div>
      </div>

      <section aria-labelledby="storage-largest" className="mt-5">
        <h2 id="storage-largest" className={GROUP_HEADING}>
          Largest items
        </h2>
        <Largest items={data.largest} now={now} />
      </section>

      {/* Not in Vitrine's own folder, but where a person looks for what takes space. */}
      <WorktreeGroup sizes now={now} className="mt-5" />

      <div className="mt-5 grid grid-cols-1 items-start gap-5 xl:grid-cols-2">
        <section aria-labelledby="storage-cleanup">
          <h2 id="storage-cleanup" className={GROUP_HEADING}>
            Cleanup
          </h2>
          <div className="card grid grid-cols-1 gap-3 p-3 text-sm">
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
          <h2 id="storage-backup" className={GROUP_HEADING}>
            Backup
          </h2>
          <div className="card grid grid-cols-1 gap-3 p-3 text-sm">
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
              <div className="flex items-center gap-2 rounded-lg bg-(--code-bg) py-1 pr-1 pl-3">
                <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-xs">
                  {RESTORE_COMMAND}
                </code>
                <CopyButton text={RESTORE_COMMAND} what="the restore command" />
              </div>
            </div>
          </div>
        </section>
      </div>

      <section aria-labelledby="storage-retention" className="mt-5 max-w-3xl">
        <h2 id="storage-retention" className={GROUP_HEADING}>
          Retention
        </h2>
        {settings ? <Retention settings={settings} /> : <Skeleton className="h-24 rounded-xl" />}
      </section>
    </>
  );
}
