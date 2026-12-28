// The Sessions page with no session open: what waits on the owner by session, one line each,
// unfolding into To do's own row and answer controls (so answering here is answering there); beside
// it what works now and what stopped or came due; then one sentence and the wall of pictures and
// videos made since the owner last looked, across sessions
// (docs/web.md, "The home pane"). Loaded on demand.
import type { HostedSession, SessionCard } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { CheckCheck, LayoutGrid, ListChecks, Play } from 'lucide-react';
import { type ReactNode, useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import { hostedSessionsQuery } from '@/api/hosted';
import { doingFrom, useNowData } from '@/api/now';
import { boardQuery, daysQuery, sessionQuery, todoQuery } from '@/api/queries';
import { markHome } from '@/api/read-marks';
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
import { usePhoneLayout } from '@/hooks/use-phone';
import { boardTally, STATUS_LABEL } from '@/lib/board';
import { fileUrl } from '@/lib/files';
import { ago, stamp } from '@/lib/format';
import { HOME } from '@/lib/glossary-home';
import { OPEN_CHECKS } from '@/lib/glossary-todo';
import {
  BLOCK_CAP,
  type HomeBlock,
  type HomeLine,
  homeBlocks,
  homeSentence,
  needsCards,
  needsLines,
  newItems,
  sinceOf,
  stoppedOrDue,
  WALL_CAP,
  type WallTile,
  wallLayout,
  wallRange,
  workingNow,
} from '@/lib/home';
import { hostedTitle } from '@/lib/hosted';
import { pageShows } from '@/lib/modes';
import { displayTitle } from '@/lib/names';
import { needsYou } from '@/lib/needs-you';
import { cn } from '@/lib/utils';
import { looking } from './looking';
import { useHomeMark } from './use-seen';

/**
 * Each list is one Tab stop (what waits, what works now, what stopped or came due, the wall), the
 * buttons between them their own: the arrows, Home and End move through a list's sessions and
 * lines or its tiles, Tab walks the controls of the one it is on, then leaves. A session's first
 * stop is its link and a tile's its picture, a link to its session at it, so Enter opens.
 */
const LINES = '[data-home-session], [data-todo], [data-home-line]';
const LINE_KEYS = oneTabStop({ items: LINES, keepTab: LINES });
const NOW_KEYS = oneTabStop({ items: '[data-home-now]', keepTab: '[data-home-now]' });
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
 * needs the owner (lib/home.ts homeShows), so its New session stays in reach above Needs you. On
 * a phone Needs you, when it has anything in it, comes first, above the intro and the header.
 */
export default function HomePane({ intro }: { intro?: ReactNode }) {
  const now = useNow();
  const { seen, known, markAll } = useSeenMark();
  // The simple mode has no Everything (lib/modes.ts).
  const everything = pageShows('/everything', useMode().ctx);
  const board = useQuery(boardQuery);
  const todo = useQuery(todoQuery('open'));
  const since = sinceOf(seen, now);
  const range = wallRange(since, now);
  const days = useQuery({ ...daysQuery(range.from, range.to), enabled: known });
  // The page's own list, read where it is: the pane asks for nothing more.
  const hosted = useQuery({ ...hostedSessionsQuery, refetchOnMount: false });
  const [shown, setShown] = useState(WALL_CAP);

  const run = hosted.data?.sessions ?? [];
  const items = newItems(days.data?.days ?? [], since);
  const wall = wallLayout(items, shown);
  const all = board.data?.sessions ?? [];
  const needs = needsYou(all, run, board.data?.todo).count;
  const lines = needsLines(needsCards(todo.data), all, run, todo.data);
  const busy = workingNow(all);
  const held = (todo.data?.automation ?? []).flatMap((a) => a.scheduleId ?? []);
  const stopped = stoppedOrDue(run, now, new Set(held));
  const sessions = new Map(all.map((s): [string, SessionCard] => [s.id, s]));
  // Archived sessions are left out of the count, as on the board's line.
  const working = boardTally(all).working;
  const sentence = homeSentence(
    { needs, working, images: wall.images, videos: wall.videos },
    seen !== null ? stamp(seen, now) : null,
  );
  const loaded = known && board.data !== undefined && todo.data !== undefined;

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
        {/* First on every width; on a phone above the intro too. What works now stands beside it,
            so both are in the first screen; in a narrow pane under it. */}
        <div
          className={cn(
            'grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-6 max-sm:order-first',
            busy.length + stopped.length > 0 && '@3xl/pane:grid-cols-[minmax(0,1fr)_17rem]',
          )}
        >
          <NeedsYou
            lines={lines}
            count={needs}
            loading={todo.data === undefined}
            sessions={sessions}
            now={now}
          />
          {busy.length + stopped.length > 0 && (
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
              <WorkingNow sessions={busy} hosted={run} />
              <StoppedOrDue lines={stopped} now={now} />
            </div>
          )}
        </div>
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

/** What a list shows before Show all, and the button that shows the rest or folds it again. */
function useCap(total: number): { shown: number; button: ReactNode } {
  const [all, setAll] = useState(false);
  return {
    shown: all ? total : BLOCK_CAP,
    button: total > BLOCK_CAP && (
      <Button
        size="sm"
        variant="outline"
        className="justify-self-start"
        aria-expanded={all}
        onClick={() => setAll((on) => !on)}
      >
        {all ? HOME.showFewer : HOME.showAll(total)}
      </Button>
    ),
  };
}

/**
 * What waits on the owner, by session: its title once, then one line each, the most urgent first;
 * a line's card unfolds under it with To do's controls.
 */
function NeedsYou({
  lines,
  count,
  loading,
  sessions,
  now,
}: {
  lines: readonly HomeLine[];
  count: number;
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
  const blocks = homeBlocks(lines);
  const cap = useCap(blocks.length);
  const shown = blocks.slice(0, cap.shown);
  const ids = shown.flatMap((b) =>
    b.lines.flatMap((l) => (l.card?.kind === 'item' ? [l.key] : [])),
  );
  // An item closed here leaves the list: the next one takes the focus, as on To do.
  const change = useTodoChange((gone) => focusNextTodo(ids, gone));
  const run = useTodoRun(change);
  return (
    <section aria-labelledby={headingId} data-home-needs="" className="grid min-w-0 gap-2">
      <h2 id={headingId} className="flex items-center gap-2 px-1 type-section">
        {lines.length > 0 && <span aria-hidden="true" className="size-2 rounded-full bg-waiting" />}
        {HOME.needsYou}
        {count > 0 && (
          <span className="font-normal text-muted-foreground">
            {/* A routine or a reminder is of no session. */}
            {HOME.countFrom(count, blocks.filter((b) => b.lines.some((l) => !l.todo)).length)}
          </span>
        )}
      </h2>
      {loading ? (
        <Skeleton className="h-15 rounded-(--card-radius)" />
      ) : lines.length === 0 ? (
        <EmptyLine>{HOME.nothingWaits}</EmptyLine>
      ) : (
        <ul className="card divide-y overflow-hidden" {...LINE_KEYS}>
          {shown.map((block) => (
            <li key={block.key} data-home-block={block.key} className="py-2">
              <BlockTitle block={block} sessions={sessions} />
              {/* Under the title, past the session's icon. */}
              <ul className="@xl/pane:pl-7">
                {block.lines.map((line) => {
                  const open = opened.has(line.key);
                  const row = (
                    <Line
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
            </li>
          ))}
        </ul>
      )}
      {!loading && cap.button}
    </section>
  );
}

/** Whose lines follow: the session's icon and title, its link, and its terminal's when it has one. */
function BlockTitle({
  block,
  sessions,
}: {
  block: HomeBlock;
  sessions: ReadonlyMap<string, SessionCard>;
}) {
  const card = block.lines.find((l) => l.card)?.card;
  const from = card?.kind === 'dialog' ? card.dialog.session : card?.item.session;
  const check = block.lines.find((l) => l.check)?.check;
  const hosted = block.lines.find((l) => l.hosted)?.hosted;
  const own = block.lines.find((l) => l.todo)?.todo;
  const name = from
    ? sessionLabel(from).name
    : check
      ? displayTitle(check).name
      : hosted
        ? hostedTitle(hosted)
        : (own?.title ?? '');
  return (
    <div
      data-home-session=""
      className="flex min-w-0 items-center gap-2 px-4 pt-1 type-card-title sm:px-5"
    >
      <IconMark
        icon={(sessions.get(block.key) ?? check ?? hosted)?.icon ?? null}
        label={name}
        seed={block.key}
        size="sm"
        className="shrink-0"
      />
      {from ? (
        <Source session={from} />
      ) : check ? (
        <Link to="/s/$id" params={{ id: check.id }} className={TITLE_LINK}>
          {name}
        </Link>
      ) : hosted ? (
        <Link to="/sessions/{-$id}" params={{ id: hosted.id }} className={TITLE_LINK}>
          {name}
        </Link>
      ) : (
        own && (
          <Link to="/todo" search={{ item: own.key }} className={TITLE_LINK}>
            {name}
          </Link>
        )
      )}
    </div>
  );
}

const TITLE_LINK = 'min-w-0 truncate text-foreground no-underline hover:underline';
/** The same over its whole row, so a finger has all of it (44 px at least). */
const ROW_LINK = `${TITLE_LINK} after:absolute after:inset-0`;

/**
 * One line: what it waits for, since when, and its one action, which unfolds the card under it
 * (Answer, Details) or goes where it is answered (Open: the session; its checks).
 */
function Line({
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
  const action =
    card?.kind === 'item' && card.item.record.kind === 'action' ? HOME.details : HOME.answer;
  const word = open ? HOME.hide : action;
  const about = line.text ?? line.what;
  return (
    // In a narrow pane the words take the whole width, the age and the action under them. The
    // actions are quiet (no edge), so what waits is read before twenty buttons are.
    <div className="flex min-w-0 flex-1 items-center gap-x-3 gap-y-1 text-sm @max-md/pane:flex-wrap">
      <p
        className="line-clamp-2 min-w-0 flex-1 text-muted-foreground @max-md/pane:basis-full"
        title={line.text ?? undefined}
      >
        <span className="text-waiting-ink">{line.what}</span>
        {line.text && !open && `: ${line.text}`}
      </p>
      <span className="shrink-0 text-right text-muted-foreground text-xs tabular-nums @max-md/pane:mr-auto">
        {line.at !== null && ago(line.at, now)}
      </span>
      {card ? (
        <Button
          size="sm"
          variant="ghost"
          className="min-w-18"
          aria-expanded={open}
          aria-label={HOME.actionOn(word, about)}
          onClick={onToggle}
        >
          {word}
        </Button>
      ) : check ? (
        <Button asChild size="sm" variant="ghost">
          <Link
            to="/s/$id"
            params={{ id: check.id }}
            hash="verified"
            aria-label={HOME.actionOn(OPEN_CHECKS, displayTitle(check).name)}
            className="text-foreground no-underline"
          >
            {OPEN_CHECKS}
          </Link>
        </Button>
      ) : line.todo ? (
        <Button asChild size="sm" variant="ghost" className="min-w-18">
          <Link
            to="/todo"
            search={{ item: line.todo.key }}
            aria-label={HOME.actionOn(HOME.details, line.todo.title)}
            className="text-foreground no-underline"
          >
            {HOME.details}
          </Link>
        </Button>
      ) : (
        hosted && (
          <Button asChild size="sm" variant="ghost" className="min-w-18">
            <Link
              to="/sessions/{-$id}"
              params={{ id: hosted.id }}
              aria-label={HOME.actionOn(HOME.open, hostedTitle(hosted))}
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

/** A short list beside what waits: its heading with a count, its rows, Show all. */
function Beside({
  title,
  name,
  children,
}: {
  title: string;
  /** How the block is found (`data-home-working`, `data-home-stopped`). */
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
      className="grid min-w-0 gap-2"
    >
      <h2 id={headingId} className="flex items-center gap-2 px-1 type-section">
        {title}
        <span className="font-normal text-muted-foreground">{children.length}</span>
      </h2>
      <ul className="card divide-y overflow-hidden" {...NOW_KEYS}>
        {children.slice(0, cap.shown)}
      </ul>
      {cap.button}
    </section>
  );
}

/** One session of such a list: its icon, its title as the link to it, and a line under it. */
function BesideRow({
  icon,
  seed,
  name,
  to,
  line,
}: {
  icon: SessionCard['icon'];
  seed: string;
  name: string;
  /** Its terminal on this page, or its session's page when Vitrine does not run it. */
  to: { hosted: string } | { session: string };
  line: ReactNode;
}) {
  return (
    <li
      data-home-now=""
      className="relative flex min-w-0 items-start gap-2 px-4 py-2.5 pointer-coarse:min-h-11"
    >
      <IconMark icon={icon ?? null} label={name} seed={seed} size="sm" className="shrink-0" />
      <div className="grid min-w-0 flex-1 gap-0.5 text-sm">
        {'hosted' in to ? (
          <Link to="/sessions/{-$id}" params={{ id: to.hosted }} className={ROW_LINK}>
            {name}
          </Link>
        ) : (
          <Link to="/s/$id" params={{ id: to.session }} className={ROW_LINK}>
            {name}
          </Link>
        )}
        <p className="line-clamp-2 text-muted-foreground text-xs">{line}</p>
      </div>
    </li>
  );
}

/** What works now, wherever it runs: each with what it does, as its row in the list says it. */
function WorkingNow({
  sessions,
  hosted,
}: {
  sessions: readonly SessionCard[];
  hosted: readonly HostedSession[];
}) {
  const data = useNowData();
  const run = new Map(
    hosted.flatMap((h) =>
      h.state === 'running' && h.claudeSessionId ? [[h.claudeSessionId, h.id] as const] : [],
    ),
  );
  return (
    <Beside title={HOME.workingNow} name="working">
      {sessions.map((s) => {
        const id = run.get(s.id);
        return (
          <BesideRow
            key={s.id}
            icon={s.icon}
            seed={s.id}
            name={displayTitle(s).name}
            to={id ? { hosted: id } : { session: s.id }}
            line={doingFrom(data, s.id).words ?? s.project ?? STATUS_LABEL.busy}
          />
        );
      })}
    </Beside>
  );
}

/** Sessions that stopped with an error in the last day, and wake-ups due or held. */
function StoppedOrDue({ lines, now }: { lines: readonly HomeLine[]; now: number }) {
  return (
    <Beside title={HOME.stoppedOrDue} name="stopped">
      {lines.flatMap(({ key, session, hosted, what, text, at }) =>
        hosted
          ? [
              <BesideRow
                key={key}
                icon={hosted.icon}
                seed={session}
                name={hostedTitle(hosted)}
                to={{ hosted: hosted.id }}
                line={[text ? `${what}: ${text}` : what, at !== null ? ago(at, now) : null]
                  .filter(Boolean)
                  .join(' · ')}
              />,
            ]
          : [],
      )}
    </Beside>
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
          <span className="font-normal text-muted-foreground">{HOME.countFrom(count, from)}</span>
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
