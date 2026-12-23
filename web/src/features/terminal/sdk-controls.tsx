// The permission mode and the model in effect, in the header of a session through the Agent SDK
// (docs/web.md, "A session's page by kind"): one button naming both, so that the title keeps its
// room, and a menu with the choices of each, the entries of the session's menu. Only while it
// runs; as the pane narrows (a 1440 px window with the sidebar open is narrow already) the model
// leaves the button first, its name and tooltip still saying it, then the button goes, and both
// stay in the "more" menu (on a phone, its sheet).
import type { HostedSession } from '@shared/types';
import { ChevronDown } from 'lucide-react';
import { Fragment, useEffect } from 'react';
import { MenuEntries } from '@/components/row-menu';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { isPairedDevice } from '@/features/remote/caller';
import { SDK_CONTROLS } from '@/lib/glossary-terminal';
import { controlsButton, sdkControls } from '@/lib/sdk-controls';
import { cn } from '@/lib/utils';
import { controlsHeard, useChosenControls, useSdkControl } from './use-sdk-control';

export function SdkControls({ session, daemon }: { session: HostedSession; daemon: boolean }) {
  const chosen = useChosenControls(session.id);
  const change = useSdkControl();
  // What it says now ends a choice made here, so a later change by itself is never hidden.
  useEffect(() => controlsHeard(session), [session]);
  if (session.state !== 'running') return null;
  const controls = sdkControls(session, { daemon, away: isPairedDevice(), chosen });
  if (controls.length === 0) return null;
  const { values, name } = controlsButton(controls);
  // The same reason for both: the session's, not a choice's.
  const disabled = controls.find((c) => c.entry.disabled)?.entry.disabled ?? null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          data-sdk-controls=""
          aria-label={name}
          title={disabled ?? name}
          disabled={Boolean(disabled)}
          className="@max-2xl/pane:hidden shrink-0 gap-1 px-1.5 font-normal text-muted-foreground text-xs max-sm:hidden pointer-coarse:h-11"
        >
          {values.length === 0 && <span>{SDK_CONTROLS.both}</span>}
          {values.map(({ what, value }, i) => (
            <span
              key={what}
              data-sdk-control={what}
              className={cn('max-w-28 truncate', i > 0 && '@max-6xl/pane:hidden')}
            >
              {i > 0 && <span aria-hidden="true">· </span>}
              {value}
            </span>
          ))}
          <ChevronDown aria-hidden="true" className="size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56 max-w-[min(22rem,calc(100vw-1rem))]">
        {controls.map(({ what, entry }, i) => (
          <Fragment key={what}>
            {i > 0 && <DropdownMenuSeparator />}
            <MenuEntries
              heading={entry.label}
              entries={entry.sub ?? []}
              run={(_id, arg) => arg && change(session, what, arg)}
            />
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
