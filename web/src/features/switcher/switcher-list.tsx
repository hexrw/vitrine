// The session switcher's list (session-switcher.tsx), a chunk of its own: the column's Sessions list
// from the same data (the hosted sessions, the view this browser keeps for the list, the owner's
// groups), filtered, ordered and grouped by the same function (lib/session-switcher.ts listShown),
// every group open. A row is the column's pure parts: its icon, title and ticket, its state mark,
// the unread dot and how long ago it was active. Typing narrows it by the column's words, the arrow
// keys move, Enter opens; New session and All sessions are at its foot.
import type { HostedSession } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { Check, Plus, SquareTerminal } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { hostedSessionsQuery } from '@/api/hosted';
import { boardQuery, settingsQuery } from '@/api/queries';
import { IconMark } from '@/components/icon-mark';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@/components/ui/command';
import { StateMark } from '@/features/terminal/state-mark';
import { readSeen } from '@/features/terminal/use-seen';
import { useNow } from '@/hooks/use-now';
import { useStored } from '@/hooks/use-stored';
import { NEW_SESSION, SWITCHER } from '@/lib/glossary';
import { TERMINAL } from '@/lib/glossary-terminal';
import { hostedLook, rowTitle } from '@/lib/hosted';
import {
  LIST_VIEW_KEY,
  listShown,
  sessionOfPath,
  switcherSections,
  switcherView,
} from '@/lib/session-switcher';
import {
  activeAtOf,
  DEFAULT_VIEW,
  parseView,
  shortAgo,
  stateOf,
  ticketTitles,
} from '@/lib/terminal-list';

export default function SwitcherList({ onDone }: { onDone: () => void }): ReactNode {
  const navigate = useNavigate();
  const pathname = useLocation({ select: (l) => l.pathname });
  const list = useQuery(hostedSessionsQuery);
  const settings = useQuery(settingsQuery).data?.settings;
  const [stored] = useStored(LIST_VIEW_KEY, (raw) => raw);
  const view = parseView(stored, {
    group: settings?.sessionsGroup ?? DEFAULT_VIEW.group,
    order: settings?.sessionsOrder ?? DEFAULT_VIEW.order,
  });
  const cards = useQuery({ ...boardQuery, enabled: view.group === 'ticket' }).data?.sessions;
  // The unread marks as this browser keeps them now (features/terminal/use-seen.ts).
  const [isUnseen] = useState(readSeen);
  const now = useNow();
  const [typed, setTyped] = useState('');
  const { groups } = listShown({
    sessions: list.data?.sessions ?? [],
    view: switcherView(view, typed),
    sessionGroups: list.data?.groups,
    stateLabel: TERMINAL.state,
    titles: ticketTitles(cards ?? []),
    now,
  });
  const sections = switcherSections(groups);
  const shows = sessionOfPath(pathname);
  const isCurrent = (s: HostedSession) =>
    shows !== null &&
    (shows.kind === 'hosted' ? s.id === shows.id : s.claudeSessionId === shows.id);

  const open = (s: HostedSession) => {
    onDone();
    void navigate({ to: '/sessions/{-$id}', params: { id: s.id } });
  };
  const openAll = () => {
    onDone();
    void navigate({ to: '/sessions/{-$id}', params: { id: undefined } });
  };
  const openNew = () => {
    onDone();
    void navigate({ to: '/sessions/{-$id}', params: { id: undefined }, search: { new: true } });
  };

  return (
    <Command shouldFilter={false} loop label={SWITCHER.name} data-switcher-list="">
      <CommandInput value={typed} onValueChange={setTyped} placeholder={SWITCHER.find} />
      <CommandList className="max-h-[min(26rem,60dvh)]">
        <CommandEmpty>{list.isPending ? SWITCHER.loading : SWITCHER.none}</CommandEmpty>
        {sections.map((section) => (
          <CommandGroup key={section.key} heading={section.label || undefined}>
            {section.sessions.map((s) => {
              const look = hostedLook(s);
              const { ticket, name } = rowTitle(s);
              const current = isCurrent(s);
              const unseen = isUnseen(s);
              const activeAt = activeAtOf(s);
              return (
                <CommandItem
                  key={s.id}
                  value={s.id}
                  data-switcher-row={s.id}
                  data-current={current}
                  data-needs={look.needsYou}
                  aria-current={current ? 'page' : undefined}
                  onSelect={() => open(s)}
                  className="gap-2 data-[current=true]:font-medium"
                >
                  <IconMark icon={s.icon} label={name} seed={s.claudeSessionId ?? s.id} />
                  <span className="min-w-0 flex-1 truncate">
                    {ticket && (
                      <>
                        <span className="font-semibold tabular-nums">{ticket}</span>{' '}
                      </>
                    )}
                    <span className={unseen ? 'font-semibold' : undefined}>{name}</span>
                  </span>
                  {unseen && (
                    <span className="size-1.5 shrink-0 rounded-full bg-primary">
                      <span className="sr-only">, {SWITCHER.unseen}</span>
                    </span>
                  )}
                  <StateMark state={stateOf(s)} label={look.label} />
                  <span className="sr-only">, {look.label}</span>
                  {current && (
                    <>
                      <Check aria-hidden="true" className="size-3.5 text-primary" />
                      <span className="sr-only">, {SWITCHER.current}</span>
                    </>
                  )}
                  <time
                    dateTime={new Date(activeAt).toISOString()}
                    className="min-w-[1.375rem] shrink-0 text-right text-muted-foreground text-xs tabular-nums"
                  >
                    {shortAgo(activeAt, now)}
                  </time>
                </CommandItem>
              );
            })}
          </CommandGroup>
        ))}
      </CommandList>
      <CommandSeparator className="mx-0" />
      <CommandGroup>
        <CommandItem value="switcher:new" data-switcher-new="" onSelect={openNew}>
          <Plus aria-hidden="true" />
          {NEW_SESSION}
        </CommandItem>
        <CommandItem value="switcher:all" data-switcher-all="" onSelect={openAll}>
          <SquareTerminal aria-hidden="true" />
          {SWITCHER.all}
        </CommandItem>
      </CommandGroup>
    </Command>
  );
}
