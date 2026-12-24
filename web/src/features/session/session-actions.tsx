import type { CarryOnView, HostedSession, LiveWhere, Session } from '@shared/types';
import {
  Archive,
  ArchiveRestore,
  BellPlus,
  Check,
  Copy,
  Ellipsis,
  GitPullRequest,
  History,
  Link as LinkIcon,
  type LucideIcon,
  MoonStar,
  Pencil,
  Pin,
  Shapes,
  SquareTerminal,
} from 'lucide-react';
import { Fragment, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { usePatchSession } from '@/api/mutations';
import { MenuEntries } from '@/components/row-menu';
import { SheetEntries, SheetMenu } from '@/components/sheet-menu';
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
import { isPairedDevice } from '@/features/remote/caller';
import { useMode } from '@/hooks/use-mode';
import { usePhoneLayout } from '@/hooks/use-phone';
import { isHttpUrl } from '@/lib/files';
import { PHONE } from '@/lib/glossary';
import { menuIn } from '@/lib/modes';
import { displayTitle, resumeCommand } from '@/lib/names';
import { keyHint, keyShortcut } from '@/lib/row-menu';
import { noTerminal } from '@/lib/session-kind';
import { type PageAction, pageMenu } from '@/lib/session-menu';
import { type SessionView, viewEntries } from '@/lib/session-views';
import { onMac } from '../shortcuts/keys-view';
import { useOpenPane } from './session-views';
import { useCarryOnAction } from './use-carry-on';
import { useContinueHere, useSessionCan } from './use-continue-here';

type CopyState = 'idle' | 'copied' | 'failed';

const PAGE_ICONS: Record<PageAction, LucideIcon> = {
  rename: Pencil,
  copyResume: SquareTerminal,
  copyLink: LinkIcon,
  openPr: GitPullRequest,
  changeIcon: Shapes,
  remind: BellPlus,
  carryOn: MoonStar,
  continueHere: History,
  archive: Archive,
  bringBack: ArchiveRestore,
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
    /** The archived line's Bring back on the session's page: back on the board, with Undo. */
    bringBack: () => set(false, true),
  };
}

/**
 * A session's other actions, in a menu (lib/session-menu.ts, pageMenu): rename it, copy its link
 * or resume command, open its pull request, change its icon, set a reminder linked to it, continue
 * it in Vitrine, archive it or bring it back.
 */
export function SessionMenu({
  session,
  hosted = null,
  resume = false,
  onRename,
  carryOn = null,
  liveWhere = null,
}: {
  session: Session;
  /** The hosted session that runs it: on a phone the menu offers its Chat and Terminal views. */
  hosted?: HostedSession | null;
  /** Offers the resume command too, where no button beside the menu does. */
  resume?: boolean;
  /** Offers Rename, where the page can rename the title in place (its R key). */
  onRename?: () => void;
  /** Its carry-on held after the Mac slept: Carry on, as its Scheduled block's button. */
  carryOn?: CarryOnView | null;
  /** Where its Claude session runs outside Vitrine, when the page knows (SessionResponse.liveWhere). */
  liveWhere?: LiveWhere | null;
}) {
  const modes = useMode();
  const hide = useHideSession(session);
  // On a phone the header's one menu: a sheet with the views, Pin and the same entries.
  const phone = usePhoneLayout();
  const panes = useOpenPane(hosted);
  const patch = usePatchSession(session.id);
  const carry = useCarryOnAction();
  const { can, cost } = useSessionCan(session, liveWhere);
  const goOn = useContinueHere();
  // Rename closes the menu itself, in the same render that draws the field (an entry's select
  // renders at once): the menu's focus trap is gone before the field takes the focus.
  const [open, setOpen] = useState(false);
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
      case 'carryOn':
        if (carryOn) carry.run(carryOn.id);
        return;
      case 'continueHere':
        goOn.run(session);
        return;
      case 'archive':
      case 'bringBack':
        hide.toggle();
        return;
      case 'openPr':
        // At a desk the entry is a link; in a phone's sheet it opens the same address.
        if (phone && isHttpUrl(session.prUrl)) {
          window.open(session.prUrl, '_blank', 'noopener,noreferrer');
        }
        return;
    }
  };
  const entries = menuIn(
    pageMenu(session, {
      rename: onRename !== undefined,
      resume,
      carryOn: carryOn?.state === 'held',
      can,
      cost,
      away: isPairedDevice(),
    }),
    'page',
    modes.ctx,
  );
  if (phone) {
    const pinned = session.pinned === true;
    return (
      <>
        <Button
          variant="outline"
          size="icon-sm"
          data-session-menu=""
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={`${displayTitle(session).name}: ${PHONE.sessionMenu}`}
          className="pointer-coarse:size-11"
          onClick={() => setOpen(true)}
        >
          <Ellipsis aria-hidden="true" />
        </Button>
        <SheetMenu open={open} onOpenChange={setOpen} label={displayTitle(session).name}>
          {hosted && (
            <SheetEntries<SessionView>
              heading={PHONE.views}
              entries={viewEntries('overview', true, noTerminal(hosted))}
              run={(view) => {
                if (view !== 'overview') panes.open(view);
              }}
            />
          )}
          <SheetEntries<'pin'>
            entries={[{ id: 'pin', label: pinned ? 'Unpin' : 'Pin', group: 'state' }]}
            icons={{ pin: Pin }}
            run={() =>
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
          />
          <MenuEntries<PageAction> entries={entries} run={run} icons={PAGE_ICONS} />
        </SheetMenu>
      </>
    );
  }
  return (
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
        {entries.map((entry) => {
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
          // Dimmed, still reached by a screen reader, saying why (as components/row-menu.tsx).
          const off = Boolean(entry.disabled);
          const below = entry.disabled ?? (entry.id === 'continueHere' ? entry.note : null);
          return (
            <Fragment key={entry.id}>
              {hiding && <DropdownMenuSeparator />}
              <DropdownMenuItem
                disabled={hiding && hide.pending}
                aria-disabled={off || undefined}
                {...(off ? { 'data-disabled': '' } : {})}
                className={below ? 'items-start' : undefined}
                aria-keyshortcuts={entry.shortcut ? keyShortcut(entry, onMac()) : undefined}
                onSelect={(event) => {
                  if (off) event.preventDefault();
                  else run(entry.id);
                }}
              >
                <Icon aria-hidden="true" />
                {below ? (
                  <span className="grid min-w-0 max-w-64 flex-1">
                    <span className="truncate">{entry.label}</span>
                    <span className="text-muted-foreground text-xs leading-4">{below}</span>
                  </span>
                ) : (
                  entry.label
                )}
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
  );
}
