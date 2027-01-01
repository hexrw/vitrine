// Restore files in a session without a terminal (docs/sessions.md): the files that would change are
// listed first, then the person presses, or not. Only what was listed is put back: when it is not
// that any more, the server refuses and the list is read again. Cancel has the focus.
import type { HostedSession, SdkFilesPreview } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { restorePreviewQuery, useRestoreShown } from '@/api/hosted';
import { GROUP, GROUP_NOTE, PAGE_ROW } from '@/components/page-group';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Spinner } from '@/components/ui/spinner';
import { InlineError } from '@/features/errors/error-box';
import { type BranchPoint, restoreCount } from '@/lib/branch';
import { REWIND } from '@/lib/glossary-terminal';
import { cn } from '@/lib/utils';

const WORDS = REWIND.files;

export function RestoreFilesDialog({
  session,
  point,
  onClose,
}: {
  session: HostedSession;
  /** The prompt the files go back to. */
  point: BranchPoint;
  onClose: () => void;
}) {
  const preview = useQuery(restorePreviewQuery(session.id, point.at));
  const restore = useRestoreShown(session.id);
  // While it is read again the list before it is no answer.
  const shown = preview.isFetching || preview.isError ? null : (preview.data ?? null);
  const pending = restore.isPending;
  const go = () => {
    if (!shown?.can) return;
    restore.mutate(
      { at: point.at, seen: shown.seen },
      {
        onSuccess: ({ restored, left }) => {
          toast.success(WORDS.done(restored), left > 0 ? { description: WORDS.left(left) } : {});
          onClose();
        },
        // What was listed may not be what would change now: it is looked at again.
        onError: () => void preview.refetch(),
      },
    );
  };
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <AlertDialogContent data-rewind-dialog="files">
        <AlertDialogHeader>
          <AlertDialogTitle>{WORDS.title}</AlertDialogTitle>
          <AlertDialogDescription className="break-words">
            {WORDS.body(point.words)}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div aria-live="polite" className="grid min-w-0 gap-2">
          {preview.isFetching && (
            <p className="flex items-center gap-2 text-muted-foreground text-sm">
              <Spinner aria-hidden="true" /> {WORDS.reading}
            </p>
          )}
          {shown && !shown.can && <p className="text-sm">{shown.why}</p>}
          {shown?.can && <Files shown={shown} />}
        </div>
        {preview.isError && !preview.isFetching && (
          <InlineError
            error={preview.error}
            title={WORDS.failed}
            onTryAgain={() => void preview.refetch()}
          />
        )}
        {restore.error && !pending && <InlineError error={restore.error} title={WORDS.failed} />}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending} className="pointer-coarse:h-11">
            {shown && !shown.can ? WORDS.close : REWIND.cancel}
          </AlertDialogCancel>
          {shown?.can !== false && (
            <AlertDialogAction
              disabled={pending || !shown}
              className="pointer-coarse:h-11"
              onClick={(event) => {
                // Open until it is done, or says why it is not.
                event.preventDefault();
                go();
              }}
            >
              {pending && <Spinner aria-hidden="true" />}
              {shown ? WORDS.go(shown.count) : REWIND.restore}
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function Files({ shown }: { shown: Extract<SdkFilesPreview, { can: true }> }) {
  const more = shown.count - shown.files.length;
  return (
    <>
      <p className={cn(GROUP_NOTE, 'px-0 text-sm')}>{restoreCount(shown)}</p>
      <ul
        aria-label={WORDS.list}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a list that scrolls is reached by key
        tabIndex={0}
        className={cn(GROUP, 'max-h-[min(16rem,40dvh)] overflow-y-auto')}
      >
        {shown.files.map((file) => (
          <li key={file} className={cn(PAGE_ROW, 'break-all py-1.5 font-mono text-xs')}>
            {file}
          </li>
        ))}
        {more > 0 && <li className={cn(PAGE_ROW, 'text-muted-foreground')}>{WORDS.more(more)}</li>}
      </ul>
      <p className="text-sm">{WORDS.lost}</p>
    </>
  );
}
