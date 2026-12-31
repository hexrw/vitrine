// Stop and Done for one session or several, as the Sessions list and a team's page run them
// (docs/sessions.md, "Life cycle"): one function each, with its toast and the way back in it.
import type { HostedSession } from '@shared/types';
import { toast } from 'sonner';
import { type HostedAction, useHostedAction } from '@/api/hosted';
import { useArchiveHosted } from '@/api/lifecycle';
import { toastFailure } from '@/features/errors/toast-failure';
import { LIFECYCLE, TERMINAL } from '@/lib/glossary-terminal';
import { hostedTitle, shortName, stoppable, UNDO_TOAST_MS } from '@/lib/hosted';

export interface SessionEndsOptions {
  /** Every session as the list has them now. */
  sessions: readonly HostedSession[];
  /** They were archived, or brought back; `undone` when that was an Undo. */
  onMoved?: (ids: readonly string[], how: { archived: boolean; undone: boolean }) => void;
  /** Where archived ones are listed, beside Undo; absent where the page still shows them. */
  showArchived?: () => void;
}

export function useSessionEnds({ sessions, onMoved, showArchived }: SessionEndsOptions) {
  const action = useHostedAction();
  const archiveHosted = useArchiveHosted();

  /** Archives them, or brings them back; the toast takes it back. */
  const archive = (targets: readonly HostedSession[], archived: boolean, undo = true) => {
    const ids = targets.map((s) => s.id);
    const one = targets.length === 1 ? targets[0] : undefined;
    archiveHosted.mutate(
      { ids, archived },
      {
        onSuccess: () => {
          onMoved?.(ids, { archived, undone: !undo });
          const words = archived
            ? one
              ? LIFECYCLE.archivedToast(shortName(hostedTitle(one)))
              : LIFECYCLE.archivedToastMany(ids.length)
            : one
              ? LIFECYCLE.backToast(shortName(hostedTitle(one)))
              : LIFECYCLE.backToastMany(ids.length);
          toast.success(words, {
            // Long enough to reach Undo; the one after Undo itself goes as any other.
            duration: undo ? UNDO_TOAST_MS : undefined,
            action: undo
              ? { label: LIFECYCLE.undo, onClick: () => archive(targets, !archived, false) }
              : undefined,
            // Where they went: the Archived view, beside Undo.
            cancel:
              undo && archived && showArchived
                ? { label: LIFECYCLE.showArchived, onClick: showArchived }
                : undefined,
          });
        },
        onError: (error) =>
          toastFailure(archived ? LIFECYCLE.archiveFailed : LIFECYCLE.bringBackFailed, error),
      },
    );
  };

  /**
   * Stop: puts the ones that run to sleep, as the list has them now (one that fell asleep since its
   * menu opened has nothing to stop). The toast names it, or how many, and Wake takes it back.
   */
  const stop = (targets: readonly HostedSession[]) => {
    const run = (list: readonly HostedSession[], what: HostedAction) =>
      Promise.all(
        list.map((s) =>
          action.mutateAsync({ id: s.id, action: what }).then(
            () => [s],
            (error: Error) => {
              toastFailure(`${TERMINAL[what]}: ${hostedTitle(s)}`, error);
              return [];
            },
          ),
        ),
      ).then((done) => done.flat());
    void run(stoppable(targets, sessions), 'stop').then((slept) => {
      const one = slept[0];
      if (!one) return;
      toast.success(
        slept.length === 1
          ? LIFECYCLE.sleptToast(shortName(hostedTitle(one)))
          : LIFECYCLE.sleptToastMany(slept.length),
        {
          duration: UNDO_TOAST_MS,
          action: { label: TERMINAL.wake, onClick: () => void run(slept, 'wake') },
        },
      );
    });
  };

  return { archive, stop };
}
