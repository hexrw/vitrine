// Done: archiving one session, or several chosen rows, after a short look at what each leaves
// open (docs/sessions.md, "Life cycle", D). The warnings never block: its pull request not merged,
// uncommitted changes in its folder, its open questions and action items, a prompt cache still
// alive, and that it is working now. Archiving puts what runs to sleep and takes it out of the
// list, the board and the counts; nothing is deleted. Shared by the Sessions list and a team's page.
import type { HostedSession, SessionLeftovers } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { CircleAlert } from 'lucide-react';
import { leftoversQuery } from '@/api/lifecycle';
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
import { LIFECYCLE, TERMINAL } from '@/lib/glossary-terminal';
import { hostedTitle } from '@/lib/hosted';
import { leftoverLines } from '@/lib/lifecycle';

export interface DoneDialogProps {
  /** The sessions to archive; null: closed. */
  sessions: readonly HostedSession[] | null;
  onOpenChange: (open: boolean) => void;
  /** Archive them: the page does it, with its toast and Undo. */
  onArchive: (sessions: readonly HostedSession[]) => void;
  /** Where the focus goes once it closes, for a page whose menu asked. */
  onCloseAutoFocus?: (event: Event) => void;
}

export function DoneDialog({
  sessions,
  onOpenChange,
  onArchive,
  onCloseAutoFocus,
}: DoneDialogProps) {
  const open = sessions !== null && sessions.length > 0;
  const ids = (sessions ?? []).map((s) => s.id);
  const left = useQuery({ ...leftoversQuery(ids), enabled: open });
  const many = (sessions?.length ?? 0) > 1;
  const first = sessions?.[0];
  const now = Date.now();
  // What each leaves open, by session; those that leave nothing are not listed.
  const leaving = (left.data?.sessions ?? [])
    .map((l: SessionLeftovers) => ({ left: l, lines: leftoverLines(l, now) }))
    .filter((x) => x.lines.length > 0);
  const titleOf = (l: SessionLeftovers) => {
    const s = sessions?.find((x) => x.id === l.id);
    return s ? hostedTitle(s) : l.title;
  };

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent data-done-dialog="" onCloseAutoFocus={onCloseAutoFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {many
              ? LIFECYCLE.doneTitleMany(sessions?.length ?? 0)
              : first
                ? LIFECYCLE.doneTitle(hostedTitle(first))
                : ''}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {many ? LIFECYCLE.doneBodyMany : LIFECYCLE.doneBody}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div aria-live="polite" className="grid gap-2 text-sm">
          {left.isPending ? (
            <p className="flex items-center gap-2 text-muted-foreground">
              <Spinner className="size-3.5" /> {LIFECYCLE.doneChecking}
            </p>
          ) : left.error ? (
            <p className="text-muted-foreground">{left.error.message}</p>
          ) : leaving.length === 0 ? (
            <p className="text-muted-foreground">{LIFECYCLE.doneNothingOpen}</p>
          ) : (
            <section
              aria-label={LIFECYCLE.doneLeftOpen}
              className="grid max-h-72 gap-3 overflow-y-auto rounded-xl bg-waiting-wash/45 px-3.5 py-3"
            >
              {leaving.map(({ left: l, lines }) => (
                <div key={l.id} className="grid gap-1">
                  {many && <p className="truncate font-medium">{titleOf(l)}</p>}
                  <ul className="grid gap-1">
                    {lines.map((line) => (
                      <li key={line} className="flex items-start gap-2 text-waiting-ink">
                        <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                        <span>{line}</span>
                      </li>
                    ))}
                  </ul>
                  {l.uncommitted.length > 0 && (
                    <pre className="max-h-24 overflow-auto rounded-lg bg-card/70 px-2 py-1 font-mono text-xs text-muted-foreground leading-4">
                      {l.uncommitted.join('\n')}
                    </pre>
                  )}
                </div>
              ))}
            </section>
          )}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>{TERMINAL.cancel}</AlertDialogCancel>
          <AlertDialogAction
            data-done-archive=""
            onClick={() => {
              if (sessions) onArchive(sessions);
            }}
          >
            {many ? LIFECYCLE.archiveMany(sessions?.length ?? 0) : LIFECYCLE.archive}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
