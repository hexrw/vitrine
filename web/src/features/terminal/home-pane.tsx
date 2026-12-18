// The Sessions page with no session open: one sentence, what needs the owner (To do's own rows and
// answer controls, so answering here is answering there) and the wall of pictures and videos made
// since the owner last looked, across sessions (docs/web.md, "The home pane"). Loaded on demand.
import type { Item, SessionCard } from '@shared/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { CheckCheck, LayoutGrid, ListChecks, Play } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import { boardQuery, daysQuery, sessionQuery, todoQuery } from '@/api/queries';
import { IconMark } from '@/components/icon-mark';
import { oneTabStop } from '@/components/one-tab-stop';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { WaitingDialogBox } from '@/features/answers/waiting-dialog';
import { CheckMark } from '@/features/board/entry-card';
import { toastFailure } from '@/features/errors/toast-failure';
import { useOfferActions } from '@/features/palette/page-actions';
import { ItemActions } from '@/features/session/item-actions';
import { ItemViewer } from '@/features/session/item-viewer';
import { Lightbox } from '@/features/session/lightbox';
import { Source, TodoRow } from '@/features/todo/todo-row';
import { focusNextTodo, useTodoChange, useTodoRun } from '@/features/todo/todo-run';
import { useNow } from '@/hooks/use-now';
import { readStored, writeStored } from '@/hooks/use-stored';
import { boardTally } from '@/lib/board';
import { fileUrl } from '@/lib/files';
import { stamp } from '@/lib/format';
import { HOME } from '@/lib/glossary-home';
import { TERMINAL } from '@/lib/glossary-terminal';
import {
  homeSentence,
  type NeedsCard,
  needsCards,
  newItems,
  nextSeen,
  parseSeen,
  SEEN_KEY,
  sinceOf,
  WALL_CAP,
  type WallTile,
  wallLayout,
  wallRange,
} from '@/lib/home';
import { displayTitle } from '@/lib/names';
import { cn } from '@/lib/utils';

/**
 * The cards and the wall's tiles are one Tab stop: the arrows, Home and End move through them in
 * order (Needs you first, then the wall), Tab walks the controls of the one it is on, then leaves.
 * A card's first stop is its session's link and a tile's its picture, so Enter opens.
 */
const HOME_KEYS = oneTabStop({
  items: '[data-todo], [data-home-dialog], [data-home-tile]',
  keepTab: '[data-todo], [data-home-dialog], [data-home-tile]',
});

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

export default function HomePane() {
  const now = useNow();
  const { seen, markAll } = useSeenMark();
  const board = useQuery(boardQuery);
  const todo = useQuery(todoQuery('open'));
  const since = sinceOf(seen, now);
  const range = wallRange(since, now);
  const days = useQuery(daysQuery(range.from, range.to));
  const [shown, setShown] = useState(WALL_CAP);

  const cards = needsCards(todo.data);
  const items = newItems(days.data?.days ?? [], since);
  const wall = wallLayout(items, shown);
  const all = board.data?.sessions ?? [];
  const sessions = new Map(all.map((s): [string, SessionCard] => [s.id, s]));
  // Archived sessions are left out of the count, as on the board's line.
  const working = boardTally(all).working;
  const sentence = homeSentence(
    { needs: cards.length, working, images: wall.images, videos: wall.videos },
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
        <header className="grid gap-3">
          {/* The page's own heading is the Sessions page's (sr-only); this is its visible title. */}
          <p aria-hidden="true" className="font-semibold text-2xl leading-8">
            {HOME.title}
          </p>
          {loaded ? (
            <p
              data-home-sentence=""
              aria-live="polite"
              className="max-w-[70ch] text-muted-foreground"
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
            <Button size="sm" variant="ghost" asChild>
              <Link to="/" search={{}} className="no-underline">
                <LayoutGrid aria-hidden="true" />
                {HOME.everything}
              </Link>
            </Button>
          </div>
        </header>

        <div className="grid gap-8" {...HOME_KEYS}>
          {cards.length > 0 && <NeedsYou cards={cards} now={now} />}
          <Wall
            tiles={wall.tiles}
            count={items.length}
            from={wall.sessions}
            sessions={sessions}
            loading={days.data === undefined}
          />
        </div>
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

/** One card per question, dialog, held permission or action item, with To do's controls. */
function NeedsYou({ cards, now }: { cards: readonly NeedsCard[]; now: number }) {
  const headingId = useId();
  const ids = cards.flatMap((c) => (c.kind === 'item' ? [c.item.record.id] : []));
  // An item closed here leaves the list: the next one takes the focus, as on To do.
  const change = useTodoChange((gone) => focusNextTodo(ids, gone));
  const run = useTodoRun(change);
  return (
    <section aria-labelledby={headingId} className="grid gap-2">
      <h2 id={headingId} className="flex items-center gap-2 px-1 font-semibold text-sm">
        <span aria-hidden="true" className="size-2 rounded-full bg-waiting" />
        {HOME.needsYou}
        <span className="font-normal text-muted-foreground tabular-nums">{cards.length}</span>
      </h2>
      <ul className="divide-y overflow-hidden rounded-2xl border border-black/[0.06] bg-card dark:border-white/[0.08]">
        {cards.map((card) =>
          card.kind === 'item' ? (
            <TodoRow
              key={card.key}
              item={card.item}
              view="open"
              now={now}
              run={run}
              busy={change.busy === card.item.record.id}
              place="home"
            />
          ) : (
            <li
              key={card.key}
              data-home-dialog={card.dialog.session.id}
              className="grid gap-2 px-4 py-3.5 sm:px-5"
            >
              <p className="flex min-w-0 text-sm">
                <Source session={card.dialog.session} />
              </p>
              <WaitingDialogBox dialog={card.dialog} className="max-w-3xl" />
              <p className="text-muted-foreground text-sm">{HOME.dialogWaits}</p>
            </li>
          ),
        )}
      </ul>
    </section>
  );
}

/** The wall: the newest pictures and videos across sessions; a click opens one in the viewer. */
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
  const client = useQueryClient();
  // The image in the lightbox, kept after it closes so the focus goes back to its tile.
  const [image, setImage] = useState<Item | null>(null);
  const [imageOpen, setImageOpen] = useState(false);
  const [other, setOther] = useState<Item | null>(null);
  const shown = imageOpen ? image : other;

  const open = (tile: WallTile) =>
    client.fetchQuery(sessionQuery(tile.sessionId)).then(
      (data) => {
        const item = data.items.find((i) => i.id === tile.itemId);
        if (!item) return;
        if (item.kind === 'image') {
          setImage(item);
          setImageOpen(true);
        } else setOther(item);
      },
      (error: Error) => toastFailure(HOME.openFailed, error),
    );

  // From the viewer, the session's Overview.
  const toSession = shown ? (
    <Button variant="stage" size="sm" asChild>
      <Link to="/s/$id" params={{ id: shown.sessionId }} className="no-underline">
        <LayoutGrid aria-hidden="true" />
        <span className="max-sm:sr-only">{TERMINAL.openSessionPage}</span>
      </Link>
    </Button>
  ) : null;

  return (
    <section aria-labelledby={headingId} className="grid gap-3">
      <h2
        id={headingId}
        className="flex flex-wrap items-baseline gap-x-2 px-1 font-semibold text-sm"
      >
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
            <Tile
              key={tile.itemId}
              tile={tile}
              session={sessions.get(tile.sessionId)}
              onOpen={() => void open(tile)}
            />
          ))}
        </ul>
      )}
      <Lightbox
        shots={image ? [{ item: image, section: null }] : []}
        index={0}
        open={imageOpen}
        onIndexChange={() => {}}
        onClose={() => setImageOpen(false)}
        more={imageOpen ? toSession : null}
      />
      <ItemViewer item={other} onClose={() => setOther(null)} more={other ? toSession : null} />
    </section>
  );
}

/**
 * One picture or video: the picture opens it; under it the session's mark and title, its verdict
 * when it has one, and the item's title, with the item's own menu once its session has loaded
 * (on hover or focus, the session page's answer).
 */
function Tile({
  tile,
  session,
  onOpen,
}: {
  tile: WallTile;
  session: SessionCard | undefined;
  onOpen: () => void;
}) {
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
      <button
        type="button"
        data-shot={tile.itemId}
        aria-label={HOME.tile(title, name)}
        onClick={onOpen}
        className="press relative block aspect-video w-full overflow-hidden rounded-xl bg-muted outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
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
      </button>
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
