import type { ActivityResponse, Item, WorkRecord } from '@shared/types';
import {
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  GalleryHorizontal,
  LayoutGrid,
} from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Phrase } from '@/components/empty-state';
import { KindCounts } from '@/components/kind-counts';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useNow } from '@/hooks/use-now';
import { readStored, writeStored } from '@/hooks/use-stored';
import { ago } from '@/lib/format';
import { countItems, groupCounts } from '@/lib/kinds';
import {
  type EvidenceRow,
  type KindFilter as Filter,
  parseRowMemory,
  rememberRows,
  rowForAnchor,
  type SessionRow,
  sessionRows,
} from '@/lib/rows';
import { activitySummary } from '@/lib/timeline';
import { cn } from '@/lib/utils';
import { ActivityPanel } from './activity-panel';
import { ItemChip, isChip, Strip, warmThumbnails } from './evidence-strip';
import { ExhibitContext } from './exhibit-context';
import { Wall } from './exhibit-hall';
import { ItemViewer } from './item-viewer';
import { KindFilter } from './kind-filter';
import { Lightbox, type Shot } from './lightbox';
import { RecordList } from './record-list';

const MEMORY = 'vitrine.rows';

interface OpenState {
  open: string[];
  grid: string[];
}

function readMemory(session: string): OpenState {
  const memory = parseRowMemory(readStored(MEMORY))[session];
  return { open: memory?.open ?? [], grid: memory?.grid ?? [] };
}

function writeMemory(session: string, state: OpenState) {
  const all = parseRowMemory(readStored(MEMORY));
  writeStored(MEMORY, JSON.stringify(rememberRows(all, session, { ...state, at: Date.now() })));
}

const hashOf = () => {
  try {
    return decodeURIComponent(window.location.hash.slice(1));
  } catch {
    return '';
  }
};

/** Scrolls a row to the top of the window, below the bar, and puts the focus on its header. */
function revealRow(key: string) {
  const el = document.getElementById(key);
  if (!el) return;
  el.scrollIntoView({ block: 'start' });
  el.querySelector<HTMLElement>('[data-row-trigger]')?.focus({ preventScroll: true });
}

function setHash(key: string | null) {
  const url = key ? `#${key}` : window.location.pathname + window.location.search;
  window.history.replaceState(window.history.state, '', url);
}

/** A row's header: open or close it; when open, switch its exhibits between strip and grid. */
function RowHeader({
  row,
  open,
  grid,
  onGrid,
  onWarm,
}: {
  row: SessionRow;
  open: boolean;
  grid: boolean;
  onGrid: (grid: boolean) => void;
  onWarm: () => void;
}) {
  const now = useNow();
  let detail: ReactNode = null;
  if (row.type === 'evidence') {
    detail = (
      <>
        <KindCounts
          counts={countItems(row.shown)}
          className="flex-nowrap gap-x-2.5 text-muted-foreground text-xs max-sm:hidden"
        />
        {row.fresh > 0 && (
          <span className="inline-flex shrink-0 items-center gap-1 font-medium text-link text-xs">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />
            {row.fresh} new
          </span>
        )}
        <span className="ml-auto shrink-0 text-muted-foreground text-xs max-sm:hidden">
          {ago(row.newest, now)}
        </span>
      </>
    );
  } else {
    detail = (
      <span
        className={cn(
          'ml-auto min-w-0 truncate text-xs',
          row.type === 'records' && row.attention
            ? 'font-medium text-waiting-ink'
            : 'text-muted-foreground',
        )}
      >
        {row.summary}
      </span>
    );
  }
  const viewLabel = grid ? 'Show as a strip' : 'Show the whole grid';
  return (
    <div className="flex min-h-11 items-center gap-1 pr-2">
      <h3 className="min-w-0 flex-1">
        <CollapsibleTrigger
          data-row-trigger=""
          onPointerEnter={onWarm}
          onFocus={onWarm}
          className="group/row flex min-h-11 w-full min-w-0 items-center gap-3 rounded-xl py-1.5 pr-2 pl-3 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset"
        >
          <ChevronRight
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground transition-transform duration-[var(--duration-ui)] ease-spring group-aria-expanded/row:rotate-90"
          />
          <span className="min-w-0 truncate font-semibold text-[15px] tracking-[-0.01em]">
            {row.label}
          </span>
          {row.type !== 'activity' && (
            <span className="shrink-0 text-muted-foreground text-sm tabular-nums">
              {row.count}
              <span className="sr-only">{row.count === 1 ? ' item' : ' items'}</span>
            </span>
          )}
          {detail}
        </CollapsibleTrigger>
      </h3>
      {open && row.type === 'evidence' && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              data-view-toggle=""
              aria-label={viewLabel}
              aria-keyshortcuts="v"
              aria-pressed={grid}
              onClick={() => onGrid(!grid)}
              className="shrink-0 text-muted-foreground"
            >
              {grid ? <GalleryHorizontal aria-hidden="true" /> : <LayoutGrid aria-hidden="true" />}
            </Button>
          </TooltipTrigger>
          <TooltipContent>{viewLabel} (V)</TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}

/** Pictures and documents in a strip; links and files under it as one-line chips. */
function StripAndChips({ items, label }: { items: readonly Item[]; label: string }) {
  const tiles = items.filter((i) => !isChip(i));
  const chips = items.filter(isChip);
  return (
    <div className="grid gap-3">
      {tiles.length > 0 && <Strip items={tiles} label={label} />}
      {chips.length > 0 && (
        <ul aria-label={`${label}: links and files`} className="flex flex-wrap gap-2">
          {chips.map((item) => (
            <li key={item.id} className="min-w-0 max-w-full">
              <ItemChip item={item} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** An evidence row opened: its exhibits as a strip (or the whole grid); a Before beside its After. */
function EvidenceBody({ row, grid }: { row: EvidenceRow; grid: boolean }) {
  const pair = row.parts.length > 1;
  return (
    <div className={cn('grid gap-x-8 gap-y-5', pair && 'lg:grid-cols-2')}>
      {row.parts.map((part) =>
        part.items.length === 0 ? null : (
          <div key={part.label} className="wall-host min-w-0">
            {pair && (
              <h4 className="mb-2 font-medium text-muted-foreground text-sm">{part.label}</h4>
            )}
            {grid ? (
              <Wall items={part.items} />
            ) : (
              <StripAndChips items={part.items} label={part.label} />
            )}
          </div>
        ),
      )}
    </div>
  );
}

/**
 * Everything below a session's overview, collapsed: one row per section of
 * evidence, per kind of work record, and for the activity. A row opens to a
 * strip of uniform tiles that scrolls sideways, or the whole uniform grid;
 * what was open is remembered per session, and a link to a row opens it.
 * Collapsed rows fetch nothing.
 */
export function SessionRows({
  sessionId,
  items,
  records,
  activity,
  seenAt,
}: {
  sessionId: string;
  items: readonly Item[];
  records: readonly WorkRecord[];
  activity: ActivityResponse | undefined;
  /** When the owner last opened the page before now; null when never. */
  seenAt: number | null;
}) {
  const [chosen, setChosen] = useState<Filter>('all');
  const groups = groupCounts(countItems(items));
  // A filter whose kind is gone (removed, or moved) falls back to everything.
  const filter: Filter = groups.some((g) => g.key === chosen) ? chosen : 'all';
  const summary = activity ? activitySummary(activity) : null;
  const sources = { items, records, activity: summary ? { summary } : null, seenAt };
  const rows = sessionRows({ ...sources, filter });
  const everyRow = filter === 'all' ? rows : sessionRows(sources);
  const evidence = rows.filter((r): r is EvidenceRow => r.type === 'evidence');
  const work = rows.filter((r) => r.type !== 'evidence');

  const [state, setState] = useState<OpenState>(() => {
    const memory = readMemory(sessionId);
    const named = rowForAnchor(everyRow, hashOf());
    return named && !memory.open.includes(named.key)
      ? { ...memory, open: [...memory.open, named.key] }
      : memory;
  });
  const update = (next: OpenState) => {
    setState(next);
    writeMemory(sessionId, next);
  };
  const setOpen = (key: string, open: boolean) => {
    const list = state.open.filter((k) => k !== key);
    update({ ...state, open: open ? [...list, key] : list });
    if (open) setHash(key);
    else if (hashOf() === key) setHash(null);
  };
  const setGrid = (key: string, grid: boolean) => {
    const list = state.grid.filter((k) => k !== key);
    update({ ...state, grid: grid ? [...list, key] : list });
  };
  const allOpen = rows.length > 0 && rows.every((r) => state.open.includes(r.key));
  const toggleAll = () =>
    update({
      ...state,
      open: allOpen ? [] : [...new Set([...state.open, ...rows.map((r) => r.key)])],
    });

  // A link to a row (/s/<id>#<row>, the old section links too) opens it and scrolls to it,
  // on arrival (waiting for rows that arrive later, the activity) and when the hash changes.
  const arrived = useRef(false);
  const [hash, setHashState] = useState(hashOf);
  useEffect(() => {
    const onHash = () => {
      arrived.current = false;
      setHashState(hashOf());
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => {
    if (arrived.current) return;
    if (!hash) {
      arrived.current = true;
      return;
    }
    const named = rowForAnchor(everyRow, hash);
    if (!named) return;
    arrived.current = true;
    if (!state.open.includes(named.key)) update({ ...state, open: [...state.open, named.key] });
    requestAnimationFrame(() => requestAnimationFrame(() => revealRow(named.key)));
  });

  // The lightbox steps through every screenshot on the page, in row order.
  const shots: Shot[] = everyRow.flatMap((r) =>
    r.type === 'evidence'
      ? r.parts.flatMap((p) =>
          p.items.filter((i) => i.kind === 'image').map((item) => ({ item, section: p.label })),
        )
      : [],
  );
  const [shot, setShot] = useState({ index: 0, open: false });
  const [viewing, setViewing] = useState<number | null>(null);
  const byId = new Map(items.map((i) => [i.id, i]));
  const openShot = (id: number) => {
    const index = shots.findIndex((s) => s.item.id === id);
    if (index >= 0) setShot({ index, open: true });
  };
  const context = {
    sections: [...new Set(items.flatMap((i) => (i.section?.trim() ? [i.section.trim()] : [])))],
    openShot,
    openItem: (id: number) => {
      if (byId.get(id)?.kind === 'image') openShot(id);
      else setViewing(id);
    },
  };
  const warmed = useRef(new Set<string>());
  const warm = (row: SessionRow) => () => {
    if (row.type !== 'evidence' || warmed.current.has(row.key)) return;
    warmed.current.add(row.key);
    warmThumbnails(row.shown);
  };

  const renderRow = (row: SessionRow) => {
    const open = state.open.includes(row.key);
    const grid = state.grid.includes(row.key);
    return (
      <Collapsible
        key={row.key}
        open={open}
        onOpenChange={(next) => setOpen(row.key, next)}
        asChild
      >
        <section id={row.key} data-row={row.key} aria-label={row.label} className="scroll-mt-20">
          <RowHeader
            row={row}
            open={open}
            grid={grid}
            onGrid={(g) => setGrid(row.key, g)}
            onWarm={warm(row)}
          />
          <CollapsibleContent className="px-4 pt-1 pb-4 sm:pl-10">
            {row.type === 'evidence' ? (
              <EvidenceBody row={row} grid={grid} />
            ) : row.type === 'records' ? (
              <RecordList records={row.records} items={byId} />
            ) : activity ? (
              <ActivityPanel activity={activity} />
            ) : null}
          </CollapsibleContent>
        </section>
      </Collapsible>
    );
  };

  const list =
    'divide-y overflow-hidden rounded-2xl bg-card border border-black/[0.06] dark:border-white/[0.08]';

  return (
    <ExhibitContext value={context}>
      <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-3">
        <h2 className="font-semibold text-[15px] tracking-[-0.01em]">
          Evidence{' '}
          <span className="font-normal text-muted-foreground tabular-nums">{items.length}</span>
        </h2>
        {groups.length > 1 && (
          <div className="min-w-0 flex-1 max-sm:basis-full">
            <KindFilter total={items.length} groups={groups} value={filter} onChange={setChosen} />
          </div>
        )}
        {rows.length > 1 && (
          <Button
            variant="ghost"
            size="sm"
            data-expand-all=""
            aria-keyshortcuts="x"
            onClick={toggleAll}
            className="ml-auto text-muted-foreground"
          >
            {allOpen ? (
              <ChevronsDownUp aria-hidden="true" />
            ) : (
              <ChevronsUpDown aria-hidden="true" />
            )}
            {allOpen ? 'Collapse all' : 'Expand all'}
          </Button>
        )}
      </div>
      <div className={cn(list, 'mt-3')}>
        {evidence.length > 0 ? (
          evidence.map(renderRow)
        ) : (
          <p className="px-4 py-3.5 text-muted-foreground">
            {items.length > 0 ? (
              'Nothing of this kind.'
            ) : (
              <>
                Nothing shown yet. Ask the session: <Phrase>show me this with vitrine</Phrase>.
              </>
            )}
          </p>
        )}
      </div>
      {work.length > 0 && (
        <>
          <h2 className="mt-5 font-semibold text-[15px] tracking-[-0.01em]">Work</h2>
          {/* Claude's own task checklist and usage will be rows here once the server sends them. */}
          <div className={cn(list, 'mt-3')}>{work.map(renderRow)}</div>
        </>
      )}
      <Lightbox
        shots={shots}
        index={Math.min(shot.index, Math.max(0, shots.length - 1))}
        open={shot.open}
        onIndexChange={(index) => setShot({ index, open: true })}
        onClose={() => setShot((s) => ({ ...s, open: false }))}
      />
      <ItemViewer
        item={viewing !== null ? (byId.get(viewing) ?? null) : null}
        onClose={() => setViewing(null)}
      />
    </ExhibitContext>
  );
}
