// The Sessions page with no session open: what waits on the owner, one line each, opening under it
// into To do's own row and answer controls (so answering here is answering there), then one sentence
// and the wall of pictures and videos made since the owner last looked, across sessions
// (docs/web.md, "The home pane"). Loaded on demand.
import type { SessionCard } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { CheckCheck, LayoutGrid, ListChecks, Play } from 'lucide-react';
import { type ReactNode, useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import { hostedSessionsQuery } from '@/api/hosted';
import { boardQuery, daysQuery, sessionQuery, todoQuery } from '@/api/queries';
import { EmptyLine } from '@/components/empty-state';
import { IconMark } from '@/components/icon-mark';
import { oneTabStop } from '@/components/one-tab-stop';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { WaitingDialogBox } from '@/features/answers/waiting-dialog';
import { CheckMark } from '@/features/board/entry-card';
import { useOfferActions } from '@/features/palette/page-actions';
import { ItemActions } from '@/features/session/item-actions';
import { Source, sessionLabel, TodoRow } from '@/features/todo/todo-row';
import { focusNextTodo, useTodoChange, useTodoRun } from '@/features/todo/todo-run';
import { useMode } from '@/hooks/use-mode';
import { useNow } from '@/hooks/use-now';
import { readStored, writeStored } from '@/hooks/use-stored';
import { boardTally } from '@/lib/board';
import { fileUrl } from '@/lib/files';
import { ago, stamp } from '@/lib/format';
import { HOME } from '@/lib/glossary-home';
import { OPEN_CHECKS } from '@/lib/glossary-todo';
import {
  type HomeLine,
  homeSentence,
  needsCards,
  needsLines,
  newItems,
  nextSeen,
  parseSeen,
  SEEN_KEY,
  sinceOf,
  stoppedOrDue,
  WALL_CAP,
  type WallTile,
  wallLayout,
  wallRange,
} from '@/lib/home';
import { hostedTitle } from '@/lib/hosted';
import { pageShows } from '@/lib/modes';
import { displayTitle } from '@/lib/names';
import { needsYou } from '@/lib/needs-you';
import { cn } from '@/lib/utils';

/**
 * What waits is one Tab stop and the wall another, the sentence's buttons between them: the arrows,
 * Home and End move through the lines or the tiles, Tab walks the controls of the one it is on,
 * then leaves. A line's first stop is its session's link and a tile's its picture, a link to its
 * session at it, so Enter opens.
 */
const LINES = '[data-todo], [data-home-line]';
const LINE_KEYS = oneTabStop({ items: LINES, keepTab: LINES });
const TILE_KEYS = oneTabStop({ items: '[data-home-tile]', keepTab: '[data-home-tile]' });

// Leaving the pane moves the mark: the write waits a moment, so a pane that comes straight back
// (React's development check mounts it twice) cancels it. A reload runs no cleanup and keeps it.
let leaving: number | undefined;

/** The since-mark of this browser (lib/home.ts): moved by leaving the pane and Mark all seen. */
function useSeenMark(): { seen: number | null; markAll: () => void } {
  const [seen, setSeen] = useState(() => parseSeen(readStored(SEEN_KEY), Date.now()));
  useEffect(() => {
    window.clearTimeout(leaving);
    return () => {
      leaving = window.setTimeout(() => {
        const now = Date.now();
        const next = nextSeen(parseSeen(readStored(SEEN_KEY), now), 'leave', now);
        if (next !== null) writeStored(SEEN_KEY, String(next));
      }, 0);
    };
  }, []);
  const markAll = () => {
    const now = Date.now();
    const next = nextSeen(seen, 'markAll', now);
    if (next === null) return;
    writeStored(SEEN_KEY, String(next));
    setSeen(next);
    toast.success(HOME.markedSeen);
  };
  return { seen, markAll };
}

/**
 * `intro`: the Sessions page's empty state, shown first while Vitrine runs no session and something
 * needs the owner (lib/home.ts homeShows), so its New session stays in reach above Needs you. On
 * a phone Needs you, when it has anything in it, comes first, above the intro and the header.
 */
export default function HomePane({ intro }: { intro?: ReactNode }) {
  const now = useNow();
  const { seen, markAll } = useSeenMark();
  // The simple mode has no Everything (lib/modes.ts).
  const everything = pageShows('/everything', useMode().ctx);
  const board = useQuery(boardQuery);
  const todo = useQuery(todoQuery('open'));
  const since = sinceOf(seen, now);
  const range = wallRange(since, now);
  const days = useQuery(daysQuery(range.from, range.to));
  // The page's own list, read where it is: the pane asks for nothing more.
  const hosted = useQuery({ ...hostedSessionsQuery, refetchOnMount: false });
  const [shown, setShown] = useState(WALL_CAP);

  const run = hosted.data?.sessions ?? [];
  const items = newItems(days.data?.days ?? [], since);
  const wall = wallLayout(items, shown);
  const all = board.data?.sessions ?? [];
  const lines = [...needsLines(needsCards(todo.data), all, run), ...stoppedOrDue(run, now)];
  const sessions = new Map(all.map((s): [string, SessionCard] => [s.id, s]));
  // Archived sessions are left out of the count, as on the board's line.
  const working = boardTally(all).working;
  const sentence = homeSentence(
    { needs: needsYou(all, run).count, working, images: wall.images, videos: wall.videos },
    seen !== null ? stamp(seen, now) : null,
  );
  const loaded = board.data !== undefined && todo.data !== undefined;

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
      <div className="mx-auto grid max-w-6xl gap-6 px-4 py-5 sm:px-6">
        {intro}
        {/* First on every width; on a phone above the intro too. */}
        <NeedsYou lines={lines} loading={todo.data === undefined} sessions={sessions} now={now} />
        <header className="grid gap-3">
          {/* The page's own heading is the Sessions page's (sr-only); this is its visible title. */}
          <p aria-hidden="true" className="px-1 type-section">
            {HOME.title}
          </p>
          {loaded ? (
            <p
              data-home-sentence=""
              aria-live="polite"
              className="max-w-[70ch] px-1 text-muted-foreground"
            >
              {sentence}
            </p>
          ) : (
            <Skeleton role="status" aria-label={HOME.loading} className="h-5 w-80 max-w-full" />
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={items.length === 0}
              onClick={markAll}
              data-mark-all-seen=""
            >
              <CheckCheck aria-hidden="true" />
              {HOME.markAllSeen}
            </Button>
            <Button size="sm" variant="ghost" asChild>
              <Link to="/todo" className="no-underline">
                <ListChecks aria-hidden="true" />
                {HOME.openTodo}
              </Link>
            </Button>
            {everything && (
              <Button size="sm" variant="ghost" asChild>
                <Link to="/everything" search={{}} className="no-underline">
                  <LayoutGrid aria-hidden="true" />
                  {HOME.everything}
                </Link>
              </Button>
            )}
          </div>
        </header>
        <Wall
          tiles={wall.tiles}
          count={items.length}
          from={wall.sessions}
          sessions={sessions}
          loading={days.data === undefined}
        />
        {wall.more > 0 && (
          <Button
            variant="outline"
            className="justify-self-center"
            onClick={() => setShown((n) => n + WALL_CAP)}
          >
            {HOME.showMore(Math.min(wall.more, WALL_CAP))}
          </Button>
        )}
      </div>
    </div>
  );
}

/** What waits on the owner, one line each; a line's card opens under it with To do's controls. */
function NeedsYou({
  lines,
  loading,
  sessions,
  now,
}: {
  lines: readonly HomeLine[];
  loading: boolean;
  sessions: ReadonlyMap<string, SessionCard>;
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
  const ids = lines.flatMap((l) => (l.card?.kind === 'item' ? [l.key] : []));
  // An item closed here leaves the list: the next one takes the focus, as on To do.
  const change = useTodoChange((gone) => focusNextTodo(ids, gone));
  const run = useTodoRun(change);
  return (
    <section
      aria-labelledby={headingId}
      data-home-needs=""
      className="grid gap-2 max-sm:order-first"
      {...LINE_KEYS}
    >
      <h2 id={headingId} className="flex items-center gap-2 px-1 type-section">
        {lines.length > 0 && <span aria-hidden="true" className="size-2 rounded-full bg-waiting" />}
        {HOME.needsYou}
      </h2>
      {loading ? (
        <Skeleton className="h-15 rounded-(--card-radius)" />
      ) : lines.length === 0 ? (
        <EmptyLine>{HOME.nothingWaits}</EmptyLine>
      ) : (
        <ul className="card divide-y overflow-hidden">
          {lines.map((line) => {
            const open = opened.has(line.key);
            const row = (
              <Line
                key="line"
                line={line}
                open={open}
                onToggle={() => toggle(line.key)}
                sessions={sessions}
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
              <li key={line.key} data-home-line={line.key} className="px-4 py-2 sm:px-5">
                <div className="flex min-w-0 items-center gap-1">
                  {row}
                  {/* As wide as an item's "more" button, so the actions stand in one column. */}
                  <span
                    aria-hidden="true"
                    className="@xl/pane:block hidden size-8 shrink-0 pointer-coarse:size-11"
                  />
                </div>
                {open && line.card?.kind === 'dialog' && (
                  <div className="grid gap-2 pt-2 pb-1.5">
                    <WaitingDialogBox dialog={line.card.dialog} className="max-w-3xl" />
                    <p className="text-muted-foreground text-sm">{HOME.dialogWaits}</p>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** One line: the session's icon and title, what it waits for, since when, and its one action. */
function Line({
  line,
  open,
  onToggle,
  sessions,
  now,
}: {
  line: HomeLine;
  open: boolean;
  onToggle: () => void;
  sessions: ReadonlyMap<string, SessionCard>;
  now: number;
}) {
  const { card, hosted, check } = line;
  const from = card?.kind === 'dialog' ? card.dialog.session : card?.item.session;
  const name = from
    ? sessionLabel(from).name
    : hosted
      ? hostedTitle(hosted)
      : check
        ? displayTitle(check).name
        : '';
  const action =
    card?.kind === 'item' && card.item.record.kind === 'action' ? HOME.open : HOME.answer;
  const word = open ? HOME.close : action;
  return (
    <div className="flex min-w-0 flex-1 items-center gap-3">
      <IconMark
        icon={(from ? sessions.get(from.id)?.icon : (hosted ?? check)?.icon) ?? null}
        label={name}
        seed={line.session}
        size="sm"
        className="shrink-0"
      />
      {/* Three columns that line up from row to row; in a narrow pane what it waits for goes
          under the title. */}
      <div className="grid min-w-0 flex-1 @xl/pane:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_5rem] grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 text-sm">
        {from ? (
          <Source session={from} />
        ) : (
          hosted && (
            <Link
              to="/sessions/{-$id}"
              params={{ id: hosted.id }}
              className="min-w-0 truncate text-foreground no-underline hover:underline"
            >
              {name}
            </Link>
          )
        )}
        {check && (
          <Link
            to="/s/$id"
            params={{ id: check.id }}
            className="min-w-0 truncate text-foreground no-underline hover:underline"
          >
            {name}
          </Link>
        )}
        <p
          className="@xl/pane:col-span-1 @xl/pane:col-start-2 col-span-2 row-start-2 @xl/pane:row-start-1 min-w-0 truncate text-muted-foreground"
          title={line.text ?? undefined}
        >
          <span className="text-waiting-ink">{line.what}</span>
          {line.text && !open && `: ${line.text}`}
        </p>
        <span className="@xl/pane:col-start-3 col-start-2 row-start-1 text-right text-muted-foreground text-xs">
          {line.at !== null && ago(line.at, now)}
        </span>
      </div>
      {card ? (
        <Button
          size="sm"
          variant="outline"
          className="min-w-18"
          aria-expanded={open}
          aria-label={HOME.actionOn(word, line.text ?? line.what)}
          onClick={onToggle}
        >
          {word}
        </Button>
      ) : check ? (
        <Button asChild size="sm" variant="outline" className="min-w-18">
          <Link
            to="/s/$id"
            params={{ id: check.id }}
            hash="verified"
            aria-label={HOME.actionOn(OPEN_CHECKS, name)}
            className="text-foreground no-underline"
          >
            {OPEN_CHECKS}
          </Link>
        </Button>
      ) : (
        hosted && (
          <Button asChild size="sm" variant="outline" className="min-w-18">
            <Link
              to="/sessions/{-$id}"
              params={{ id: hosted.id }}
              aria-label={HOME.actionOn(HOME.open, name)}
              className="text-foreground no-underline"
            >
              {HOME.open}
            </Link>
          </Button>
        )
      )}
    </div>
  );
}

/** The wall: the newest pictures and videos across sessions; each opens its session at it. */
function Wall({
  tiles,
  count,
  from,
  sessions,
  loading,
}: {
  tiles: readonly WallTile[];
  count: number;
  from: number;
  sessions: ReadonlyMap<string, SessionCard>;
  loading: boolean;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="grid gap-3" {...TILE_KEYS}>
      <h2 id={headingId} className="flex flex-wrap items-baseline gap-x-2 px-1 type-section">
        {HOME.newSince}
        {count > 0 && (
          <span className="font-normal text-muted-foreground">{HOME.wallCount(count, from)}</span>
        )}
      </h2>
      {loading ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="aspect-video rounded-xl" />
          ))}
        </div>
      ) : tiles.length === 0 ? (
        <p className="px-1 text-muted-foreground text-sm">{HOME.wallEmpty}</p>
      ) : (
        <ul className="grid grid-flow-dense grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-3 xl:grid-cols-4">
          {tiles.map((tile) => (
            <Tile key={tile.itemId} tile={tile} session={sessions.get(tile.sessionId)} />
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * One picture or video: the picture is a link to its session's Overview at the item (the index's
 * entry that holds it, `#item-<id>`); under it the session's mark and title, its verdict when it
 * has one, and the item's title, with the item's own menu once its session has loaded (on hover or
 * focus, the session page's answer).
 */
function Tile({ tile, session }: { tile: WallTile; session: SessionCard | undefined }) {
  const [warm, setWarm] = useState(false);
  const full = useQuery({ ...sessionQuery(tile.sessionId), enabled: warm });
  const item = full.data?.items.find((i) => i.id === tile.itemId);
  const name = session ? displayTitle(session).name : tile.sessionId.slice(0, 8);
  const title = tile.title || HOME.untitled[tile.kind];
  return (
    <li
      data-home-tile={tile.itemId}
      data-kind={tile.kind}
      data-wide={tile.wide ? '' : undefined}
      className={cn('grid min-w-0 content-start gap-2', tile.wide && 'col-span-2 row-span-2')}
      onPointerEnter={() => setWarm(true)}
      onFocusCapture={() => setWarm(true)}
    >
      <Link
        to="/s/$id"
        params={{ id: tile.sessionId }}
        hash={`item-${tile.itemId}`}
        data-home-link=""
        aria-label={HOME.tile(title, name)}
        className="press relative block aspect-video w-full overflow-hidden rounded-xl bg-muted no-underline outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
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
            <span className="grid size-11 place-items-center rounded-full bg-black/55 text-white">
              <Play className="size-5 fill-current" />
            </span>
          </span>
        )}
      </Link>
      <div className="flex min-w-0 items-start gap-2">
        {session && (
          <IconMark
            icon={session.icon}
            label={name}
            seed={session.id}
            size="sm"
            className="mt-px shrink-0"
          />
        )}
        <div className="grid min-w-0 flex-1 gap-0.5 text-xs leading-4">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-medium">{name}</span>
            {session?.checks && <CheckMark brief={session.checks} />}
          </span>
          <span className="truncate text-muted-foreground">{title}</span>
        </div>
        {item && <ItemActions item={item} className="-my-1" />}
      </div>
    </li>
  );
}
