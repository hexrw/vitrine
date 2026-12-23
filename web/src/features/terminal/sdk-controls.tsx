// The permission mode and the model in effect, in the header of a session through the Agent SDK
// (docs/web.md, "A session's page by kind"): each a button naming its value that opens its choices,
// the entries of the session's menu. Only while it runs; as the pane narrows the model goes first,
// then the mode, and both stay in the "more" menu (on a phone, its sheet).
import type { HostedSession } from '@shared/types';
import { ChevronDown } from 'lucide-react';
import { useEffect } from 'react';
import { MenuEntries } from '@/components/row-menu';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { isPairedDevice } from '@/features/remote/caller';
import { SDK_CONTROLS } from '@/lib/glossary-terminal';
import { type SdkControl, sdkControls } from '@/lib/sdk-controls';
import { cn } from '@/lib/utils';
import { controlsHeard, useChosenControls, useSdkControl } from './use-sdk-control';

const FOLDS: Record<SdkControl, string> = {
  mode: '@max-2xl/pane:hidden',
  model: '@max-3xl/pane:hidden',
};

export function SdkControls({ session, daemon }: { session: HostedSession; daemon: boolean }) {
  const chosen = useChosenControls(session.id);
  const change = useSdkControl();
  // What it says now ends a choice made here, so a later change by itself is never hidden.
  useEffect(() => controlsHeard(session), [session]);
  if (session.state !== 'running') return null;
  return sdkControls(session, { daemon, away: isPairedDevice(), chosen }).map(
    ({ what, value, entry }) => (
      <DropdownMenu key={what}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            data-sdk-control={what}
            aria-label={value ? SDK_CONTROLS.inEffect(entry.label, value) : entry.label}
            title={entry.disabled ?? entry.label}
            disabled={Boolean(entry.disabled)}
            className={cn(
              'shrink-0 gap-1 px-2 font-normal text-muted-foreground max-sm:hidden pointer-coarse:h-11',
              FOLDS[what],
            )}
          >
            <span className="max-w-40 truncate">{value ?? entry.label}</span>
            <ChevronDown aria-hidden="true" className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-56 max-w-[min(22rem,calc(100vw-1rem))]">
          <MenuEntries
            heading={entry.label}
            entries={entry.sub ?? []}
            run={(_id, arg) => arg && change(session, what, arg)}
          />
        </DropdownMenuContent>
      </DropdownMenu>
    ),
  );
}
