// A project's tickets by status (docs/tickets-board.md, "The page"): `/p/<id>/tickets`. One source at
// a time, in its own statuses or in those worked out from sessions and pull requests, as columns or as
// a list. Nothing is moved here and nothing starts by itself: a ticket leads to its page, to its
// session, or to New session filled in.
import type {
  BoardTicket,
  GitHubProjectRef,
  TicketBoardResponse,
  TicketBoardSource,
} from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import {
  CircleAlert,
  Copy,
  ExternalLink,
  PanelTop,
  Plus,
  RotateCw,
  Search,
  SquareTerminal,
  Ticket,
} from 'lucide-react';
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { ApiError } from '@/api/client';
import { ticketBoardQuery } from '@/api/ticket-board';
import { BACK_LOOK, BackFace } from '@/components/bar-back';
import { CopyButton } from '@/components/copy-button';
import { EmptyLine, EmptyState } from '@/components/empty-state';
import { PageFrame } from '@/components/page-frame';
import { MenuEntries, RowMenu, useRowMenu } from '@/components/row-menu';
import { SkipTarget } from '@/components/skip-links';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { PageError } from '@/features/errors/error-page';
import { GoneWays } from '@/features/errors/gone-ways';
import { TICKET_SOURCES_ANCHOR } from '@/features/projects/ticket-sources';
import { isPairedDevice } from '@/features/remote/caller';
import { useShortcuts } from '@/features/shortcuts/registry';
import { copyText } from '@/features/terminal/clipboard';
import { NewSessionFor } from '@/features/terminal/new-session-for';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import { useRootScale } from '@/hooks/use-root-scale';
import { useWidth } from '@/hooks/use-scroll-margin';
import { CARD_SIZE } from '@/lib/app';
import { isHttpUrl } from '@/lib/files';
import { ago } from '@/lib/format';
import { LAYOUT_LABEL, PROJECTS } from '@/lib/glossary';
import { ERRORS } from '@/lib/glossary-errors';
import { ROW_MENU } from '@/lib/glossary-menus';
import { TICKET_BOARD } from '@/lib/glossary-ticket-board';
import { TICKET_SOURCES } from '@/lib/glossary-tickets';
import { ticketSeed } from '@/lib/new-session';
import type { TicketsSearch, TicketView } from '@/lib/route-search';
import {
  arrowWay,
  besideIn,
  COLUMN_LEAST,
  cardColumns,
  columnsOf,
  cutWords,
  needLine,
  opensElsewhere,
  openTickets,
  problemWords,
  projectFacts,
  shownOf,
  sourceShown,
  stepTicket,
  ticketModes,
  viewShown,
} from '@/lib/ticket-board';
import { isDraft, type TicketAction, ticketMenu, ticketName, ticketPlace } from '@/lib/ticket-menu';
import { cn } from '@/lib/utils';
import { TicketColumns, useColumnState } from './ticket-columns';
import { type Reading, useReading } from './use-reading';

/** The narrowest card and the room between two, as Everything has them. */
const CARD_MIN = CARD_SIZE.comfortable.min;
const CARD_GAP = 8;
/** Hears the window's width change. */
const onResize = (listener: () => void) => {
  window.addEventListener('resize', listener);
  return () => window.removeEventListener('resize', listener);
};
/** As Everything's layout switch (features/board/board-toolbar.tsx). */
const SEGMENTED = 'segmented grid h-8 auto-cols-fr grid-flow-col';
const SEGMENT = 'h-full px-3.5';
const VIEWS: readonly TicketView[] = ['board', 'list'];

const ICONS = {
  open: PanelTop,
  openSession: SquareTerminal,
  tracker: ExternalLink,
  start: Plus,
  copyKey: Copy,
} as const;

const cardOf = (ref: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[data-ticket="${CSS.escape(ref)}"]`);
const linkOf = (ref: string): HTMLElement | null =>
  cardOf(ref)?.querySelector<HTMLElement>('[data-row-focus]') ?? null;
/** The ticket that has the focus, by its link or by a button of it. */
const ticketInFocus = (): string | null =>
  document.activeElement?.closest<HTMLElement>('[data-ticket]')?.dataset.ticket ?? null;

function focusTicket(ref: string): void {
  linkOf(ref)?.focus({ preventScroll: true });
  cardOf(ref)?.scrollIntoView({ block: 'nearest' });
}

function SourcesLink({ project, children }: { project: string; children: ReactNode }): ReactNode {
  return (
    <Link
      to="/p/$id"
      params={{ id: project }}
      hash={TICKET_SOURCES_ANCHOR}
      data-touch=""
      className="text-link underline-offset-2 hover:underline"
    >
      {children}
    </Link>
  );
}

const Problem = ({ children }: { children: ReactNode }): ReactNode => (
  <p className="flex items-start gap-1.5 px-1 text-destructive text-sm">
    <CircleAlert aria-hidden="true" className="mt-[0.1875rem] size-3.5 shrink-0" />
    <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
  </p>
);

/** The GitHub Project the columns are from, and the way to it. */
const FromProject = ({ project }: { project: GitHubProjectRef }): ReactNode => (
  <span className="min-w-0 [overflow-wrap:anywhere]">
    {TICKET_BOARD.fromProject}{' '}
    {isHttpUrl(project.url) ? (
      <a
        href={project.url}
        target="_blank"
        rel="noopener noreferrer"
        data-touch=""
        className="text-link underline-offset-2 hover:underline"
      >
        {project.title}
        <span className="sr-only"> ({TICKET_BOARD.outside(TICKET_SOURCES.github)})</span>
      </a>
    ) : (
      project.title
    )}
  </span>
);

/** What is missing for the columns of a GitHub Project, and what to do about it. */
function Need({ source, project }: { source: TicketBoardSource; project: string }): ReactNode {
  const need = needLine(source);
  if (!need) return null;
  return (
    <p data-ticket-need="" className="px-1 text-muted-foreground text-xs leading-6">
      {need.before}{' '}
      {need.command && (
        <>
          {/* On one line where it fits, as it is typed. */}
          <code className="inline-block max-w-full font-mono text-foreground [overflow-wrap:anywhere]">
            {need.command}
          </code>
          <CopyButton
            text={need.command}
            what={TICKET_BOARD.theCommand}
            className="size-6 align-middle"
          />{' '}
        </>
      )}
      {need.after && `${need.after} `}
      <SourcesLink project={project}>{TICKET_SOURCES.title}</SourcesLink>.
    </p>
  );
}

/** How the reading of the source went: when, what its columns are, what was left out, what failed. */
function Facts({
  source,
  project,
  reading: { reading, failed },
  now,
}: {
  source: TicketBoardSource;
  project: string;
  reading: Reading;
  now: number;
}): ReactNode {
  const problem = problemWords(source, now);
  const cut = cutWords(source);
  return (
    <div className="mb-4 grid gap-1.5">
      <p className="flex flex-wrap gap-x-4 gap-y-1 px-1 text-muted-foreground text-xs">
        {/* A reading that failed says below from when the tickets are. */}
        {!problem && (
          <span>
            {source.readAt
              ? TICKET_BOARD.read(ago(source.readAt, now))
              : reading
                ? TICKET_BOARD.reading
                : TICKET_BOARD.neverRead}
          </span>
        )}
        {source.columnsFrom === 'worked' && <span>{TICKET_BOARD.workedOut}</span>}
        {source.project && <FromProject project={source.project} />}
        {projectFacts(source).map((fact) => (
          <span key={fact}>{fact}</span>
        ))}
        {cut && (
          <span>
            {cut}
            {/* What a GitHub Project holds is narrowed there, by its archive. */}
            {!source.project && (
              <>
                {' '}
                {TICKET_BOARD.narrowIn}{' '}
                <SourcesLink project={project}>{TICKET_SOURCES.title}</SourcesLink>.
              </>
            )}
          </span>
        )}
      </p>
      <Need source={source} project={project} />
      <div role="status" className="grid gap-1 empty:hidden">
        {failed && <Problem>{TICKET_BOARD.notAsked(failed.why)}</Problem>}
        {problem && <Problem>{problem}</Problem>}
      </div>
    </div>
  );
}

const Loading = (): ReactNode => (
  <div role="status" aria-label={TICKET_BOARD.loading} className="grid gap-2">
    {[0, 1, 2, 3].map((i) => (
      <Skeleton key={i} className="h-(--session-two-h) rounded-(--list-radius)" />
    ))}
  </div>
);

/** The filter's field; the address follows what is typed, and the field the address when it is left alone. */
function Filter({
  field,
  value,
  onChange,
  onDown,
}: {
  field: RefObject<HTMLInputElement | null>;
  value: string;
  onChange: (value: string) => void;
  /** Down, from the field into the tickets. */
  onDown: () => void;
}): ReactNode {
  const [text, setText] = useState(value);
  useEffect(() => {
    if (document.activeElement !== field.current) setText(value);
  }, [value, field]);
  const type = (next: string) => {
    setText(next);
    onChange(next);
  };
  return (
    <div className="relative w-full sm:w-64">
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        ref={field}
        type="search"
        aria-label={TICKET_BOARD.filter}
        placeholder={TICKET_BOARD.filter}
        aria-keyshortcuts="/"
        className="h-7 pl-9 phone:h-11"
        value={text}
        onChange={(event) => type(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape') {
            event.preventDefault();
            if (text) type('');
            else event.currentTarget.blur();
          } else if (event.key === 'ArrowDown') {
            event.preventDefault();
            onDown();
          }
        }}
      />
    </div>
  );
}

/** The tickets of the source shown, with the controls over them. */
function Board({
  data,
  source,
  search,
  onSearch,
  reading,
}: {
  data: TicketBoardResponse;
  source: TicketBoardSource;
  search: TicketsSearch;
  onSearch: (patch: Partial<TicketsSearch>) => void;
  reading: Reading;
}): ReactNode {
  const now = useNow();
  const navigate = useNavigate();
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  /** The ticket that had the focus last: the arrows go on from it once it is lost. */
  const last = useRef<string | null>(null);
  const width = useWidth(box);
  const scale = useRootScale();
  const min = CARD_MIN * scale;
  const windowWidth = useSyncExternalStore(onResize, () => window.innerWidth);
  const state = useColumnState();
  const menu = useRowMenu<BoardTicket>((a, b) => a.ref === b.ref);
  const [starting, setStarting] = useState<{
    ticket: BoardTicket;
    from: HTMLElement | null;
  } | null>(null);
  const [startOpen, setStartOpen] = useState(false);

  const typed = search.q ?? '';
  // How the columns stand is told from all the tickets: what is typed never turns them to a list.
  const all = columnsOf(data, source, '');
  const room = { box: width, window: windowWidth, card: min, least: COLUMN_LEAST * scale };
  const { view, beside } = viewShown(
    search.view,
    width > 0 ? besideIn(ticketModes(all, state.opened), room) : null,
  );
  const side = beside !== null;
  const columns = typed.trim() ? columnsOf(data, source, typed) : all;
  const modes = ticketModes(columns, state.opened);
  const cols = view === 'list' ? 1 : cardColumns(width, min, CARD_GAP);
  const count = columns.reduce((n, c) => n + c.tickets.length, 0);
  const total = all.reduce((n, c) => n + c.tickets.length, 0);

  const start = (ticket: BoardTicket, from: HTMLElement | null) => {
    setStarting({ ticket, from });
    setStartOpen(true);
  };
  const ticketOf = (ref: string | null) =>
    data.tickets.find((t) => t.source === source.source && t.ref === ref) ?? null;
  const lanes = columns.map((c, i) => ({
    id: c.id,
    keys:
      modes[i] === 'open' ? shownOf(c.tickets, state.whole.includes(c.id)).map((t) => t.ref) : [],
  }));
  /** The ticket the keys act from: the last one, while it is on the page, else the first. */
  const firstTicket = () =>
    last.current && lanes.some((l) => l.keys.includes(last.current ?? ''))
      ? last.current
      : stepTicket(lanes, null, 'down', { side, cols });

  useShortcuts('tickets', {
    'tickets.move': (event) => {
      const way = arrowWay(event.key);
      const from = ticketInFocus();
      const active = document.activeElement;
      // A control keeps its own arrows (the switches over the tickets).
      const free = !active || active === document.body || active.id === 'main';
      if (!way || (!from && !free)) return false;
      const to = from ? stepTicket(lanes, from, way, { side, cols }) : firstTicket();
      if (!to) return false;
      focusTicket(to);
    },
    'tickets.start': () => {
      const ticket = ticketOf(ticketInFocus());
      if (!ticket || isDraft(ticket)) return false;
      start(ticket, linkOf(ticket.ref));
    },
    'tickets.filter': () => {
      field.current?.focus();
      field.current?.select();
    },
  });

  const run = (ticket: BoardTicket, action: TicketAction) => {
    switch (action) {
      case 'open': {
        const place = ticketPlace(ticket);
        if (place.at === 'work') void navigate({ to: '/w/$id', params: { id: place.id } });
        if (place.at === 'key') void navigate({ to: '/t/$ticket', params: { ticket: place.key } });
        return;
      }
      case 'openSession':
        if (ticket.session) void navigate({ to: '/s/$id', params: { id: ticket.session.id } });
        return;
      case 'tracker':
        if (ticket.url) window.open(ticket.url, '_blank', 'noopener');
        return;
      case 'start':
        return start(ticket, linkOf(ticket.ref));
      case 'copyKey':
        return copyText(ticket.key, ROW_MENU.what.key);
    }
  };

  const neverRead = source.readAt === null && total === 0;
  return (
    <div ref={box}>
      <search className="mt-1 mb-3 flex flex-wrap items-center gap-2">
        <Filter
          field={field}
          value={typed}
          onChange={(q) => onSearch({ q })}
          onDown={() => {
            const first = stepTicket(lanes, null, 'down', { side, cols });
            if (first) focusTicket(first);
          }}
        />
        {data.sources.length > 1 && (
          <ToggleGroup
            type="single"
            size="sm"
            aria-label={TICKET_BOARD.source}
            className={SEGMENTED}
            value={source.source}
            onValueChange={(value) => {
              const chosen = data.sources.find((s) => s.source === value);
              if (chosen) onSearch({ source: chosen.source });
            }}
          >
            {data.sources.map((s) => (
              <ToggleGroupItem key={s.source} value={s.source} className={SEGMENT}>
                {TICKET_SOURCES[s.source]}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}
        <ToggleGroup
          type="single"
          size="sm"
          aria-label={TICKET_BOARD.view}
          className={cn(SEGMENTED, 'ml-auto')}
          value={view}
          onValueChange={(value) => {
            if (value === 'board' || value === 'list') onSearch({ view: value });
          }}
        >
          {VIEWS.map((v) => (
            <ToggleGroupItem key={v} value={v} className={SEGMENT}>
              {LAYOUT_LABEL[v]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </search>

      <Facts source={source} project={data.project.id} reading={reading} now={now} />

      {neverRead && (reading.reading || (!source.problem && !reading.failed)) ? (
        <Loading />
      ) : total === 0 ? (
        // A source that could not be read has said so already, over this.
        !neverRead && (
          <EmptyLine icon={Ticket}>
            {source.project
              ? TICKET_BOARD.noneInProject(source.project.title)
              : TICKET_BOARD.none(source.label ?? TICKET_SOURCES[source.source])}
          </EmptyLine>
        )
      ) : count === 0 ? (
        <EmptyLine
          icon={Search}
          action={
            <Button variant="outline" size="sm" onClick={() => onSearch({ q: '' })}>
              {TICKET_BOARD.clearFilter}
            </Button>
          }
        >
          {TICKET_BOARD.noMatch(typed.trim())}
        </EmptyLine>
      ) : (
        // biome-ignore lint/a11y/noStaticElementInteractions: it only notes which ticket has the focus
        <div
          onFocus={(event) => {
            const ref = event.target.closest<HTMLElement>('[data-ticket]')?.dataset.ticket;
            if (ref) last.current = ref;
          }}
        >
          <SkipTarget />
          <TicketColumns
            columns={columns}
            modes={modes}
            view={view}
            beside={beside}
            cols={cols}
            state={state}
            now={now}
            menu={menu}
            onStart={start}
          />
        </div>
      )}

      <RowMenu menu={menu} label={(ticket) => ROW_MENU.menuFor(ticketName(ticket))}>
        {(ticket) => (
          <MenuEntries<TicketAction>
            entries={ticketMenu(ticket)}
            run={(action) => run(ticket, action)}
            icons={ICONS}
          />
        )}
      </RowMenu>
      {starting && (
        <NewSessionFor
          // Filled in anew for each ticket.
          key={starting.ticket.ref}
          seed={ticketSeed(
            starting.ticket.key,
            starting.ticket.title,
            data.project.id,
            starting.ticket.url,
          )}
          open={startOpen}
          onOpenChange={setStartOpen}
          returnFocus={() =>
            starting.from?.isConnected ? starting.from : linkOf(starting.ticket.ref)
          }
        />
      )}
    </div>
  );
}

/** No tracker is read for the project: why, and where to say which. */
function NoSource({ data }: { data: TicketBoardResponse }): ReactNode {
  return (
    <EmptyState
      icon={Ticket}
      title={TICKET_BOARD.noSource}
      action={
        <Button asChild variant="outline" size="sm" className="text-foreground no-underline">
          <Link to="/p/$id" params={{ id: data.project.id }} hash={TICKET_SOURCES_ANCHOR}>
            {TICKET_SOURCES.title}
          </Link>
        </Button>
      }
    >
      {data.missing.map((why) => (
        <p key={why}>{why}</p>
      ))}
    </EmptyState>
  );
}

export function TicketsPage({
  id,
  search,
  onSearch,
}: {
  id: string;
  search: TicketsSearch;
  onSearch: (patch: Partial<TicketsSearch>) => void;
}): ReactNode {
  const device = isPairedDevice();
  // A paired device does not ask for what it would be refused.
  const board = useQuery({ ...ticketBoardQuery(id), enabled: !device });
  const { error, refetch, isFetching } = board;
  const failed = error instanceof ApiError ? error : null;
  const elsewhere = device || opensElsewhere(failed?.status);
  const data = elsewhere ? undefined : board.data;
  const reading = useReading(id, !elsewhere);
  useDocumentTitle(
    elsewhere
      ? TICKET_BOARD.title
      : data
        ? TICKET_BOARD.of(data.project.name)
        : failed?.notFound
          ? ERRORS.gone.project.title
          : null,
  );
  const source = data ? sourceShown(data.sources, search.source) : null;
  const open = data && source ? openTickets(columnsOf(data, source, '')) : 0;

  return (
    <PageFrame
      crumb={TICKET_BOARD.title}
      underBoard={false}
      ground="grouped"
      parents={[
        <Link key="projects" to="/projects">
          {PROJECTS}
        </Link>,
        ...(data
          ? [
              <Link key="project" to="/p/$id" params={{ id }}>
                {data.project.name}
              </Link>,
            ]
          : []),
      ]}
      back={
        <Button asChild variant="ghost" size="sm" data-bar-back="" className={BACK_LOOK}>
          {data ? (
            <Link to="/p/$id" params={{ id }}>
              <BackFace name={data.project.name} />
            </Link>
          ) : (
            <Link to="/projects">
              <BackFace name={PROJECTS} />
            </Link>
          )}
        </Button>
      }
      count={open > 0 ? open : undefined}
      actions={
        source && (
          <Button variant="outline" size="sm" aria-busy={reading.reading} onClick={reading.readNow}>
            <RotateCw
              aria-hidden="true"
              className={cn(reading.reading && 'animate-spin motion-reduce:animate-none')}
            />
            <span className="max-sm:sr-only">{TICKET_BOARD.refresh}</span>
          </Button>
        )
      }
    >
      {data && source ? (
        <Board data={data} source={source} search={search} onSearch={onSearch} reading={reading} />
      ) : data ? (
        <NoSource data={data} />
      ) : elsewhere ? (
        <p className="mt-3 px-3 text-muted-foreground text-sm">{TICKET_BOARD.onMac}</p>
      ) : error ? (
        <PageError
          error={error}
          thing="project"
          retrying={isFetching}
          onTryAgain={() => void refetch()}
          goneActions={
            <GoneWays
              list={
                <Button asChild variant="outline" className="text-foreground">
                  <Link to="/projects">{PROJECTS}</Link>
                </Button>
              }
            />
          }
        />
      ) : (
        <Loading />
      )}
    </PageFrame>
  );
}
