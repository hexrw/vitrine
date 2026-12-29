import type {
  ActivityResponse,
  Item,
  LinkedPullRequest,
  LinkedWorkItem,
  SessionSection,
  WorkRecord,
} from '@shared/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  GalleryHorizontal,
  LayoutGrid,
  Move,
} from 'lucide-react';
import { lazy, type ReactNode, Suspense, useEffect, useReducer, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ApiError } from '@/api/client';
import { useMoveItem, useReorderItems } from '@/api/item-mutations';
import { usePatchSession } from '@/api/mutations';
import {
  decisionsQuery,
  diffQuery,
  planQuery,
  reportQuery,
  sessionUsageQuery,
} from '@/api/page-queries';
import { settingsQuery } from '@/api/queries';
import { sessionSuggestionsQuery } from '@/api/suggestions';
import { Phrase } from '@/components/empty-state';
import { KindCounts } from '@/components/kind-counts';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { PartBoundary } from '@/features/errors/error-host';
import { toastFailure } from '@/features/errors/toast-failure';
import { holdPlace } from '@/hooks/page-scroll';
import { useNow } from '@/hooks/use-now';
import { readStored, writeStored } from '@/hooks/use-stored';
import { loadActivityPanel, loadArrange, loadMarkdown } from '@/lazy';
import { slugify } from '@/lib/anchors';
import { ago } from '@/lib/format';
import { EVIDENCE } from '@/lib/glossary';
import { CHAT } from '@/lib/glossary-chat';
import { VERIFIED } from '@/lib/glossary-checks';
import { ERRORS } from '@/lib/glossary-errors';
import { IMPROVE } from '@/lib/glossary-improvements';
import { SECTIONS } from '@/lib/glossary-sections';
import { INDEX, STORY } from '@/lib/glossary-story';
import { sessionSuggestions } from '@/lib/improvements';
import { countItems, groupCounts } from '@/lib/kinds';
import { stepId } from '@/lib/reorder';
import {
  type ActivityRow,
  type EvidenceRow,
  type KindFilter as Filter,
  type InsightRow,
  type InsightSources,
  indexFact,
  parseRowMemory,
  rememberRows,
  rowForTarget,
  type SessionRow,
  sessionRows,
} from '@/lib/rows';
import { KIND_ORDER } from '@/lib/sections';
import { storyOf } from '@/lib/story';
import { activitySummary } from '@/lib/timeline';
import { cn } from '@/lib/utils';
import { verifiedView } from '@/lib/verified';
import { useWidth } from '../terminal/activity-dock';
import { ActivityPanel } from './activity-panel';
import { ItemChip, isChip, Strip, warmThumbnails } from './evidence-strip';
import { ExhibitContext, type OrderTools } from './exhibit-context';
import { Wall } from './exhibit-hall';
import { ChangesBody } from './insights/changes-row';
import { LinksBody } from './insights/links-row';
import { PlanBar, PlanBody } from './insights/plan-row';
import { ReportBody } from './insights/report-row';
import { UsageBody } from './insights/usage-row';
import { YouDidBody } from './insights/you-did-row';
import { ItemViewer } from './item-viewer';
import { KindFilter } from './kind-filter';
import { Lightbox, type Shot } from './lightbox';
import { ProjectSectionBlock } from './project-section-block';
import { DecisionList, RecordList } from './record-list';
import { ROW_BODY, ROW_TRIGGER } from './row-look';
import type { SessionTodo } from './session-todo';
import { StoryQuestion, StoryView } from './story-view';
import { SuggestionsBlock } from './suggestions-block';
import { VerifiedBlock } from './verified-block';

const MEMORY = 'vitrine.rows';

/** An entry of the index beside the story: its block, by name, with what it holds. */
interface IndexEntry {
  value: string;
  label: string;
  /** What it holds, in one number; null when nothing helps. */
  count: string | null;
  /** All it holds, when that is more than the number: the entry's tooltip. */
  about?: string;
  /** The row or block it shows, opened when picked; null for a list of several. */
  anchor: string | null;
  render: () => ReactNode;
}

/** Work rows with an entry of their own in the index; the rest are listed under Work. */
const OWN_KINDS: ReadonlySet<string> = new Set(['human', 'changes', 'links', 'usage']);
const ownEntry = (row: SessionRow): row is InsightRow | ActivityRow =>
  row.type === 'activity' || (row.type === 'insight' && OWN_KINDS.has(row.kind));

/**
 * The room (px) from which the index stands beside the column: a pane of 1,100 px less its
 * padding.
 */
const INDEX_BESIDE = 1076;

/** Entries an address names by their own name (/s/<id>#evidence). */
const PLAIN_ENTRIES: readonly string[] = ['story', 'evidence', 'work', 'conversation'];

const Arrange = lazy(loadArrange);
const LiveActivity = lazy(loadActivityPanel);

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

/**
 * Scrolls a row to the top of the window, below the bar, and puts the focus on its header; or a
 * thing inside it, once it is there. It stays there while the page still loads (holdPlace);
 * returns what ends that.
 */
function revealRow(key: string, focus: string | null): () => void {
  const row = () => document.getElementById(key);
  const inside = () => (focus ? (row()?.querySelector<HTMLElement>(focus) ?? null) : null);
  const end = holdPlace(() => {
    const thing = inside();
    if (thing) thing.scrollIntoView({ block: 'center', inline: 'nearest' });
    else row()?.scrollIntoView({ block: 'start' });
  });
  const target = inside();
  if (target) {
    const control = target.matches('figure')
      ? (target.querySelector<HTMLElement>('button, a') ?? target)
      : target;
    control.focus({ preventScroll: true });
  } else {
    row()?.querySelector<HTMLElement>('[data-row-trigger]')?.focus({ preventScroll: true });
  }
  return end;
}

function setHash(key: string | null) {
  const url = key ? `#${key}` : window.location.pathname + window.location.search;
  window.history.replaceState(window.history.state, '', url);
}

const rank = (item: Item) => {
  const i = KIND_ORDER.indexOf(item.kind);
  return i < 0 ? KIND_ORDER.length : i;
};

/** A row's header: open or close it; when open, its own controls (strip or grid, arrange). */
function RowHeader({
  row,
  open,
  grid,
  arranging,
  onGrid,
  onArrange,
  onWarm,
}: {
  row: SessionRow;
  open: boolean;
  grid: boolean;
  arranging: boolean;
  onGrid: (grid: boolean) => void;
  onArrange: (arrange: boolean) => void;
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
          <span className="inline-flex shrink-0 items-center gap-1 font-semibold text-link text-xs">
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
      <>
        {row.type === 'insight' && row.progress && (
          <PlanBar progress={row.progress} className="w-14 shrink-0 sm:w-24" />
        )}
        <span
          className={cn(
            'ml-auto min-w-0 truncate text-xs',
            row.type !== 'activity' && row.attention ? 'text-waiting-ink' : 'text-muted-foreground',
          )}
        >
          {row.summary}
        </span>
      </>
    );
  }
  const count = row.type === 'activity' ? null : row.count;
  const viewLabel = grid ? 'Show as a strip' : 'Show the whole grid';
  return (
    <div className="flex min-h-(--group-row-h) items-center gap-1 has-[>button]:pr-1.5">
      <h3 className="min-w-0 flex-1">
        <CollapsibleTrigger
          data-row-trigger=""
          onPointerEnter={onWarm}
          onFocus={onWarm}
          className={ROW_TRIGGER}
        >
          <ChevronRight
            aria-hidden="true"
            className="size-3 shrink-0 text-muted-foreground group-aria-expanded/row:rotate-90"
          />
          <span className="min-w-0 truncate type-section">{row.label}</span>
          {count !== null && (
            <span className="fact shrink-0">
              {count}
              <span className="sr-only">{count === 1 ? ' item' : ' items'}</span>
            </span>
          )}
          {detail}
        </CollapsibleTrigger>
      </h3>
      {open && row.type === 'evidence' && row.count > 1 && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant={arranging ? 'secondary' : 'ghost'}
              size="icon-sm"
              data-arrange-toggle=""
              aria-label={arranging ? 'Done arranging' : 'Arrange: drag to reorder'}
              aria-pressed={arranging}
              onPointerEnter={() => void loadArrange()}
              onFocus={() => void loadArrange()}
              onClick={() => onArrange(!arranging)}
              className="shrink-0 text-muted-foreground"
            >
              <Move aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            {arranging ? 'Done arranging' : 'Arrange: drag to reorder'}
          </TooltipContent>
        </Tooltip>
      )}
      {open && row.type === 'evidence' && !arranging && (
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

/**
 * An evidence row opened: its exhibits as a strip (or the whole grid); a Before beside its
 * After, a shot's widths beside each other.
 */
function EvidenceBody({ row, grid }: { row: EvidenceRow; grid: boolean }) {
  const pair = row.parts.length > 1;
  return (
    <div className={cn('grid gap-x-8 gap-y-5', pair && 'lg:grid-cols-2')}>
      {row.parts.map((part) =>
        part.items.length === 0 ? null : (
          <div key={part.label} className="wall-host min-w-0">
            {pair && (
              <h4 className="mb-2 font-semibold text-muted-foreground text-sm">{part.label}</h4>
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

function InsightBody({
  row,
  sessionId,
  commits,
  records,
  activity,
  workItems,
  pullRequests,
}: {
  row: InsightRow;
  sessionId: string;
  commits: number;
  records: readonly WorkRecord[];
  activity: ActivityResponse | undefined;
  workItems: readonly LinkedWorkItem[];
  pullRequests: readonly LinkedPullRequest[];
}) {
  switch (row.kind) {
    case 'prompt':
      return (
        <p className="max-w-[80ch] whitespace-pre-line break-words text-base">
          {activity?.facts?.firstPrompt ?? ''}
        </p>
      );
    case 'links':
      return <LinksBody workItems={workItems} pullRequests={pullRequests} />;
    case 'report':
      return <ReportBody sessionId={sessionId} />;
    case 'plan':
      return <PlanBody sessionId={sessionId} />;
    case 'human':
      return <YouDidBody sessionId={sessionId} humans={row.records} records={records} />;
    case 'changes':
      return <ChangesBody sessionId={sessionId} commits={commits} />;
    case 'usage':
      return <UsageBody sessionId={sessionId} />;
  }
}

/**
 * A session's Overview below its title: the answer block (`top`), then the story of what it did
 * with an index beside it (docs/web.md, "The index"). Picking an entry of the index shows that
 * block in the story's place: Evidence (a row per section of evidence), Verified, each project
 * section, Your decisions, Changes, Tickets and pull requests, Usage, the activity, Suggestions,
 * the Conversation, and Work (the first prompt, the report, the plan and each kind of record). A
 * row opens to its content; what was open is remembered per session, and a link to a row, or to
 * an item, record or decision inside one, picks its entry and opens it. Collapsed rows fetch
 * nothing; the pointer coming to a row starts its loading.
 */
export function SessionRows({
  sessionId,
  cwd = null,
  items: pageItems,
  records,
  checksLinked = false,
  workItems,
  pullRequests,
  activity,
  insights,
  seenAt,
  coverId,
  sections = [],
  top = null,
  conversation = null,
  todo = null,
}: {
  sessionId: string;
  /** The session's folder: the tool calls show paths inside it from there. */
  cwd?: string | null;
  items: readonly Item[];
  records: readonly WorkRecord[];
  /** Whether its checks could name the criteria they meet (SessionWork.checksLinked). */
  checksLinked?: boolean;
  /** The session's tickets and pull requests: the one list every count on the page comes from. */
  workItems: readonly LinkedWorkItem[];
  pullRequests: readonly LinkedPullRequest[];
  activity: ActivityResponse | undefined;
  insights: InsightSources;
  /** When the owner last opened the page before now; null when never. */
  seenAt: number | null;
  /** The item the owner chose as the session's picture; null for automatic. */
  coverId: number | null;
  /** Its project's sections that apply to it, each a block of its own beside Verified. */
  sections?: readonly SessionSection[];
  /** What comes first (the answer block): inside the exhibits' context, so its proof opens. */
  top?: ReactNode;
  /** The transcript as a conversation: an entry of the index. */
  conversation?: ReactNode;
  /**
   * What it asks of the owner, as To do has it: the Work list's action items and questions and the
   * story's open questions act on it.
   */
  todo?: SessionTodo | null;
}) {
  const queryClient = useQueryClient();
  // The Suggestions block's own queries, to know whether the index offers it.
  const improvementsOn = useQuery(settingsQuery).data?.settings?.improvements !== false;
  const suggested = useQuery({
    ...sessionSuggestionsQuery(sessionId),
    enabled: improvementsOn,
  }).data;
  const suggestionCount = improvementsOn
    ? sessionSuggestions(suggested?.suggestions ?? [], sessionId).entries.length
    : 0;
  const [chosen, setChosen] = useState<Filter>('all');
  // Items in a project section show in its block, not among the evidence.
  const inSection = new Set(sections.flatMap((s) => s.itemIds));
  const allItems = pageItems;
  const items = allItems.filter((i) => !inSection.has(i.id));
  const groups = groupCounts(countItems(items));
  // A filter whose kind is gone (removed, or moved) falls back to everything.
  const filter: Filter = groups.some((g) => g.key === chosen) ? chosen : 'all';
  const summary = activity
    ? activitySummary(activity, { pullRequests: pullRequests.length })
    : null;
  const commits = activity?.commits.length ?? 0;
  const sources = {
    items,
    records,
    insights,
    activity: summary ? { summary } : null,
    seenAt,
  };
  const rows = sessionRows({ ...sources, filter });
  const everyRow = filter === 'all' ? rows : sessionRows(sources);
  const evidence = rows.filter((r): r is EvidenceRow => r.type === 'evidence');
  const work = rows.filter((r) => r.type !== 'evidence');
  // The Verified block's anchor, unless a section of evidence already has it.
  const verifiedKey = everyRow.some((r) => r.key === 'verified' || r.aliases.includes('verified'))
    ? 'verified-checks'
    : 'verified';
  // Each project section's anchor: its title, made unique among the rows'.
  const taken = new Set([verifiedKey, ...everyRow.flatMap((r) => [r.key, ...r.aliases])]);
  const sectionKeys = sections.map((section) => {
    const base = slugify(section.title);
    let key = taken.has(base) ? `${base}-section` : base;
    for (let n = 2; taken.has(key); n++) key = `${base}-section-${n}`;
    taken.add(key);
    return key;
  });
  // The Suggestions block's anchor, after the sections'.
  const suggestionsKey = taken.has('suggestions') ? 'suggestions-block' : 'suggestions';
  const isCheck = (anchor: string) => {
    const id = /^record-(.+)$/.exec(anchor)?.[1];
    return !!id && records.some((r) => r.id === id && r.kind === 'verification');
  };

  const [state, setState] = useState<OpenState>(() => {
    const memory = readMemory(sessionId);
    const hash = hashOf();
    const named =
      hash === verifiedKey || isCheck(hash) || sectionKeys.includes(hash)
        ? sectionKeys.includes(hash)
          ? hash
          : verifiedKey
        : rowForTarget(everyRow, hash)?.row.key;
    return named && !memory.open.includes(named)
      ? { ...memory, open: [...memory.open, named] }
      : memory;
  });
  const [arranging, setArranging] = useState<string | null>(null);
  const [paneRef, paneWidth] = useWidth<HTMLDivElement>();
  const beside = paneWidth >= INDEX_BESIDE;
  // The index beside the story: which entry shows in its place (the story unless one is picked).
  const [pick, setPick] = useState<string>('story');
  /** The index's entry that holds a row or block, by its anchor. */
  const entryOf = (key: string): string => {
    if (key === verifiedKey) return 'verification';
    if (sectionKeys.includes(key)) return `section-${key}`;
    if (key === suggestionsKey) return 'suggestions';
    const row = everyRow.find((r) => r.key === key);
    if (!row) return 'story';
    if (row.type === 'evidence') return 'evidence';
    return ownEntry(row) ? `row-${row.key}` : 'work';
  };
  const update = (next: OpenState) => {
    setState(next);
    writeMemory(sessionId, next);
  };
  const setOpen = (key: string, open: boolean) => {
    const list = state.open.filter((k) => k !== key);
    update({ ...state, open: open ? [...list, key] : list });
    if (open) setHash(key);
    else {
      if (hashOf() === key) setHash(null);
      if (arranging === key) setArranging(null);
    }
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

  // A link to a row (/s/<id>#<row>, the old section links too), or to an item, record or
  // decision inside one, opens it and scrolls to it: on arrival (waiting for rows that arrive
  // later, the activity) and when the hash changes.
  const arrived = useRef(false);
  const endHold = useRef(() => {});
  useEffect(() => () => endHold.current(), []);
  const [hash, setHashState] = useState(hashOf);
  // The same row asked for again: the index changes the address without an event, so the hash kept
  // here may already be the one that comes.
  const [, askAgain] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const onHash = () => {
      arrived.current = false;
      setHashState(hashOf());
      askAgain();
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
    const check = isCheck(hash);
    const found =
      sectionKeys.includes(hash) || hash === suggestionsKey
        ? { row: { key: hash }, focus: null }
        : hash === verifiedKey || check
          ? { row: { key: verifiedKey }, focus: check ? `[data-record="${hash.slice(7)}"]` : null }
          : rowForTarget(everyRow, hash);
    if (!found) {
      // An entry of the index by its own name: #evidence, #work, #conversation.
      if (PLAIN_ENTRIES.includes(hash)) {
        arrived.current = true;
        setPick(hash);
      }
      return;
    }
    arrived.current = true;
    const { row, focus } = found;
    setPick(entryOf(row.key));
    if (!state.open.includes(row.key)) update({ ...state, open: [...state.open, row.key] });
    // The row's content may load first (a report, the decisions): look a few frames later too.
    let tries = 0;
    const reveal = () => {
      const el = document.getElementById(row.key);
      const target = focus ? el?.querySelector(focus) : el;
      if (target || tries++ > 40) {
        endHold.current();
        endHold.current = revealRow(row.key, focus);
      } else requestAnimationFrame(reveal);
    };
    requestAnimationFrame(() => requestAnimationFrame(reveal));
  });

  // The lightbox steps through every screenshot on the page, in order: the project sections'
  // first, then the evidence rows'.
  const byId = new Map(allItems.map((i) => [i.id, i]));
  // What the session did, in time order (lib/story.ts), from what the page already has.
  const story = storyOf({
    firstPrompt:
      activity?.facts?.firstPrompt && activity.facts.firstPromptAt !== null
        ? { text: activity.facts.firstPrompt, at: activity.facts.firstPromptAt }
        : null,
    records,
    items: allItems,
    commits: activity?.commits ?? [],
    pullRequests: (activity?.timeline ?? [])
      .filter((t) => t.kind === 'pr')
      .map((t) => ({ at: t.at, title: t.text, url: t.ref })),
    sections,
  });
  const shots: Shot[] = [
    ...sections.flatMap((section) =>
      section.itemIds.flatMap((id) => {
        const item = byId.get(id);
        return item?.kind === 'image' ? [{ item, section: section.title }] : [];
      }),
    ),
    ...everyRow.flatMap((r) =>
      r.type === 'evidence'
        ? r.parts.flatMap((p) =>
            p.items.filter((i) => i.kind === 'image').map((item) => ({ item, section: p.label })),
          )
        : [],
    ),
  ];
  const [shot, setShot] = useState({ index: 0, open: false });
  const [viewing, setViewing] = useState<number | null>(null);
  const openShot = (id: number) => {
    const index = shots.findIndex((s) => s.item.id === id);
    if (index >= 0) setShot({ index, open: true });
  };

  // Reordering: the owner's order is the server's list; an item moves among those shown with
  // it (its section and kind), since sections show pictures first.
  const reorder = useReorderItems(sessionId);
  const move = useMoveItem(sessionId);
  const patch = usePatchSession(sessionId);
  const allIds = allItems.map((i) => i.id);
  const runOf = (item: Item) => {
    const section = item.section?.trim() || null;
    return allItems
      .filter((i) => (i.section?.trim() || null) === section && rank(i) === rank(item))
      .map((i) => i.id);
  };
  const saveOrder = (itemIds: number[]) =>
    reorder.mutate(itemIds, {
      onError: (error) => {
        if (error instanceof ApiError && error.status === 409) {
          toast('The items changed while you moved one', {
            description: 'The page shows the current order now. Try the move again.',
          });
        } else {
          toastFailure('Could not save the order', error);
        }
      },
    });
  const order: OrderTools = {
    canStep: (itemId, by) => {
      const item = byId.get(itemId);
      return item ? stepId(allIds, runOf(item), itemId, by) !== null : false;
    },
    step: (itemId, by) => {
      const item = byId.get(itemId);
      const next = item ? stepId(allIds, runOf(item), itemId, by) : null;
      if (next) saveOrder(next);
    },
    moveTo: (itemId, section) =>
      move.mutate(
        { itemId, section },
        {
          onSuccess: () =>
            toast.success(section ? `Moved to ${section}` : 'Moved out of its section'),
          onError: (error) => toastFailure('Could not move it', error),
        },
      ),
    coverId,
    setCover: (itemId) =>
      patch.mutate(
        { coverItemId: itemId },
        {
          onSuccess: () =>
            toast.success(
              itemId === null ? 'The board picks the picture again' : 'Set as the cover',
            ),
          onError: (error) => toastFailure('Could not change the cover', error),
        },
      ),
  };

  const context = {
    // The project's own sections are places an item can be moved to, even while empty.
    sections: [
      ...new Set([
        ...sections.filter((s) => s.enabled && !s.removed).map((s) => s.title),
        ...allItems.flatMap((i) => (i.section?.trim() ? [i.section.trim()] : [])),
      ]),
    ],
    openShot,
    openItem: (id: number) => {
      if (byId.get(id)?.kind === 'image') openShot(id);
      else setViewing(id);
    },
    order,
  };

  // As the pointer comes to a row, what it shows starts loading, so opening it shows it.
  const warmed = useRef(new Set<string>());
  const warm = (row: SessionRow) => () => {
    if (warmed.current.has(row.key)) return;
    warmed.current.add(row.key);
    if (row.type === 'evidence') warmThumbnails(row.shown);
    if (row.type !== 'insight') return;
    const prefetches: Record<InsightRow['kind'], () => unknown> = {
      prompt: () => undefined,
      links: () => undefined,
      report: () => {
        void loadMarkdown();
        return queryClient.prefetchQuery(reportQuery(sessionId));
      },
      plan: () => queryClient.prefetchQuery(planQuery(sessionId)),
      human: () => queryClient.prefetchQuery(decisionsQuery(sessionId)),
      changes: () => queryClient.prefetchQuery(diffQuery(sessionId, commits)),
      usage: () => queryClient.prefetchQuery(sessionUsageQuery(sessionId)),
    };
    void prefetches[row.kind]();
  };

  const renderRow = (row: SessionRow) => {
    const open = state.open.includes(row.key);
    const grid = state.grid.includes(row.key);
    const arrange = arranging === row.key;
    return (
      <Collapsible
        key={row.key}
        open={open}
        onOpenChange={(next) => setOpen(row.key, next)}
        asChild
      >
        <section
          id={row.key}
          data-row={row.key}
          aria-label={row.label}
          className="grouped-rows scroll-mt-20"
        >
          <RowHeader
            row={row}
            open={open}
            grid={grid}
            arranging={arrange}
            onGrid={(g) => setGrid(row.key, g)}
            onArrange={(a) => setArranging(a ? row.key : null)}
            onWarm={warm(row)}
          />
          <CollapsibleContent className={ROW_BODY}>
            {row.type === 'evidence' ? (
              arrange ? (
                <Suspense fallback={<EvidenceBody row={row} grid={grid} />}>
                  <Arrange
                    row={row}
                    allIds={allIds}
                    onReorder={saveOrder}
                    onDone={() => setArranging(null)}
                  />
                </Suspense>
              ) : (
                <EvidenceBody row={row} grid={grid} />
              )
            ) : row.type === 'records' && row.key === 'decisions' ? (
              <DecisionList records={row.records} all={{ records, checksLinked }} items={byId} />
            ) : row.type === 'records' ? (
              <RecordList
                records={row.records}
                all={{ records, checksLinked }}
                items={byId}
                todo={todo}
              />
            ) : row.type === 'insight' ? (
              <InsightBody
                row={row}
                sessionId={sessionId}
                commits={commits}
                records={records}
                activity={activity}
                workItems={workItems}
                pullRequests={pullRequests}
              />
            ) : activity ? (
              <div className="grid gap-6">
                {/* The tool calls as they happen, and the browser's part (loads on demand). */}
                <PartBoundary name={ERRORS.parts.activity} resetKey={sessionId}>
                  <Suspense fallback={null}>
                    <LiveActivity sessionId={sessionId} cwd={cwd} layout="page" />
                  </Suspense>
                </PartBoundary>
                <ActivityPanel activity={activity} pullRequests={pullRequests} />
              </div>
            ) : null}
          </CollapsibleContent>
        </section>
      </Collapsible>
    );
  };

  // One group, a row for each block; open, a row holds its block under a line.
  const list = 'grouped grouped-rows min-w-0';

  const evidenceBlock = (
    <>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 pl-(--group-pad)">
        <h2 className="type-section">
          {EVIDENCE}{' '}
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
      <div className={cn(list, 'mt-2')}>
        {evidence.length > 0 ? (
          evidence.map(renderRow)
        ) : (
          <p className="px-(--group-pad) py-3 text-muted-foreground">
            {items.length > 0 ? (
              'Nothing of this kind.'
            ) : allItems.length > 0 ? (
              SECTIONS.allInSections
            ) : (
              <>
                Nothing shown yet. Ask the session: <Phrase>show me this with vitrine</Phrase>.
              </>
            )}
          </p>
        )}
      </div>
    </>
  );
  // Each block of the page is an entry of the index; picking one shows it in the story's place.
  // Work rows with an entry of their own (Your decisions, Changes, Tickets and pull requests,
  // Usage, the activity) leave the rest under Work: the first prompt, the report, the plan and
  // the records by kind.
  const ownRows = work.filter(ownEntry);
  const restRows = work.filter((r) => !ownEntry(r));
  const view = verifiedView(records, activity?.checks ?? []);
  const entries: IndexEntry[] = [
    {
      value: 'story',
      label: STORY.title,
      count: story.length > 0 ? INDEX.steps(story.length) : null,
      anchor: null,
      render: () => (
        <StoryView
          steps={story}
          items={byId}
          control={(step) => <StoryQuestion step={step} todo={todo} />}
        />
      ),
    },
    {
      value: 'evidence',
      label: EVIDENCE,
      count: String(items.length),
      anchor: null,
      render: () => evidenceBlock,
    },
    ...(view
      ? [
          {
            value: 'verification',
            label: VERIFIED,
            count: String(view.rows.length + view.notChecked.length),
            anchor: verifiedKey,
            render: () => (
              <VerifiedBlock
                id={verifiedKey}
                sessionId={sessionId}
                records={records}
                items={byId}
                runs={activity?.checks ?? []}
                open={state.open.includes(verifiedKey)}
                onOpenChange={(open) => setOpen(verifiedKey, open)}
              />
            ),
          },
        ]
      : []),
    ...sections.map((section, i) => {
      const key = sectionKeys[i] ?? section.id;
      return {
        value: `section-${key}`,
        label: section.title,
        count: section.itemIds.length > 0 ? String(section.itemIds.length) : null,
        anchor: key,
        render: () => (
          <ProjectSectionBlock
            id={key}
            section={section}
            items={byId}
            open={state.open.includes(key)}
            onOpenChange={(open) => setOpen(key, open)}
          />
        ),
      };
    }),
    ...ownRows.map((row) => ({
      value: `row-${row.key}`,
      label: row.label,
      count: indexFact(row),
      about: row.summary,
      anchor: row.key,
      render: () => <div className={list}>{renderRow(row)}</div>,
    })),
    ...(suggestionCount > 0
      ? [
          {
            value: 'suggestions',
            label: IMPROVE.block,
            count: String(suggestionCount),
            anchor: suggestionsKey,
            render: () => (
              <SuggestionsBlock
                id={suggestionsKey}
                sessionId={sessionId}
                open={state.open.includes(suggestionsKey)}
                onOpenChange={(open) => setOpen(suggestionsKey, open)}
              />
            ),
          },
        ]
      : []),
    ...(conversation
      ? [
          {
            value: 'conversation',
            label: CHAT.conversation,
            count: null,
            anchor: null,
            render: () => <div className="card card-pad">{conversation}</div>,
          },
        ]
      : []),
    ...(restRows.length > 0
      ? [
          {
            value: 'work',
            label: INDEX.work,
            count: String(restRows.length),
            anchor: null,
            render: () => <div className={list}>{restRows.map(renderRow)}</div>,
          },
        ]
      : []),
  ];
  // A picked entry that has gone (its block emptied) gives the place back to the story.
  const shown = entries.some((e) => e.value === pick) ? pick : 'story';
  const choose = (value: string) => {
    setPick(value);
    const entry = entries.find((e) => e.value === value);
    if (!entry) return;
    // The address names it, so a reload or a shared link comes back to it. An entry that is one
    // block opens it: closed, the page would hold one line and ask for a second click.
    if (entry.anchor) setOpen(entry.anchor, true);
    else setHash(value === 'story' ? null : value);
  };

  return (
    <ExhibitContext value={context}>
      {/* The room is the pane's: the tabs themselves are never wider than their column. */}
      <div ref={paneRef} />
      <Tabs
        orientation={beside ? 'vertical' : 'horizontal'}
        value={shown}
        onValueChange={choose}
        data-overview=""
        data-ground="grouped"
        // One column of 820 px, in the middle of the pane as the chat's; from INDEX_BESIDE the
        // index stands at its left, in the margin while that has the room, else it is a row of tabs
        // that scrolls inside itself, and the column never grows past the screen for a wide entry
        // (docs/web.md, "The index").
        className={cn(
          'mx-auto grid w-full items-start gap-x-6 gap-y-5',
          beside
            ? 'grid-cols-[minmax(12.5rem,1fr)_minmax(0,51.25rem)_minmax(0,1fr)]'
            : 'max-w-[51.25rem] grid-cols-[minmax(0,1fr)]',
        )}
      >
        <div className={cn('min-w-0', beside && 'col-start-2 row-start-1')}>{top}</div>
        <TabsList
          variant="line"
          aria-label={INDEX.label}
          data-overview-index={beside ? 'beside' : 'above'}
          className={cn(
            'w-full items-stretch',
            beside
              ? 'sticky top-[calc(var(--bar-h)+0.75rem)] col-start-1 row-span-2 row-start-1 h-fit max-w-[12.5rem] justify-self-end gap-0.5 p-0'
              : 'h-9! items-center justify-start gap-1 overflow-x-auto overscroll-x-contain p-0 [scrollbar-width:none] pointer-coarse:h-11!',
          )}
        >
          {entries.map((entry) => (
            <TabsTrigger
              key={entry.value}
              value={entry.value}
              data-entry={entry.value}
              title={entry.about ? `${entry.label}: ${entry.about}` : undefined}
              className={cn(
                // As a sidebar's: the chosen one is a filled row, with no bar at its edge. On a phone
                // it is 36 px in a strip of 44, all of which takes the touch.
                'h-8 flex-none gap-3 rounded-md px-3 text-muted-foreground after:hidden hover:bg-fill focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-[state=active]:bg-fill-strong! pointer-coarse:min-h-11 phone:min-h-9',
                beside && 'justify-between px-2.5',
              )}
            >
              <span className="truncate">{entry.label}</span>
              {entry.count && (
                <span className={cn('fact truncate', beside && 'ml-auto max-w-[45%]')}>
                  {entry.count}
                </span>
              )}
            </TabsTrigger>
          ))}
        </TabsList>
        {entries.map((entry) => (
          <TabsContent
            key={entry.value}
            value={entry.value}
            className={cn('min-w-0 [&>section]:mt-0', beside && 'col-start-2 row-start-2')}
          >
            {entry.render()}
          </TabsContent>
        ))}
      </Tabs>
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
