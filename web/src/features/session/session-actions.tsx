import type { Session } from '@shared/types';
import { useNavigate } from '@tanstack/react-router';
import {
  Archive,
  ArchiveRestore,
  BellPlus,
  Check,
  Copy,
  Ellipsis,
  GitPullRequest,
  Link as LinkIcon,
  type LucideIcon,
  Pencil,
  Pin,
  Shapes,
  SquareTerminal,
  Trash2,
} from 'lucide-react';
import { Fragment, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { usePatchSession } from '@/api/mutations';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { toastFailure } from '@/features/errors/toast-failure';
import { openIconPicker } from '@/features/icons/picker-host';
import { openRemind } from '@/features/reminders/remind-store';
import { useMode } from '@/hooks/use-mode';
import { useTabVisible } from '@/hooks/use-tab-visible';
import { isHttpUrl } from '@/lib/files';
import { menuIn } from '@/lib/modes';
import { displayTitle, resumeCommand } from '@/lib/names';
import { keyHint, keyShortcut } from '@/lib/row-menu';
import { type PageAction, pageMenu } from '@/lib/session-menu';
import { onMac } from '../shortcuts/keys-view';
import { RemoveForGoodDialog } from './remove-for-good-dialog';

type CopyState = 'idle' | 'copied' | 'failed';

const PAGE_ICONS: Record<PageAction, LucideIcon> = {
  rename: Pencil,
  copyResume: SquareTerminal,
  copyLink: LinkIcon,
  openPr: GitPullRequest,
  changeIcon: Shapes,
  remind: BellPlus,
  archive: Archive,
  bringBack: ArchiveRestore,
  removeForGood: Trash2,
};

/** Copies text; says so in a toast, or that the clipboard refused. */
async function copy(text: string, what: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`Copied ${what}`);
    return true;
  } catch {
    toast.error(`The clipboard refused ${what}`, { description: text });
    return false;
  }
}

/** Pins the session to the top of the board, or unpins it (p). */
export function PinButton({ session }: { session: Session }) {
  const patch = usePatchSession(session.id);
  const pinned = session.pinned === true;
  const label = pinned ? 'Unpin' : 'Pin';
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant={pinned ? 'secondary' : 'outline'}
          size="sm"
          data-pin-session=""
          aria-pressed={pinned}
          aria-keyshortcuts="p"
          disabled={patch.isPending}
          onClick={() =>
            patch.mutate(
              { pinned: !pinned },
              {
                onError: (error) =>
                  toastFailure(
                    pinned ? 'Could not unpin the session' : 'Could not pin the session',
                    error,
                  ),
              },
            )
          }
        >
          <Pin aria-hidden="true" className={pinned ? 'fill-current' : undefined} />
          <span className="max-sm:sr-only">{label}</span>
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        {pinned ? 'Unpin from the top of the board (P)' : 'Pin to the top of the board (P)'}
      </TooltipContent>
    </Tooltip>
  );
}

/** Copies `cd <cwd> && claude --resume <id>`; shows it to copy by hand when the clipboard refuses. */
export function CopyResumeButton({ session }: { session: Session }) {
  const [state, setState] = useState<CopyState>('idle');
  const command = resumeCommand(session);

  useEffect(() => {
    if (state !== 'copied') return;
    const timer = setTimeout(() => setState('idle'), 2500);
    return () => clearTimeout(timer);
  }, [state]);

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          void copy(command, 'the resume command').then((ok) => setState(ok ? 'copied' : 'failed'));
        }}
      >
        {state === 'copied' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        <span className="max-sm:sr-only">
          {state === 'copied' ? (
            'Copied'
          ) : (
            <>
              Copy resume<span className="max-xl:sr-only"> command</span>
            </>
          )}
        </span>
      </Button>
      {state === 'failed' && (
        <Input
          readOnly
          aria-label="Resume command"
          value={command}
          onFocus={(event) => event.currentTarget.select()}
          className="h-8 w-56 min-w-0 font-mono"
        />
      )}
    </>
  );
}

/**
 * Archives a session, or brings it back (with the Vitrine terminal that runs it, which goes to
 * sleep); a toast offers the way back.
 */
export function useHideSession(session: Session) {
  const patch = usePatchSession(session.id);
  const set = (archived: boolean, undo: boolean) =>
    patch.mutate(
      { archived },
      {
        onSuccess: () => {
          if (!undo) return;
          toast.success(archived ? 'Archived' : 'Back on the board', {
            action: { label: 'Undo', onClick: () => set(!archived, false) },
          });
        },
        onError: (error) =>
          toastFailure(
            archived ? 'Could not archive the session' : 'Could not bring it back',
            error,
          ),
      },
    );
  return {
    pending: patch.isPending,
    toggle: () => set(!session.archived, true),
    /** Opened while archived: back on the board, with Undo. */
    bringBack: () => set(false, true),
  };
}

/**
 * Opening an archived session's page, by a link or a search, in a tab the owner can see, brings it
 * back (docs/sessions.md, "Life cycle"): once per visit, with Undo in the toast.
 */
export function BringBackOnOpen({ session }: { session: Session }) {
  const hide = useHideSession(session);
  const visible = useTabVisible();
  const asked = useRef(false);
  const archived = session.archived;
  useEffect(() => {
    if (!archived || !visible || asked.current) return;
    asked.current = true;
    hide.bringBack();
  }, [archived, visible, hide]);
  return null;
}

/**
 * A session's other actions, in a menu (lib/session-menu.ts, pageMenu): rename it, copy its link
 * or resume command, open its pull request, change its icon, set a reminder linked to it, archive
 * it or bring it back.
 */
export function SessionMenu({
  session,
  resume = false,
  onRename,
}: {
  session: Session;
  /** Offers the resume command too, where no button beside the menu does. */
  resume?: boolean;
  /** Offers Rename, where the page can rename the title in place (its R key). */
  onRename?: () => void;
}) {
  const modes = useMode();
  const hide = useHideSession(session);
  // Rename closes the menu itself, in the same render that draws the field (an entry's select
  // renders at once): the menu's focus trap is gone before the field takes the focus.
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const navigate = useNavigate();
  const run = (id: PageAction) => {
    switch (id) {
      case 'rename':
        setOpen(false);
        onRename?.();
        return;
      case 'copyResume':
        void copy(resumeCommand(session), 'the resume command');
        return;
      case 'copyLink':
        void copy(`${window.location.origin}/s/${session.id}`, 'the link');
        return;
      case 'changeIcon':
        openIconPicker({
          kind: 'session',
          id: session.id,
          label: displayTitle(session).name,
          seed: session.id,
          icon: session.icon ?? null,
        });
        return;
      case 'remind':
        openRemind({ sessionId: session.id, sessionTitle: displayTitle(session).name });
        return;
      case 'archive':
      case 'bringBack':
        hide.toggle();
        return;
      case 'removeForGood':
        setRemoving(true);
        return;
      case 'openPr':
        return;
    }
  };
  return (
    <>
      <RemoveForGoodDialog
        ids={removing ? [session.id] : null}
        onClose={() => setRemoving(false)}
        onRemoved={(done) => {
          if (done.sessions.includes(session.id)) void navigate({ to: '/' });
        }}
      />
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="icon-sm" aria-label="More for this session">
                <Ellipsis aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>More</TooltipContent>
        </Tooltip>
        <DropdownMenuContent
          align="end"
          className="min-w-56 p-1.5"
          onCloseAutoFocus={(event) => {
            // Rename's field keeps the focus it took as the menu closed.
            const active = document.activeElement;
            if (active && active !== document.body && !active.closest('[role="menu"]')) {
              event.preventDefault();
            }
          }}
        >
          {menuIn(
            pageMenu(session, { rename: onRename !== undefined, resume }),
            'page',
            modes.ctx,
          ).map((entry) => {
            const Icon = PAGE_ICONS[entry.id];
            if (entry.id === 'openPr' && isHttpUrl(session.prUrl)) {
              return (
                <DropdownMenuItem key={entry.id} asChild className="text-popover-foreground">
                  <a href={session.prUrl} target="_blank" rel="noopener noreferrer">
                    <Icon aria-hidden="true" />
                    {entry.label}
                  </a>
                </DropdownMenuItem>
              );
            }
            const hiding = entry.id === 'archive' || entry.id === 'bringBack';
            return (
              <Fragment key={entry.id}>
                {(hiding || entry.id === 'removeForGood') && <DropdownMenuSeparator />}
                <DropdownMenuItem
                  disabled={hiding && hide.pending}
                  aria-keyshortcuts={entry.shortcut ? keyShortcut(entry, onMac()) : undefined}
                  onSelect={() => run(entry.id)}
                >
                  <Icon aria-hidden="true" />
                  {entry.label}
                  {entry.shortcut && (
                    <DropdownMenuShortcut
                      aria-hidden="true"
                      className="pl-4 tracking-normal pointer-coarse:hidden"
                    >
                      {keyHint(entry, onMac())}
                    </DropdownMenuShortcut>
                  )}
                </DropdownMenuItem>
              </Fragment>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
