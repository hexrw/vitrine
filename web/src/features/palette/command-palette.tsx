import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { CornerDownLeft, Keyboard } from 'lucide-react';
import { useState } from 'react';
import { boardQuery } from '@/api/queries';
import { StatusDot } from '@/components/status-dot';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useNow } from '@/hooks/use-now';
import { type BoardEntry, filterSessions, toEntries } from '@/lib/board';
import { ago } from '@/lib/format';
import { titleText } from '@/lib/names';
import { findShortcuts } from '@/lib/shortcuts';
import { entryTitle } from '../board/entry-title';
import { setShortcutsOpen } from '../shortcuts/help-store';
import { Keys, onMac } from '../shortcuts/keys-view';

const LIMIT = 40;

const label = (entry: BoardEntry) => {
  const title = entryTitle(entry);
  return title.ticket ? `${title.ticket} ${title.name}` : title.name;
};

/**
 * Jump to any session or ticket by typing part of its name, ticket, project or
 * folder. What waits on you comes first, then the most recently active.
 */
export default function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [query, setQuery] = useState('');
  const { data } = useQuery(boardQuery);
  const navigate = useNavigate();
  const now = useNow();

  // The board's own search decides what matches and in what order; cmdk only moves the selection.
  const sessions = filterSessions(data?.sessions ?? [], {
    query,
    project: null,
    evidenceOnly: false,
    showHidden: true,
  });
  const tickets = toEntries(sessions, 'tickets').filter((e) => e.kind === 'ticket');
  const singles = toEntries(sessions, 'sessions');
  const entries = [...tickets, ...singles]
    .sort(
      (a, b) =>
        Number(b.status === 'waiting') - Number(a.status === 'waiting') ||
        b.lastActive - a.lastActive,
    )
    .slice(0, LIMIT);
  const waiting = entries.filter((e) => e.status === 'waiting');
  const rest = entries.filter((e) => e.status !== 'waiting');
  // Shortcuts whose description matches, after the sessions: "zoom", "frame", "hide".
  const keys = query.trim().length >= 2 ? findShortcuts(query).slice(0, 8) : [];
  const mac = onMac();

  const showShortcuts = () => {
    onOpenChange(false);
    setShortcutsOpen(true);
  };

  const go = (entry: BoardEntry) => {
    onOpenChange(false);
    if (entry.kind === 'ticket')
      void navigate({ to: '/t/$ticket', params: { ticket: entry.ticket } });
    else void navigate({ to: '/s/$id', params: { id: entry.session.id } });
  };

  const item = (entry: BoardEntry) => (
    <CommandItem
      key={entry.key}
      value={entry.key}
      onSelect={() => go(entry)}
      className="group gap-3 px-3 py-2.5"
    >
      <StatusDot status={entry.status} />
      <span className="min-w-0 flex-1 truncate">
        {entry.kind === 'session' ? titleText(entry.session) : label(entry)}
      </span>
      <span className="shrink-0 text-muted-foreground text-xs">
        {entry.kind === 'ticket' ? `${entry.sessions.length} sessions` : (entry.project ?? '')}{' '}
        {ago(entry.lastActive, now)}
      </span>
      <CornerDownLeft
        aria-hidden="true"
        className="size-3.5 opacity-0 group-data-[selected=true]:opacity-60"
      />
    </CommandItem>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (next) setQuery('');
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="top-[18%] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-xl"
      >
        <DialogHeader className="sr-only">
          <DialogTitle>Go to a session or ticket</DialogTitle>
          <DialogDescription>Type to narrow the list; arrows move, Enter opens.</DialogDescription>
        </DialogHeader>
        <Command
          loop
          shouldFilter={false}
          className="bg-transparent **:data-[slot=command-input-wrapper]:h-13 **:data-[slot=command-input-wrapper]:px-4"
        >
          <CommandInput
            aria-label="Session or ticket"
            placeholder="Go to a session or ticket"
            value={query}
            onValueChange={setQuery}
            className="text-[15px]"
          />
          <CommandList className="max-h-[min(26rem,60dvh)] overscroll-contain p-1.5">
            {!data ? (
              <p className="px-3 py-6 text-center text-muted-foreground">Loading the board</p>
            ) : (
              <CommandEmpty>Nothing matches.</CommandEmpty>
            )}
            {waiting.length > 0 && (
              <CommandGroup heading="Waiting on you">{waiting.map(item)}</CommandGroup>
            )}
            {rest.length > 0 && (
              <CommandGroup heading={waiting.length > 0 ? 'Recently active' : undefined}>
                {rest.map(item)}
              </CommandGroup>
            )}
            {keys.length > 0 && (
              <CommandGroup heading="Keyboard shortcuts">
                {keys.map(({ group, shortcut }) => (
                  <CommandItem
                    key={`${group.scope}:${shortcut.id}`}
                    value={`keys:${group.scope}:${shortcut.id}`}
                    onSelect={showShortcuts}
                    className="gap-3 px-3 py-2"
                  >
                    <Keyboard aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">
                      {shortcut.label}
                      <span className="text-muted-foreground"> · {group.title}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1">
                      <Keys keys={shortcut.keys} mac={mac} />
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
        <p className="border-t px-4 py-2 text-muted-foreground text-xs max-sm:hidden">
          Type what a key does, such as “zoom” or “frame”, to find its shortcut.{' '}
          <span className="whitespace-nowrap">? lists them all.</span>
        </p>
      </DialogContent>
    </Dialog>
  );
}
