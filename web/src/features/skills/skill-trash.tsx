// The skills trash, beside the list: each deleted skill with where it was, when it was deleted and
// when it goes for good; Restore puts it back where it was (refused when something of that name
// is there again), and Delete for good empties one entry after a confirm.
import type { SkillTrashEntry } from '@shared/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, Link2, RotateCcw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { emptySkillEntry, refreshSkills, restoreSkill, skillTrashQuery } from '@/api/skills';
import { GROUP } from '@/components/page-group';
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
import { OnMac } from '@/features/remote/on-mac';
import { undoToastAt } from '@/hooks/use-phone';
import { ago } from '@/lib/format';
import { SKILLS, SOURCE_KIND } from '@/lib/glossary-skills';

export function SkillTrash({
  now,
  onBack,
  onOpen,
}: {
  now: number;
  onBack: () => void;
  onOpen: (id: string) => void;
}) {
  const trash = useQuery(skillTrashQuery);
  return (
    <>
      <div className="flex h-12 shrink-0 items-center gap-2 border-b px-2 sm:px-3">
        <Button
          variant="ghost"
          size="icon-sm"
          className="in-data-[list-detail=beside]:hidden pointer-coarse:size-11"
          aria-label={SKILLS.back}
          onClick={onBack}
        >
          <ChevronLeft aria-hidden="true" />
        </Button>
        <h2 className="min-w-0 flex-1 truncate pl-1 font-semibold">{SKILLS.trashTitle}</h2>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div className="grid grid-cols-[minmax(0,1fr)] max-w-[80ch] gap-4 px-4 py-3 sm:px-6">
          {trash.data && (
            <p className="break-words text-muted-foreground text-sm">
              {SKILLS.trashNote(trash.data.days, trash.data.folder)}
            </p>
          )}
          {trash.isPending ? (
            <div role="status" aria-label="Loading" className="grid gap-2">
              <Skeleton className="h-16 " />
              <Skeleton className="h-16 " />
            </div>
          ) : trash.error ? (
            <p role="alert" className="text-muted-foreground text-sm">
              {trash.error.message}
            </p>
          ) : trash.data.entries.length === 0 ? (
            <p className="text-sm">{SKILLS.trashEmpty}</p>
          ) : (
            <ul
              aria-label={SKILLS.trashTitle}
              className={`${GROUP} grid grid-cols-[minmax(0,1fr)]`}
            >
              {trash.data.entries.map((e) => (
                <TrashRow key={e.id} entry={e} now={now} onOpen={onOpen} />
              ))}
            </ul>
          )}
        </div>
      </div>
    </>
  );
}

function TrashRow({
  entry,
  now,
  onOpen,
}: {
  entry: SkillTrashEntry;
  now: number;
  onOpen: (id: string) => void;
}) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const source = entry.sourceName ?? SOURCE_KIND.personal;
  const restore = () => {
    setBusy(true);
    restoreSkill(entry.id)
      .then((back) => {
        void refreshSkills(client);
        toast.success(SKILLS.restored(entry.name), {
          ...undoToastAt(),
          description: back.path,
          action: { label: SKILLS.open, onClick: () => onOpen(back.id) },
        });
      })
      .catch((error: Error) => {
        setBusy(false);
        toastFailure(SKILLS.restoreFailed, error);
      });
  };
  const empty = () => {
    setBusy(true);
    emptySkillEntry(entry.id)
      .then(() => {
        void refreshSkills(client);
        toast.success(SKILLS.emptied(entry.name), undoToastAt());
      })
      .catch((error: Error) => {
        setBusy(false);
        toastFailure(SKILLS.emptyFailed, error);
      });
  };
  return (
    <li
      data-trash-entry={entry.id}
      className="grid grid-cols-[minmax(0,1fr)] gap-2 rounded-sm px-2 py-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
    >
      <div className="grid min-w-0 gap-0.5">
        <p className="flex min-w-0 items-baseline gap-2">
          <span className="truncate font-medium">{entry.name}</span>
          <span className="shrink-0 text-muted-foreground text-xs">{source}</span>
        </p>
        <p className="break-all font-mono text-xs text-muted-foreground leading-5">
          <span className="sr-only">{SKILLS.trashFrom} </span>
          {entry.from}
        </p>
        {entry.link && (
          <p className="flex min-w-0 items-start gap-1 text-muted-foreground text-xs">
            <Link2 aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
            <span className="break-all">{SKILLS.trashLink(entry.link)}</span>
          </p>
        )}
        <p className="text-muted-foreground text-xs">
          {SKILLS.trashDeleted(ago(entry.at, now))},{' '}
          {SKILLS.trashGoes(Math.round((entry.expiresAt - now) / 86_400_000))}
        </p>
      </div>
      <OnMac>
        <div className="flex flex-wrap gap-1.5">
          <Button
            variant="secondary"
            size="sm"
            disabled={busy}
            aria-label={SKILLS.restoreNamed(entry.name)}
            className="pointer-coarse:h-11"
            onClick={restore}
          >
            <RotateCcw aria-hidden="true" />
            {SKILLS.restore}
          </Button>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                aria-label={SKILLS.emptyNamed(entry.name)}
                className="text-destructive pointer-coarse:h-11"
              >
                <Trash2 aria-hidden="true" />
                {SKILLS.emptyOne}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent size="sm">
              <AlertDialogHeader>
                <AlertDialogTitle>{SKILLS.emptyTitle(entry.name)}</AlertDialogTitle>
                <AlertDialogDescription>{SKILLS.emptyBody}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel className="pointer-coarse:h-11">
                  {SKILLS.cancel}
                </AlertDialogCancel>
                <AlertDialogAction
                  variant="destructive"
                  className="pointer-coarse:h-11"
                  onClick={empty}
                >
                  {SKILLS.emptyAction}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </OnMac>
    </li>
  );
}
