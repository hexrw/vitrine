import type { Session } from '@shared/types';
import {
  Check,
  Copy,
  Ellipsis,
  Eye,
  EyeOff,
  GitPullRequest,
  Link as LinkIcon,
  Pin,
  SquareTerminal,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { usePatchSession } from '@/api/mutations';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { isHttpUrl } from '@/lib/files';
import { resumeCommand } from '@/lib/names';

type CopyState = 'idle' | 'copied' | 'failed';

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
                  toast.error(
                    pinned ? 'Could not unpin the session' : 'Could not pin the session',
                    {
                      description: error.message,
                    },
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

/** Hides a session from the board, or brings it back; a toast offers the way back. */
export function useHideSession(session: Session) {
  const patch = usePatchSession(session.id);
  const set = (archived: boolean, undo: boolean) =>
    patch.mutate(
      { archived },
      {
        onSuccess: () => {
          if (!undo) return;
          toast.success(archived ? 'Hidden from the board' : 'Back on the board', {
            action: { label: 'Undo', onClick: () => set(!archived, false) },
          });
        },
        onError: (error) =>
          toast.error(archived ? 'Could not hide the session' : 'Could not show the session', {
            description: error.message,
          }),
      },
    );
  return { pending: patch.isPending, toggle: () => set(!session.archived, true) };
}

/**
 * A session's other actions, in a menu: copy its link or resume command, open
 * its pull request, hide it from the board or bring it back.
 */
export function SessionMenu({
  session,
  resume = false,
}: {
  session: Session;
  /** Offers the resume command too, where no button beside the menu does. */
  resume?: boolean;
}) {
  const hide = useHideSession(session);
  const hidden = session.archived;
  return (
    <DropdownMenu>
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
      <DropdownMenuContent align="end" className="min-w-56 p-1.5">
        {resume && (
          <DropdownMenuItem
            onSelect={() => void copy(resumeCommand(session), 'the resume command')}
          >
            <SquareTerminal aria-hidden="true" />
            Copy resume command
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          onSelect={() => void copy(`${window.location.origin}/s/${session.id}`, 'the link')}
        >
          <LinkIcon aria-hidden="true" />
          Copy link
        </DropdownMenuItem>
        {isHttpUrl(session.prUrl) && (
          <DropdownMenuItem asChild className="text-popover-foreground">
            <a href={session.prUrl} target="_blank" rel="noopener noreferrer">
              <GitPullRequest aria-hidden="true" />
              Open the pull request
            </a>
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={hide.pending} onSelect={hide.toggle}>
          {hidden ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
          {hidden ? 'Show on the board again' : 'Hide from the board'}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
