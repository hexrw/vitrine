// The session switcher's list (session-switcher.tsx), a chunk of its own: the column's Sessions list
// from the same data (the hosted sessions, the view this browser keeps for the list, the owner's
// groups), filtered, ordered and grouped by the same function (lib/session-switcher.ts listShown),
// every group open. A row is the column's card, drawn by the same pieces (picks.tsx,
// features/terminal/session-card.tsx, use-row-facts.ts): the session's mark and colour, ticket and
// title, bold while unread, the state's mark beside how long ago it was active, and a second line
// only where it has something to say. Typing narrows it by the column's words, the arrow keys move,
// Enter opens; New session and All sessions are at its foot, and in a narrow window, where the rail
// is a drawer, the switch between the simple view and Advanced mode.
import type { HostedSession } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { Plus, SquareTerminal, ToggleLeft, ToggleRight } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { hostedSessionsQuery } from '@/api/hosted';
import { doingFrom, useNowData } from '@/api/now';
import { boardQuery, settingsQuery } from '@/api/queries';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@/components/ui/command';
import { useSidebar } from '@/components/ui/sidebar';
import { CardFace, cardTint } from '@/features/terminal/session-card';
import { StateMark } from '@/features/terminal/state-mark';
import { useRowFacts } from '@/features/terminal/use-row-facts';
import { useReadMarks } from '@/features/terminal/use-seen';
import { useMode } from '@/hooks/use-mode';
import { useNow } from '@/hooks/use-now';
import { useStored } from '@/hooks/use-stored';
import { modePlaces } from '@/lib/column';
import { NEW_SESSION, SWITCHER } from '@/lib/glossary';
import { MODE } from '@/lib/glossary-mode';
import { TERMINAL } from '@/lib/glossary-terminal';
import { blockerNow, hostedLook, rowTitle } from '@/lib/hosted';
import { rowFailed } from '@/lib/session-row';
import {
  LIST_VIEW_KEY,
  listShown,
  sessionOfPath,
  switcherSections,
  switcherView,
} from '@/lib/session-switcher';
import { sessionMark } from '@/lib/session-tint';
import { springs } from '@/lib/spring-open';
import { teamFilter, teamOfKey } from '@/lib/team';
import {
  activeAtOf,
  DEFAULT_VIEW,
  NEEDS_KEY,
  parseView,
  shortAgo,
  stateOf,
  ticketTitles,
} from '@/lib/terminal-list';
import { PICK_CARDS, PICK_ROW, PickIcon, PickTitle, pickCard } from './picks';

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
  // Which sessions have news since the owner last looked, on any device.
  const { isUnseen } = useReadMarks();
  const now = useNow();
  const [typed, setTyped] = useState('');
  const { groups } = listShown({
    sessions: list.data?.sessions ?? [],
    view: switcherView(
      { ...view, filters: { ...view.filters, team: teamFilter(view.filters.team, list.data) } },
      typed,
    ),
    sessionGroups: list.data?.groups,
    stateLabel: TERMINAL.state,
    titles: ticketTitles(cards ?? []),
    teams: list.data?.teams,
    now,
  });
  const sections = switcherSections(groups);
  const { isMobile } = useSidebar();
  const modes = useMode();
  const advanced = modes.mode === 'advanced';
  const ModeIcon = advanced ? ToggleRight : ToggleLeft;
  const { switcher: modeHere } = modePlaces({ phone: modes.phone, narrow: isMobile, fits: true });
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
    <Command
      shouldFilter={false}
      loop
      label={SWITCHER.name}
      data-switcher-list=""
      className="bg-transparent **:data-[slot=command-input-wrapper]:h-11"
    >
      <CommandInput value={typed} onValueChange={setTyped} placeholder={SWITCHER.find} />
      <CommandList className="max-h-[min(28rem,60dvh)] overscroll-contain p-1">
        <CommandEmpty>{list.isPending ? SWITCHER.loading : SWITCHER.none}</CommandEmpty>
        {sections.map((section) => (
          <CommandGroup
            key={section.key}
            heading={section.label || undefined}
            className={PICK_CARDS}
          >
            {section.sessions.map((s) => (
              <SwitcherRow
                key={s.id}
                session={s}
                current={isCurrent(s)}
                unseen={isUnseen(s)}
                byProject={
                  view.group === 'project' &&
                  section.key !== NEEDS_KEY &&
                  teamOfKey(section.key) === null
                }
                now={now}
                onOpen={() => open(s)}
              />
            ))}
          </CommandGroup>
        ))}
      </CommandList>
      <CommandSeparator className="mx-0" />
      <CommandGroup className="px-2">
        <CommandItem
          value="switcher:new"
          data-switcher-new=""
          onSelect={openNew}
          className={PICK_ROW}
        >
          <PickIcon>
            <Plus aria-hidden="true" />
          </PickIcon>
          {NEW_SESSION}
        </CommandItem>
        <CommandItem
          value="switcher:all"
          data-switcher-all=""
          onSelect={openAll}
          className={PICK_ROW}
        >
          <PickIcon>
            <SquareTerminal aria-hidden="true" />
          </PickIcon>
          {SWITCHER.all}
        </CommandItem>
        {modeHere && (
          <CommandItem
            value="switcher:mode"
            data-switcher-mode=""
            title={advanced ? MODE.footOn : MODE.footOff}
            onSelect={() => {
              onDone();
              modes.turn(!advanced);
            }}
            className={PICK_ROW}
          >
            <PickIcon>
              <ModeIcon aria-hidden="true" />
            </PickIcon>
            {advanced ? MODE.turnOff : MODE.turnOn}
          </CommandItem>
        )}
      </CommandGroup>
    </Command>
  );
}

/** A session, as its card in the column; the one on screen is the open card. */
function SwitcherRow({
  session: s,
  current,
  unseen,
  byProject,
  now,
  onOpen,
}: {
  session: HostedSession;
  current: boolean;
  unseen: boolean;
  byProject: boolean;
  now: number;
  onOpen: () => void;
}) {
  const nowData = useNowData();
  const doing = s.state === 'running' ? doingFrom(nowData, s.claudeSessionId) : null;
  const { line, second } = useRowFacts(s, { slot: null, doing, byProject, byCache: false, now });
  const look = hostedLook(s);
  const { ticket, name } = rowTitle(s);
  const activeAt = activeAtOf(s);
  const mark = sessionMark(s, name);
  return (
    <CommandItem
      value={s.id}
      data-switcher-row={s.id}
      {...springs('session', s.id)}
      data-pick=""
      data-current={current}
      data-active={current}
      data-needs={look.needsYou}
      data-long={Boolean(s.long)}
      aria-current={current ? 'page' : undefined}
      onSelect={onOpen}
      style={cardTint(mark)}
      className={pickCard(!!second)}
    >
      <CardFace
        mark={mark}
        state={
          <StateMark
            state={stateOf(s)}
            failed={rowFailed(s, now)}
            blocked={blockerNow(s) !== null}
            label={look.label}
          />
        }
        unread={unseen}
        second={second?.text}
        tone={second?.tone}
        quiet={line.text}
        age={<time dateTime={new Date(activeAt).toISOString()}>{shortAgo(activeAt, now)}</time>}
      >
        <PickTitle ticket={ticket} long={s.long}>
          {name}
          {unseen && <span className="sr-only">, {SWITCHER.unseen}</span>}
          {current && <span className="sr-only">, {SWITCHER.current}</span>}
        </PickTitle>
      </CardFace>
    </CommandItem>
  );
}
