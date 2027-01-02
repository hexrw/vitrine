import type {
  CarryOnView,
  HostedSession,
  LiveWhere,
  Session,
  SessionResponse,
} from '@shared/types';
import { useNavigate } from '@tanstack/react-router';
import {
  Archive,
  ArchiveRestore,
  BellPlus,
  Ellipsis,
  FileCode,
  FolderOpen,
  GitPullRequest,
  History,
  Infinity as InfinityIcon,
  Link as LinkIcon,
  type LucideIcon,
  MoonStar,
  Pause,
  Pencil,
  Pin,
  Play,
  Repeat,
  Shapes,
  SquareTerminal,
  Undo2,
} from 'lucide-react';
import { Fragment, useState } from 'react';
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
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { VIEW_ICONS } from '@/features/chat/pane-switch';
import { toastFailure } from '@/features/errors/toast-failure';
import { openIconPicker } from '@/features/icons/picker-host';
import { openLong } from '@/features/long/long-store';
import { useBackToNormal } from '@/features/long/use-long-mode';
import { useLongPause } from '@/features/long/use-pause';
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
import { runOpen, useOpenWith } from './use-open-with';

const PAGE_ICONS: Record<PageAction, LucideIcon> = {
  rename: Pencil,
  copyResume: SquareTerminal,
  copyLink: LinkIcon,
  openPr: GitPullRequest,
  openEditor: FileCode,
  openTerminal: SquareTerminal,
  openFiles: FolderOpen,
  changeIcon: Shapes,
  remind: BellPlus,
  makeRoutine: Repeat,
  carryOn: MoonStar,
  makeLong: InfinityIcon,
  backToNormal: Undo2,
  pauseLong: Pause,
  goOnLong: Play,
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
          variant={pinned ? 'secondary' : 'ghost'}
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

/**
 * Copies `cd <cwd> && claude --resume <id>`, from the page's menu and the palette; the toast shows
 * it to copy by hand when the clipboard refuses.
 */
export const copyResumeCommand = (session: Session): void =>
  void copy(resumeCommand(session), 'the resume command');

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
 * or resume command, open its pull request, in the desktop app its folder, change its icon, set a reminder linked to it, continue
 * it in Vitrine, archive it or bring it back.
 */
export function SessionMenu({
  session,
  hosted = null,
  onRename,
  carryOn = null,
  liveWhere = null,
  long,
}: {
  session: Session;
  /** The hosted session that runs it: on a phone the menu offers its Chat and Terminal views. */
  hosted?: HostedSession | null;
  /** Offers Rename, where the page can rename the title in place (its R key). */
  onRename?: () => void;
  /** Its carry-on held after the Mac slept: Carry on, as its Scheduled block's button. */
  carryOn?: CarryOnView | null;
  /** Where its Claude session runs outside Vitrine, when the page knows (SessionResponse.liveWhere). */
  liveWhere?: LiveWhere | null;
  /** Its lasting memory, when the page knows (SessionResponse.long). */
  long?: SessionResponse['long'];
}) {
  const modes = useMode();
  const navigate = useNavigate();
  const hide = useHideSession(session);
  // On a phone the header's one menu: a sheet with the views, Pin and the same entries.
  const phone = usePhoneLayout();
  const panes = useOpenPane(hosted);
  const patch = usePatchSession(session.id);
  const carry = useCarryOnAction();
  const { can, cost } = useSessionCan(session, liveWhere);
  const goOn = useContinueHere();
  const backToNormal = useBackToNormal();
  const pauseLong = useLongPause();
  const programs = useOpenWith();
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
        copyResumeCommand(session);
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
      case 'openEditor':
      case 'openTerminal':
      case 'openFiles':
        runOpen(session.id, id);
        return;
      case 'makeRoutine':
        void navigate({ to: '/routines', search: { new: true, from: session.id } });
        return;
      case 'carryOn':
        if (carryOn) carry.run(carryOn.id);
        return;
      case 'makeLong':
        openLong({ ref: session.id, title: displayTitle(session).name });
        return;
      case 'backToNormal':
        backToNormal(session.id, displayTitle(session).name);
        return;
      case 'pauseLong':
      case 'goOnLong':
        pauseLong(session.id, displayTitle(session).name, id === 'pauseLong');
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
      resume: true,
      carryOn: carryOn?.state === 'held',
      ...(long === undefined ? {} : { long: long?.mode === 'long', longState: long?.state }),
      can,
      cost,
      away: isPairedDevice(),
      openWith: session.cwd ? programs : null,
    }),
    'page',
    modes.ctx,
  );
  if (phone) {
    const pinned = session.pinned === true;
    return (
      <>
        <Button
          variant="ghost"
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
              icons={VIEW_ICONS}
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
            <Button variant="ghost" size="icon-sm" aria-label="More for this session">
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
                    <span className="text-muted-foreground text-xs">{below}</span>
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
