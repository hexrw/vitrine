// The Sessions page with no session open, answering "what now?" in one column of lines
// (components/line.tsx): what waits on the owner, a line each as on To do, unfolding into To do's own
// row and answer controls (so answering here is answering there); what works now; what stopped or
// came due; then one row of the pictures and videos made since the owner last looked, across
// sessions (docs/web.md, "The home pane"). Loaded on demand.
import type { HostedSession, SessionCard } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { CheckCheck, Play } from 'lucide-react';
import { type ReactNode, useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import { hostedSessionsQuery } from '@/api/hosted';
import { useNowData } from '@/api/now';
import { boardQuery, daysQuery, sessionQuery, todoQuery } from '@/api/queries';
import { markHome } from '@/api/read-marks';
import { systemRequestsQuery } from '@/api/system';
import { LINE_GRID, Line, lineClass } from '@/components/line';
import { oneTabStop } from '@/components/one-tab-stop';
import { StateShape } from '@/components/state-shape';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { WaitingDialogBox } from '@/features/answers/waiting-dialog';
import { CheckMark } from '@/features/board/entry-card';
import { useOfferActions } from '@/features/palette/page-actions';
import { ItemActions } from '@/features/session/item-actions';
import { SystemAskCard } from '@/features/system/system-ask-card';
import { sessionLabel, TodoRow } from '@/features/todo/todo-row';
import { focusNextTodo, useTodoChange, useTodoRun } from '@/features/todo/todo-run';
import { useMode } from '@/hooks/use-mode';
import { useNow } from '@/hooks/use-now';
import { usePhoneLayout } from '@/hooks/use-phone';
import { STATUS_LABEL } from '@/lib/board';
import { fileUrl } from '@/lib/files';
import { stamp } from '@/lib/format';
import { HOME } from '@/lib/glossary-home';
import {
  type HomeLine,
  holdsUp,
  LINE_CAP,
  lineTitle,
  needsCards,
  needsLines,
  newItems,
  sinceOf,
  stoppedOrDue,
  WALL_CAP,
  type WallItem,
  wallRange,
  wallTiles,
  workingNow,
} from '@/lib/home';
import { hostedTitle, rowTitle } from '@/lib/hosted';
import { pageShows } from '@/lib/modes';
import { displayTitle, lastActive } from '@/lib/names';
import { needsYou } from '@/lib/needs-you';
import { doesNow, rowFailed } from '@/lib/session-row';
import { shortAgo, stateOf } from '@/lib/terminal-list';
import { cn } from '@/lib/utils';
import { looking } from './looking';
import { StateMark } from './state-mark';
import { useHomeMark } from './use-seen';

/**
 * Each list is one Tab stop (what waits, what works now, what stopped or came due, the tiles), the
 * buttons between them their own: the arrows, Home and End move through a list's lines or its
 * tiles, Tab walks the controls of the one it is on, then leaves. A line's first stop is its main
 * action, so Enter does it; a tile's its picture, a link to its session at it.
 */
const LINES = '[data-todo], [data-home-line]';
const LINE_KEYS = oneTabStop({ items: LINES, keepTab: LINES });
const NOW_KEYS = oneTabStop({ items: '[data-home-now]' });
const TILE_KEYS = oneTabStop({ items: '[data-home-tile]', keepTab: '[data-home-tile]' });

// Leaving the pane moves the mark, while the person looks at the page (lib/looking.ts): one that only
// loaded and went on by itself moves nothing. The write waits a moment, so a pane that comes straight
// back (React's development check mounts it twice) cancels it. A reload runs no cleanup and keeps it.
let leaving: number | undefined;

/**
 * The since-mark, the same on every device (lib/read-marks.ts): moved by leaving the pane and Mark
 * all seen. The pane keeps the one it opened with, so what is new stays in sight while it shows,
 * whatever another device marks meanwhile. `known`: the mark was read.
 */
function useSeenMark(): { seen: number | null; known: boolean; markAll: () => void } {
  const { home, known } = useHomeMark();
  const phone = usePhoneLayout();
  const [seen, setSeen] = useState<number | null | undefined>(() => (known ? home : undefined));
  if (seen === undefined && known) setSeen(home);
  useEffect(() => {
    window.clearTimeout(leaving);
    // On a phone the page is the list: the pane is there and not on screen, so nobody saw it.
    if (phone) return;
    return () => {
      if (looking.looks()) leaving = window.setTimeout(() => markHome(Date.now()), 0);
    };
  }, [phone]);
  const markAll = () => {
    const now = Date.now();
    markHome(now);
    setSeen(now);
    toast.success(HOME.markedSeen);
  };
  return { seen: seen ?? null, known: seen !== undefined, markAll };
}

/**
 * `intro`: the Sessions page's empty state, shown first while Vitrine runs no session and something
 * needs the owner (lib/home.ts homeShows), so its New session stays in reach above Needs you.
 */
export default function HomePane({ intro }: { intro?: ReactNode }) {
  const now = useNow();
  const { seen, known, markAll } = useSeenMark();
  // The simple mode has no Everything (lib/modes.ts).
  const everything = pageShows('/everything', useMode().ctx);
  const board = useQuery(boardQuery);
  const todo = useQuery(todoQuery('open'));
  const system = useQuery(systemRequestsQuery).data?.waiting;
  const since = sinceOf(seen, now);
  const range = wallRange(since, now);
  const days = useQuery({ ...daysQuery(range.from, range.to), enabled: known });
  // The page's own list, read where it is: the pane asks for nothing more.
  const hosted = useQuery({ ...hostedSessionsQuery, refetchOnMount: false });

  const run = hosted.data?.sessions ?? [];
  const items = newItems(days.data?.days ?? [], since);
  const all = board.data?.sessions ?? [];
  const needs = needsYou(all, run, board.data?.todo).count;
  const lines = needsLines(needsCards(todo.data, system), all, run, todo.data);
  // A held wake-up that "Needs you" lists is not said twice.
  const held = new Set((todo.data?.automation ?? []).flatMap((a) => a.scheduleId ?? []));
  const sessions = new Map(all.map((s): [string, SessionCard] => [s.id, s]));

  // The palette offers Mark all seen while the pane shows (docs/web.md, "Where an action lives").
  useOfferActions({
    title: HOME.title,
    actions: [
      {
        id: 'markAllSeen',
        label: HOME.markAllSeen,
        hint: null,
        disabled: items.length === 0 ? HOME.wallEmpty : null,
        run: markAll,
      },
    ],
  });

  return (
    <div data-home="" className="min-h-0 flex-1 overflow-y-auto">
      {/* One column from the list's edge, 880 px at most beside its side padding. */}
      <div className="grid max-w-[58rem] grid-cols-[minmax(0,1fr)] gap-6 px-6 pt-2 pb-6 max-sm:px-3">
        {intro}
        <NeedsYou lines={lines} count={needs} loading={todo.data === undefined} now={now} />
        <WorkingNow sessions={workingNow(all)} hosted={run} now={now} />
        <StoppedOrDue lines={stoppedOrDue(run, now, held)} now={now} />
        <Wall
          items={items}
          since={seen}
          now={now}
          sessions={sessions}
          loading={days.data === undefined}
          everything={everything}
          onMarkAll={markAll}
        />
      </div>
    </div>
  );
}

/** A group's heading, as the Sessions list's: its name, its count as a fact, then its actions. */
function Heading({
  id,
  count,
  children,
  facts,
  actions,
}: {
  id: string;
  count: number;
  children: ReactNode;
  facts?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex min-h-(--row-h) min-w-0 flex-wrap items-center gap-x-1 pl-1">
      <h2 id={id} className="mr-1 font-semibold text-sm">
        {children}
        {count > 0 && (
          <>
            {' '}
            <span className="fact ml-0.5 font-normal">{count}</span>
          </>
        )}
      </h2>
      {facts && <span className="fact">{facts}</span>}
      {actions && <div className="ml-auto flex flex-wrap items-center gap-1">{actions}</div>}
    </div>
  );
}

/** What a list shows before Show all, and the button that shows the rest or folds it again. */
function useCap(total: number, cap = LINE_CAP): { shown: number; button: ReactNode } {
  const [all, setAll] = useState(false);
  return {
    shown: all ? total : cap,
    button: total > cap && (
      <Button
        size="sm"
        variant="ghost"
        className="justify-self-start text-muted-foreground"
        aria-expanded={all}
        onClick={() => setAll((on) => !on)}
      >
        {all ? HOME.showFewer : HOME.showAll(total)}
      </Button>
    ),
  };
}

/**
 * What waits on the owner, a line each in To do's order, the most urgent first; a line's card
 * unfolds under it with To do's controls.
 */
function NeedsYou({
  lines,
  count,
  loading,
  now,
}: {
  lines: readonly HomeLine[];
  count: number;
  loading: boolean;
  now: number;
}) {
  const headingId = useId();
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const toggle = (key: string) =>
    setOpened((was) => {
      const next = new Set(was);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const cap = useCap(lines.length);
  const shown = lines.slice(0, cap.shown);
  const ids = shown.flatMap((l) => (l.card?.kind === 'item' ? [l.key] : []));
  // An item closed here leaves the list: the next one takes the focus, as on To do.
  const change = useTodoChange((gone) => focusNextTodo(ids, gone));
  const run = useTodoRun(change);
  return (
    <section aria-labelledby={headingId} data-home-needs="" className="grid min-w-0">
      <Heading
        id={headingId}
        count={count}
        actions={
          <Button size="sm" variant="ghost" className="text-muted-foreground" asChild>
            <Link to="/todo" className="no-underline">
              {HOME.openTodo}
            </Link>
          </Button>
        }
      >
        {HOME.needsYou}
      </Heading>
      {loading ? (
        <Skeleton
          role="status"
          aria-label={HOME.loading}
          className="h-(--row-two-h) rounded-(--list-radius)"
        />
      ) : lines.length === 0 ? (
        <p className="py-1 pl-7 text-muted-foreground text-sm">{HOME.nothingWaits}</p>
      ) : (
        <ul className="grid" {...LINE_KEYS}>
          {shown.map((line) => {
            const open = opened.has(line.key);
            const row = (
              <NeedsLine
                key="line"
                line={line}
                open={open}
                onToggle={() => toggle(line.key)}
                now={now}
              />
            );
            return line.card?.kind === 'item' ? (
              <TodoRow
                key={line.key}
                item={line.card.item}
                view="open"
                now={now}
                run={run}
                busy={change.busy === line.key}
                place="home"
                line={row}
                open={open}
              />
            ) : (
              <li key={line.key} data-home-line={line.key}>
                <div className="flex min-w-0 items-center gap-1">
                  {row}
                  {/* As wide as an item's "more" button, so every line ends on one edge. */}
                  <span aria-hidden="true" className="size-7 shrink-0 pointer-coarse:size-11" />
                </div>
                {open && line.card?.kind === 'system' && (
                  <div className="pt-2 pb-3 pl-7">
                    <SystemAskCard ask={line.card.ask} className="max-w-3xl" />
                  </div>
                )}
                {open && line.card?.kind === 'dialog' && (
                  <div className="grid gap-2 pt-2 pb-3 pl-7">
                    <WaitingDialogBox dialog={line.card.dialog} className="max-w-3xl" />
                    <p className="text-muted-foreground text-xs">{HOME.dialogWaits}</p>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {!loading && cap.button}
    </section>
  );
}

/** Whose line it is, and where it opens: its terminal here when it has one, else its page. */
function sourceOf(line: HomeLine): { name: string; to: 'terminal' | 'page' | 'todo'; id: string } {
  // A routine, a held wake-up, a reminder and a batch of improvements are decided on To do.
  if (line.todo) return { name: line.todo.title, to: 'todo', id: line.todo.key };
  const from =
    line.card?.kind === 'item' ? line.card.item.session : (line.card?.dialog.session ?? null);
  const words = from
    ? sessionLabel(from)
    : line.check
      ? displayTitle(line.check)
      : line.hosted
        ? rowTitle(line.hosted)
        : { ticket: null, name: '' };
  const name = [words.ticket, words.name].filter(Boolean).join(' ');
  const hosted = line.hosted?.id ?? from?.hostedId ?? null;
  return hosted
    ? { name, to: 'terminal', id: hosted }
    : { name, to: 'page', id: line.check?.id ?? from?.id ?? line.session };
}

/**
 * One line: what it asks, since when, whose it is, and its one action, which unfolds the card under
 * it (Answer, Details) or goes where it is answered (Open: the session; its checks; Details: its
 * line on To do). The button covers the line, so a click anywhere on it acts; the session's name is
 * a link of its own.
 */
function NeedsLine({
  line,
  open,
  onToggle,
  now,
}: {
  line: HomeLine;
  open: boolean;
  onToggle: () => void;
  now: number;
}) {
  const { card, hosted, check } = line;
  const source = sourceOf(line);
  const title = lineTitle(line);
  // What kind of wait it is, where its words leave it to the mark.
  const kind = title.startsWith(line.what) ? null : line.what;
  const action =
    card?.kind === 'item' && card.item.record.kind === 'action' ? HOME.details : HOME.answer;
  const word = open ? HOME.hide : action;
  // First of the line's stops, last on it. One width, so that the times end on one edge.
  const look =
    'order-last mr-1 w-[4.75rem] bg-transparent text-foreground no-underline after:absolute after:inset-0 after:rounded-(--list-radius) pointer-coarse:h-11';
  return (
    // The button lies over the words, so the whole of them on hover is the line's to say.
    <div
      title={kind ? `${kind}: ${title}` : title}
      className="group/line relative flex min-w-0 flex-1 items-center gap-1 rounded-(--list-radius) hover:bg-fill"
    >
      {card ? (
        <Button
          size="sm"
          variant="outline"
          className={look}
          aria-expanded={open}
          aria-label={HOME.actionOn(word, line.text ?? line.what)}
          onClick={onToggle}
        >
          {word}
        </Button>
      ) : check ? (
        <Button asChild size="sm" variant="outline" className={look}>
          <Link
            to="/s/$id"
            params={{ id: check.id }}
            hash="verified"
            aria-label={HOME.actionOn(HOME.checks, displayTitle(check).name)}
          >
            {HOME.checks}
          </Link>
        </Button>
      ) : line.todo ? (
        <Button asChild size="sm" variant="outline" className={look}>
          <Link
            to="/todo"
            search={{ item: line.todo.key }}
            aria-label={HOME.actionOn(HOME.details, line.todo.title)}
          >
            {HOME.details}
          </Link>
        </Button>
      ) : (
        hosted && (
          <Button asChild size="sm" variant="outline" className={look}>
            <Link
              to="/sessions/{-$id}"
              params={{ id: hosted.id }}
              aria-label={HOME.actionOn(HOME.open, hostedTitle(hosted))}
            >
              {HOME.open}
            </Link>
          </Button>
        )
      )}
      <div className={cn(LINE_GRID, 'min-h-(--row-two-h) flex-1')}>
        <Line
          mark={<StateShape shape={holdsUp(line) ? 'waiting' : 'idle'} label={line.what} />}
          facts={line.at !== null && <time>{shortAgo(line.at, now)}</time>}
          second={
            source.to === 'todo' ? (
              <Link to="/todo" search={{ item: source.id }} className={SOURCE_LINK}>
                {source.name}
              </Link>
            ) : source.to === 'terminal' ? (
              <Link to="/sessions/{-$id}" params={{ id: source.id }} className={SOURCE_LINK}>
                {source.name}
              </Link>
            ) : (
              <Link to="/s/$id" params={{ id: source.id }} className={SOURCE_LINK}>
                {source.name}
              </Link>
            )
          }
        >
          {kind && <span className="sr-only">{kind}: </span>}
          {title}
        </Line>
      </div>
    </div>
  );
}

/** Over the button that covers its line, so the session's name leads to the session. */
const SOURCE_LINK =
  'relative z-[1] text-muted-foreground no-underline outline-none hover:text-foreground hover:underline focus-visible:text-foreground focus-visible:underline';

/** A group of lines under what waits: its heading with a count, its lines, Show all. */
function Group({
  title,
  name,
  children,
}: {
  title: string;
  /** How the group is found (`data-home-working`, `data-home-stopped`). */
  name: 'working' | 'stopped';
  children: readonly ReactNode[];
}) {
  const headingId = useId();
  const cap = useCap(children.length);
  if (children.length === 0) return null;
  return (
    <section
      aria-labelledby={headingId}
      {...{ [`data-home-${name}`]: '' }}
      className="grid min-w-0"
    >
      <Heading id={headingId} count={children.length}>
        {title}
      </Heading>
      <ul className="grid" {...NOW_KEYS}>
        {children.slice(0, cap.shown)}
      </ul>
      {cap.button}
    </section>
  );
}

/** One session of such a group, as its row in the list draws it: the line is the link to it. */
function SessionLine({
  mark,
  name,
  to,
  second,
  at,
  now,
}: {
  mark: ReactNode;
  name: string;
  /** Its terminal on this page, or its session's page when Vitrine does not run it. */
  to: { hosted: string } | { session: string };
  second: string;
  at: number | null;
  now: number;
}) {
  const line = (
    <Line mark={mark} second={second} facts={at !== null && <time>{shortAgo(at, now)}</time>}>
      <span title={name}>{name}</span>
    </Line>
  );
  // Its time stands under those of the lines above, which end in a button and a menu.
  const look = { className: cn(lineClass({ two: true }), 'pr-[7.75rem]'), 'data-home-now': '' };
  return (
    <li>
      {'hosted' in to ? (
        <Link to="/sessions/{-$id}" params={{ id: to.hosted }} {...look}>
          {line}
        </Link>
      ) : (
        <Link to="/s/$id" params={{ id: to.session }} {...look}>
          {line}
        </Link>
      )}
    </li>
  );
}

/** What works now, wherever it runs: each with what it does, as its row in the list says it. */
function WorkingNow({
  sessions,
  hosted,
  now,
}: {
  sessions: readonly SessionCard[];
  hosted: readonly HostedSession[];
  now: number;
}) {
  const data = useNowData();
  const run = new Map(
    hosted.flatMap((h) =>
      h.state === 'running' && h.claudeSessionId ? [[h.claudeSessionId, h.id] as const] : [],
    ),
  );
  return (
    <Group title={HOME.workingNow} name="working">
      {sessions.map((s) => {
        const id = run.get(s.id);
        return (
          <SessionLine
            key={s.id}
            mark={<StateShape shape="working" label={STATUS_LABEL.busy} />}
            name={displayTitle(s).name}
            to={id ? { hosted: id } : { session: s.id }}
            second={doesNow(data, s.id) ?? s.project ?? STATUS_LABEL.busy}
            at={lastActive(s)}
            now={now}
          />
        );
      })}
    </Group>
  );
}

/** Sessions that stopped with an error in the last day, and wake-ups due or held. */
function StoppedOrDue({ lines, now }: { lines: readonly HomeLine[]; now: number }) {
  return (
    <Group title={HOME.stoppedOrDue} name="stopped">
      {lines.flatMap(({ key, hosted, what, text, at }) =>
        hosted
          ? [
              <SessionLine
                key={key}
                mark={
                  <StateMark state={stateOf(hosted)} failed={rowFailed(hosted, now)} label={what} />
                }
                name={hostedTitle(hosted)}
                to={{ hosted: hosted.id }}
                second={text ? `${what}: ${text}` : what}
                at={at}
                now={now}
              />,
            ]
          : [],
      )}
    </Group>
  );
}

/**
 * The newest pictures and videos across sessions, one row of four, the rest behind Show all; each
 * opens its session at it.
 */
function Wall({
  items,
  since,
  now,
  sessions,
  loading,
  everything,
  onMarkAll,
}: {
  items: readonly WallItem[];
  /** When the owner last looked; null before the first time (the last day's then). */
  since: number | null;
  now: number;
  sessions: ReadonlyMap<string, SessionCard>;
  loading: boolean;
  /** Whether this mode has the page with everything (lib/modes.ts). */
  everything: boolean;
  onMarkAll: () => void;
}) {
  const headingId = useId();
  const cap = useCap(items.length, WALL_CAP);
  const grid = 'grid grid-cols-2 gap-3 @xl/pane:grid-cols-4';
  return (
    <section aria-labelledby={headingId} className="grid min-w-0 gap-2">
      <Heading
        id={headingId}
        count={items.length}
        facts={since !== null && HOME.since(stamp(since, now))}
        actions={
          <>
            {everything && (
              <Button size="sm" variant="ghost" className="text-muted-foreground" asChild>
                <Link to="/everything" search={{}} className="no-underline">
                  {HOME.everything}
                </Link>
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              className="text-muted-foreground"
              disabled={items.length === 0}
              onClick={onMarkAll}
              data-mark-all-seen=""
            >
              <CheckCheck aria-hidden="true" />
              {HOME.markAllSeen}
            </Button>
          </>
        }
      >
        {since === null ? HOME.newDay : HOME.newSince}
      </Heading>
      {loading ? (
        <div className={cn(grid, 'pl-1')}>
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="aspect-video rounded-lg" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <p className="pl-7 text-muted-foreground text-sm">{HOME.wallEmpty}</p>
      ) : (
        <ul className={cn(grid, 'pl-1')} {...TILE_KEYS}>
          {wallTiles(items, cap.shown).map((tile) => (
            <Tile key={tile.itemId} tile={tile} session={sessions.get(tile.sessionId)} />
          ))}
        </ul>
      )}
      {!loading && cap.button}
    </section>
  );
}

/**
 * One picture or video: the picture is a link to its session's Overview at the item (the index's
 * entry that holds it, `#item-<id>`); under it the item's title, then its session and that one's
 * verdict when it has one, with the item's own menu once its session has loaded (on hover or focus,
 * the session page's answer).
 */
function Tile({ tile, session }: { tile: WallItem; session: SessionCard | undefined }) {
  const [warm, setWarm] = useState(false);
  const full = useQuery({ ...sessionQuery(tile.sessionId), enabled: warm });
  const item = full.data?.items.find((i) => i.id === tile.itemId);
  const name = session ? displayTitle(session).name : tile.sessionId.slice(0, 8);
  const title = tile.title || HOME.untitled[tile.kind];
  return (
    <li
      data-home-tile={tile.itemId}
      data-kind={tile.kind}
      className="grid min-w-0 content-start gap-2"
      onPointerEnter={() => setWarm(true)}
      onFocusCapture={() => setWarm(true)}
    >
      <Link
        to="/s/$id"
        params={{ id: tile.sessionId }}
        hash={`item-${tile.itemId}`}
        data-home-link=""
        aria-label={HOME.tile(title, name)}
        className="relative block aspect-video w-full overflow-hidden rounded-lg bg-muted no-underline outline-none ring-1 ring-card-edge focus-visible:ring-2 focus-visible:ring-ring"
      >
        {tile.thumb && (
          <img
            src={fileUrl(tile.thumb.key)}
            alt=""
            loading="lazy"
            decoding="async"
            width={tile.thumb.width ?? undefined}
            height={tile.thumb.height ?? undefined}
            className="size-full object-cover object-top"
          />
        )}
        {tile.kind === 'video' && (
          <span aria-hidden="true" className="absolute inset-0 grid place-items-center">
            <span className="grid size-9 place-items-center rounded-full bg-black/55 text-white">
              <Play className="size-4 fill-current" />
            </span>
          </span>
        )}
      </Link>
      <div className="flex min-w-0 items-start gap-1">
        <div className="grid min-w-0 flex-1 text-xs">
          <span className="truncate">{title}</span>
          <span className="flex min-w-0 items-center gap-1 text-muted-foreground">
            <span className="truncate">{name}</span>
            {session?.checks && <CheckMark brief={session.checks} />}
          </span>
        </div>
        {item && <ItemActions item={item} className="-my-1" />}
      </div>
    </li>
  );
}
