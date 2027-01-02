// A paused team says so first on its page (docs/teams.md, "A pause"): by whom, what that means, Go
// on, and what works now interrupted as a choice of its own. A pause for a used budget is not lifted
// here: it ends by itself, or with the limit it names. And before all its sessions are stopped, the
// question that says how many.
import type { TeamPause } from '@shared/types';
import { Pause, Play } from 'lucide-react';
import { type ReactNode, type Ref, useId, useState } from 'react';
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
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { TEAM, TEAM_PAGE } from '@/lib/glossary-team';
import { pauseWords } from '@/lib/team-page';

export function PausedNotice({
  paused,
  spent,
  working,
  goOnRef,
  onGoOn,
  onInterrupt,
  onLimits,
}: {
  paused: TeamPause;
  /** What its sessions spent by themselves today; null where cost is not shown or not known. */
  spent: number | null;
  /** How many of them work now. */
  working: number;
  goOnRef: Ref<HTMLButtonElement>;
  onGoOn: () => void;
  onInterrupt: () => void;
  /** To its limits, further down the page. */
  onLimits: () => void;
}): ReactNode {
  const id = useId();
  const { title, body, goesOn } = pauseWords(paused, spent);
  return (
    <section aria-labelledby={id} className={GROUP}>
      <div
        data-team-paused-notice={paused.by}
        className="flex min-h-(--group-two-h) flex-wrap items-center gap-x-6 gap-y-3 px-2 py-2"
      >
        <div className="grid min-w-0 flex-[1_1_18rem] gap-0.5">
          <h2 id={id} className="flex items-start gap-1.5 font-semibold text-sm">
            <Pause aria-hidden="true" className="mt-0.75 size-3.5 shrink-0" />
            <span className="min-w-0 break-words">{title}</span>
          </h2>
          <p id={`${id}-body`} className="max-w-prose text-muted-foreground text-xs phone:text-sm">
            {body}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {goesOn ? (
            <>
              {working > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  title={TEAM_PAGE.interruptAbout}
                  className="pointer-coarse:h-11"
                  onClick={onInterrupt}
                >
                  {TEAM_PAGE.interrupt}
                </Button>
              )}
              <Button
                ref={goOnRef}
                variant="outline"
                size="sm"
                title={TEAM.goOnNote}
                aria-describedby={`${id} ${id}-body`}
                className="pointer-coarse:h-11"
                onClick={onGoOn}
              >
                <Play aria-hidden="true" />
                {TEAM.goOn}
              </Button>
            </>
          ) : (
            <Button variant="outline" size="sm" className="pointer-coarse:h-11" onClick={onLimits}>
              {TEAM_PAGE.toLimits}
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}

/** Stop all…: how many it puts to sleep, and that nothing is lost. */
export function StopDialog({
  team,
  count,
  onStop,
  onClose,
  onCloseAutoFocus,
}: {
  team: string;
  /** How many run now; null: closed. */
  count: number | null;
  onStop: () => void;
  onClose: () => void;
  onCloseAutoFocus: (event: Event) => void;
}): ReactNode {
  // What it asked stands while it closes.
  const [shown, setShown] = useState(count ?? 0);
  if (count !== null && count !== shown) setShown(count);
  return (
    <AlertDialog
      open={count !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <AlertDialogContent data-team-stop="" onCloseAutoFocus={onCloseAutoFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle className="break-words">
            {TEAM_PAGE.stopTitle(shown, team)}
          </AlertDialogTitle>
          <AlertDialogDescription>{TEAM_PAGE.stopBody}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="pointer-coarse:h-11">{TEAM_PAGE.cancel}</AlertDialogCancel>
          <AlertDialogAction className="pointer-coarse:h-11" onClick={onStop}>
            {TEAM_PAGE.stop(shown)}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
