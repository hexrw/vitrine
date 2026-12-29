// The session page's title, renamed in place (docs/web.md, "One title"). The Rename button beside
// it, the R key, the page's menu and the palette all open the Sessions list's own field
// (features/terminal/rename-field.tsx): Enter saves, Esc puts the title back, leaving the field
// saves what changed, and an empty name brings back the automatic title (the field shows it).
import type { Session } from '@shared/types';
import { Pencil } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useRenameSession } from '@/api/rename';
import { PageTitle } from '@/components/page-frame';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { toastFailure } from '@/features/errors/toast-failure';
import { TERMINAL } from '@/lib/glossary-terminal';
import { displayTitle, titleText } from '@/lib/names';
import { RenameField } from '../terminal/rename-field';

export function SessionHeading({
  session,
  renaming,
  onRenaming,
  labelId,
}: {
  session: Session;
  renaming: boolean;
  onRenaming: (on: boolean) => void;
  /** The id the page's section is labelled by: the title's own text. */
  labelId: string;
}) {
  const rename = useRenameSession(session.id);
  const title = displayTitle(session);
  // Saved or put back from the keyboard: the focus comes back to Rename once it shows again.
  const button = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  useEffect(() => {
    if (renaming || !refocus.current) return;
    refocus.current = false;
    button.current?.focus();
  }, [renaming]);

  if (renaming) {
    return (
      <>
        <span id={labelId} className="sr-only">
          {titleText(session)}
        </span>
        <RenameField
          className="max-w-xl"
          title={session.givenTitle?.trim() ?? ''}
          placeholder={titleText({ ...session, givenTitle: null })}
          onDone={(next, how) => {
            refocus.current = how !== 'blur';
            onRenaming(false);
            if (next === null) return;
            rename.mutate(next.trim() || null, {
              onError: (error) => toastFailure(`${TERMINAL.rename}: ${titleText(session)}`, error),
            });
          }}
        />
      </>
    );
  }
  return (
    <div className="flex items-start gap-1.5">
      <PageTitle className="min-w-0 text-lg">
        <span id={labelId}>
          {title.ticket && (
            <>
              <span className="mr-1 text-muted-foreground">{title.ticket}</span>{' '}
            </>
          )}
          {title.name}
        </span>
      </PageTitle>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            ref={button}
            variant="ghost"
            size="icon-sm"
            data-rename-session=""
            aria-label={TERMINAL.rename}
            aria-keyshortcuts="r"
            className="-my-0.5 shrink-0 text-muted-foreground pointer-coarse:size-11 pointer-coarse:-my-2"
            onClick={() => onRenaming(true)}
          >
            <Pencil aria-hidden="true" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{TERMINAL.rename} (R)</TooltipContent>
      </Tooltip>
    </div>
  );
}
