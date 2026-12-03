import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { CornerDownLeft, Keyboard, Search } from 'lucide-react';
import { type KeyboardEvent, useId, useState } from 'react';
import { boardQuery } from '@/api/queries';
import { StatusDot } from '@/components/status-dot';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useNow } from '@/hooks/use-now';
import { type BoardEntry, filterSessions, toEntries } from '@/lib/board';
import { ago } from '@/lib/format';
import { titleText } from '@/lib/names';
import { findShortcuts } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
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
  const [active, setActive] = useState(0);
  const { data } = useQuery(boardQuery);
  const navigate = useNavigate();
  const now = useNow();
  const id = useId();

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
  // Shortcuts whose description matches, after the sessions: "zoom", "frame", "hide".
  const keys = query.trim().length >= 2 ? findShortcuts(query).slice(0, 8) : [];
  const total = entries.length + keys.length;
  const at = Math.min(active, Math.max(0, total - 1));
  const mac = onMac();

  const showShortcuts = () => {
    onOpenChange(false);
    setShortcutsOpen(true);
  };

  const go = (entry: BoardEntry | undefined) => {
    if (!entry) return;
    onOpenChange(false);
    if (entry.kind === 'ticket')
      void navigate({ to: '/t/$ticket', params: { ticket: entry.ticket } });
    else void navigate({ to: '/s/$id', params: { id: entry.session.id } });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const by = event.key === 'ArrowDown' ? 1 : -1;
      setActive((at + by + total) % Math.max(1, total));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (at < entries.length) go(entries[at]);
      else if (keys.length > 0) showShortcuts();
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (next) {
          setQuery('');
          setActive(0);
        }
      }}
    >
      <DialogContent className="top-[18%] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-xl [&>button:last-child]:hidden">
        <DialogTitle className="sr-only">Go to a session or ticket</DialogTitle>
        <DialogDescription className="sr-only">
          Type to narrow the list; arrows move, Enter opens.
        </DialogDescription>
        <div className="flex items-center gap-2 border-glass-ink/10 border-b px-4">
          <Search aria-hidden="true" className="size-4 shrink-0 opacity-60" />
          <input
            role="combobox"
            aria-expanded="true"
            aria-controls={`${id}-list`}
            aria-activedescendant={total > 0 ? `${id}-${at}` : undefined}
            aria-label="Session or ticket"
            placeholder="Go to a session or ticket"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
            className="h-12 w-full bg-transparent text-[15px] outline-none placeholder:text-glass-ink-soft"
          />
        </div>
        <div
          id={`${id}-list`}
          role="listbox"
          aria-label="Sessions and tickets"
          className="max-h-[min(26rem,60dvh)] overflow-y-auto overscroll-contain p-1.5"
        >
          {!data && <p className="px-3 py-6 text-center text-glass-ink-soft">Loading the board</p>}
          {data && total === 0 && (
            <p className="px-3 py-6 text-center text-glass-ink-soft">Nothing matches.</p>
          )}
          {entries.map((entry, i) => (
            // biome-ignore lint/a11y/useKeyWithClickEvents: the field drives the keyboard (aria-activedescendant)
            <div
              key={entry.key}
              id={`${id}-${i}`}
              role="option"
              tabIndex={-1}
              aria-selected={i === at}
              onPointerMove={() => setActive(i)}
              onClick={() => go(entry)}
              className={cn(
                'flex cursor-default select-none items-center gap-3 rounded-xl px-3 py-2.5 text-sm',
                i === at && 'bg-accent',
              )}
            >
              <StatusDot status={entry.status} />
              <span className="min-w-0 flex-1 truncate">
                {entry.kind === 'session' ? titleText(entry.session) : label(entry)}
              </span>
              <span className="shrink-0 text-glass-ink-soft text-xs">
                {entry.kind === 'ticket'
                  ? `${entry.sessions.length} sessions`
                  : (entry.project ?? '')}{' '}
                {ago(entry.lastActive, now)}
              </span>
              {i === at && (
                <CornerDownLeft aria-hidden="true" className="size-3.5 shrink-0 opacity-60" />
              )}
            </div>
          ))}
          {keys.length > 0 && (
            // biome-ignore lint/a11y/useSemanticElements: an option group inside the listbox
            <div role="group" aria-label="Keyboard shortcuts">
              <p
                aria-hidden="true"
                className="px-3 pt-3 pb-1 font-medium text-glass-ink-soft text-xs"
              >
                Keyboard shortcuts
              </p>
              {keys.map(({ group, shortcut }, k) => {
                const i = entries.length + k;
                return (
                  // biome-ignore lint/a11y/useKeyWithClickEvents: the field drives the keyboard (aria-activedescendant)
                  <div
                    key={`${group.scope}:${shortcut.id}`}
                    id={`${id}-${i}`}
                    role="option"
                    tabIndex={-1}
                    aria-selected={i === at}
                    onPointerMove={() => setActive(i)}
                    onClick={showShortcuts}
                    className={cn(
                      'flex cursor-default select-none items-center gap-3 rounded-xl px-3 py-2 text-sm',
                      i === at && 'bg-accent',
                    )}
                  >
                    <Keyboard aria-hidden="true" className="size-4 shrink-0 opacity-60" />
                    <span className="min-w-0 flex-1 truncate">
                      {shortcut.label}
                      <span className="text-glass-ink-soft"> · {group.title}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1">
                      <Keys keys={shortcut.keys} mac={mac} />
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        <p className="border-glass-ink/10 border-t px-4 py-2 text-glass-ink-soft text-xs max-sm:hidden">
          Type what a key does, such as “zoom” or “frame”, to find its shortcut.{' '}
          <span className="whitespace-nowrap">? lists them all.</span>
        </p>
      </DialogContent>
    </Dialog>
  );
}
