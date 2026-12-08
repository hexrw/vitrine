// The Skills page: every Claude Code skill this machine's sessions load, grouped by where it
// comes from, with a summary over the list (how many from each place, what every session's
// listing costs, how many hints), and the chosen skill beside the list: what it says, where it
// lives, its files, and the sessions that used it. As on the Sessions page, the list and the
// skill sit side by side on a wide screen (the split is the owner's to drag) and one at a time on
// a phone; j and k move through the list, / filters it, o folds a group. A skill is turned off and
// on from its row or its page, and copied, moved or deleted from its page; deleted skills wait in
// the Trash (`/skills/trash`), which takes the skill's place beside the list.
import type { SkillSummary } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Library, SearchX } from 'lucide-react';
import { useDeferredValue, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { usePanelRef } from 'react-resizable-panels';
import { skillSearchQuery, skillsQuery } from '@/api/skills';
import { AppHeader, ConnectionBanner } from '@/components/app-header';
import { EmptyState } from '@/components/empty-state';
import { Button } from '@/components/ui/button';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { Skeleton } from '@/components/ui/skeleton';
import { useShortcuts } from '@/features/shortcuts/registry';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import { readStored, useStored, writeStored } from '@/hooks/use-stored';
import { SKILLS } from '@/lib/glossary-skills';
import {
  filterSkills,
  groupSkills,
  NO_SKILL_FILTERS,
  parseSkillView,
  queryWords,
  type SkillFilters,
  skillViewWord,
  sortSkills,
  stepSkill,
  visibleSkillIds,
} from '@/lib/skills-list';
import { cn } from '@/lib/utils';
import { pluginOf, useSkillSwitch } from './skill-actions';
import { SkillControls } from './skill-controls';
import { SkillDetail } from './skill-detail';
import { SkillList, skillLink } from './skill-list';
import { SkillOverview, SkillSummaryLine } from './skill-overview';
import { SkillTrash } from './skill-trash';

/** The Trash's place in the route: `/skills/trash`, beside the list like a skill. */
const TRASH = 'trash';

/** Where the list and the skill sit side by side (Tailwind's md). */
const WIDE = '(min-width: 48rem)';

function useWide(): boolean {
  return useSyncExternalStore(
    (change) => {
      const query = window.matchMedia(WIDE);
      query.addEventListener('change', change);
      return () => query.removeEventListener('change', change);
    },
    () => window.matchMedia(WIDE).matches,
  );
}

/** The list's width the owner dragged it to, in px (this browser). */
const LIST_WIDTH_KEY = 'vitrine.skills.listWidth';
const LIST_MIN = 280;
const listDefault = () => Math.round(Math.min(440, Math.max(300, window.innerWidth / 4)));

function storedListWidth(): number | null {
  const n = Number(readStored(LIST_WIDTH_KEY));
  return Number.isFinite(n) && n >= LIST_MIN && n <= 4000 ? Math.round(n) : null;
}

/** The query once typing has paused, for the search of the skills' text. */
function useSettled(value: string, ms = 250): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

export function SkillsPage({ id: param }: { id: string | null }) {
  useDocumentTitle(SKILLS.page);
  const navigate = useNavigate();
  const now = useNow();
  const list = useQuery(skillsQuery);
  const skills = list.data?.skills ?? [];
  const sources = list.data?.sources ?? [];
  const trashOpen = param === TRASH;
  /** The open skill's id; null while nothing, or the Trash, is open. */
  const id = trashOpen ? null : param;
  const paneOpen = param !== null;
  const current = id ? skills.find((s) => s.id === id) : undefined;
  const turn = useSkillSwitch(list.data);
  const quick = { onSwitch: turn, pluginOf: (s: SkillSummary) => pluginOf(list.data, s) };

  const [view, setView] = useStored('vitrine.skills.view', parseSkillView, skillViewWord);
  const query = useDeferredValue(view.filters.query);
  const settled = useSettled(view.filters.query.trim());
  const searching = queryWords(settled).length > 0;
  const text = useQuery({ ...skillSearchQuery(settled), enabled: searching });
  const hits = searching && text.data ? new Set(text.data.ids) : null;
  const filtered = filterSkills(skills, { ...view.filters, query }, hits);
  const sorted = sortSkills(filtered, view.order);
  const groups = groupSkills(sorted, view.group, sources, view.collapsed);
  const shownIds = visibleSkillIds(groups);
  const filterInput = useRef<HTMLInputElement>(null);

  const setFilters = (filters: SkillFilters) => setView({ ...view, filters });
  const toggleGroup = (key: string) =>
    setView({
      ...view,
      collapsed: view.collapsed.includes(key)
        ? view.collapsed.filter((k) => k !== key)
        : [...view.collapsed, key],
    });

  const go = (to: string | null, replace = false) =>
    void navigate({ to: '/skills/{-$id}', params: { id: to ?? undefined }, replace });
  /** Chooses a skill; from the list (or the filter), the focus moves along to its row. */
  const choose = (to: string, focusRow: boolean) => {
    go(to, true);
    if (focusRow) requestAnimationFrame(() => skillLink(to)?.focus());
  };
  const inList = () =>
    document.activeElement?.closest('[data-skill-link], [data-group-heading]') != null;
  // j and k follow the list as shown, from the row in focus, else the skill open.
  const step = (by: 1 | -1) => {
    const focused = document.activeElement?.getAttribute('data-skill-link') ?? null;
    const next = stepSkill(shownIds, focused ?? id, by);
    if (next) choose(next, inList());
  };
  // o: folds the group of the heading in focus, else the chosen skill's.
  const foldGroup = () => {
    if (view.group === 'none') return false;
    const heading = document.activeElement?.getAttribute('data-group-heading');
    const key = heading ?? current?.source ?? null;
    if (!key) return false;
    toggleGroup(key);
    if (!heading && current && !view.collapsed.includes(key)) {
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>(`[data-group-heading="${CSS.escape(key)}"]`)?.focus(),
      );
    }
  };
  /** From the filter back to the list: the chosen row, else the first one shown. */
  const backToList = () => {
    const target = (id && shownIds.includes(id) ? id : shownIds[0]) ?? null;
    if (target) skillLink(target)?.focus();
  };
  useShortcuts('skills', {
    'skills.next': () => step(1),
    'skills.prev': () => step(-1),
    'skills.search': () => {
      filterInput.current?.focus();
      filterInput.current?.select();
    },
    'skills.toggleGroup': foldGroup,
  });

  const wide = useWide();
  const listPanel = usePanelRef();
  const [listWidth] = useState(() => storedListWidth() ?? listDefault());
  const showHints = (on: boolean) => setFilters({ ...view.filters, hints: on });

  const nav = (
    <nav
      aria-label={SKILLS.list}
      className={cn(
        'flex h-full min-h-0 w-full flex-col rounded-2xl border border-black/[0.06] bg-card dark:border-white/[0.08]',
        paneOpen && 'max-md:hidden',
      )}
    >
      <h1 tabIndex={-1} className="sr-only">
        {SKILLS.page}
      </h1>
      {list.data && skills.length > 0 && (
        <SkillControls
          view={view}
          onView={setView}
          skills={skills}
          sources={sources}
          groupKeys={view.group === 'none' ? [] : groups.map((g) => g.key)}
          inputRef={filterInput}
          shown={filtered.length}
          matches={filtered.length > 0}
          searchingText={searching && text.isFetching}
          onSubmit={() => {
            const first = shownIds[0];
            if (first) choose(first, true);
          }}
          onLeave={backToList}
        />
      )}
      {/* Rows truncate to the list's width: it never scrolls sideways, at any width. */}
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-1.5 pb-1.5">
        {list.isPending ? (
          <div role="status" aria-label="Loading" className="grid gap-1 p-1">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-12 rounded-xl" />
            ))}
          </div>
        ) : list.error ? (
          <p role="alert" className="px-3 py-2 text-muted-foreground text-sm">
            {list.error.message}
          </p>
        ) : skills.length === 0 ? (
          <p className="px-3 py-3 text-muted-foreground text-sm">{SKILLS.noneBody}</p>
        ) : filtered.length === 0 ? (
          <div role="status" className="grid justify-items-start gap-2 px-3 py-3 text-sm">
            <p className="text-muted-foreground">{SKILLS.noMatch}</p>
            <Button
              variant="secondary"
              size="sm"
              className="pointer-coarse:h-11"
              onClick={() => setFilters(NO_SKILL_FILTERS)}
            >
              {SKILLS.clearFilters}
            </Button>
          </div>
        ) : (
          <SkillList
            groups={groups}
            selected={id}
            byOrder={view.order}
            now={now}
            onToggleGroup={toggleGroup}
            quick={quick}
          />
        )}
      </div>
    </nav>
  );

  const pane = (
    <section
      aria-label={
        trashOpen ? SKILLS.trashTitle : current ? SKILLS.pane(current.name) : SKILLS.overview
      }
      className={cn(
        'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-black/[0.06] bg-card dark:border-white/[0.08]',
        !paneOpen && 'max-md:hidden',
      )}
    >
      {trashOpen ? (
        <SkillTrash now={now} onBack={() => go(null)} onOpen={(to) => go(to)} />
      ) : id && current && list.data ? (
        <SkillDetail
          key={current.id}
          summary={current}
          data={list.data}
          now={now}
          onBack={() => go(null)}
          onOpen={(to) => go(to)}
        />
      ) : id && list.data ? (
        <EmptyState
          icon={SearchX}
          title={SKILLS.goneTitle}
          className="m-auto border-0 bg-transparent"
          action={
            <Button variant="outline" onClick={() => go(null)}>
              {SKILLS.back}
            </Button>
          }
        >
          <p>{SKILLS.goneBody}</p>
        </EmptyState>
      ) : list.data && skills.length > 0 ? (
        <SkillOverview
          data={list.data}
          hintsOn={view.filters.hints}
          onHints={showHints}
          onTrash={() => go(TRASH)}
        />
      ) : list.data ? (
        <EmptyState
          icon={Library}
          title={SKILLS.noneTitle}
          className="m-auto border-0 bg-transparent"
        >
          <p>{SKILLS.noneBody}</p>
        </EmptyState>
      ) : (
        <div className="grid flex-1 place-items-center">
          <Skeleton className="h-6 w-48" />
        </div>
      )}
    </section>
  );

  return (
    <div className="flex h-dvh min-h-0 flex-col">
      <AppHeader>
        <p className="truncate font-medium">{SKILLS.page}</p>
      </AppHeader>
      <ConnectionBanner />
      {list.data && skills.length > 0 && (
        <SkillSummaryLine
          data={list.data}
          hintsOn={view.filters.hints}
          onHints={showHints}
          onTrash={() => go(TRASH)}
          trashOpen={trashOpen}
          className={cn('px-4 pt-3 sm:px-5', paneOpen && 'max-md:hidden')}
        />
      )}
      <div
        id="main"
        tabIndex={-1}
        className="flex min-h-0 flex-1 gap-3 px-2 pt-3 pb-2 outline-none sm:px-3 sm:pb-3 md:gap-0"
      >
        {wide ? (
          <ResizablePanelGroup
            orientation="horizontal"
            className="min-h-0"
            onLayoutChanged={(_, meta) => {
              const px = listPanel.current?.getSize().inPixels;
              if (meta.isUserInteraction && px) writeStored(LIST_WIDTH_KEY, String(Math.round(px)));
            }}
          >
            <ResizablePanel
              id="list"
              panelRef={listPanel}
              defaultSize={`${listWidth}px`}
              minSize={`${LIST_MIN}px`}
              maxSize="50%"
              groupResizeBehavior="preserve-pixel-size"
            >
              {nav}
            </ResizablePanel>
            <ResizableHandle
              aria-label={SKILLS.resizeList}
              title={SKILLS.resizeListHint}
              disableDoubleClick
              onDoubleClick={() => {
                writeStored(LIST_WIDTH_KEY, '');
                listPanel.current?.resize(`${listDefault()}px`);
              }}
              className="w-3 bg-transparent before:absolute before:top-1/2 before:left-1/2 before:h-10 before:w-1 before:-translate-x-1/2 before:-translate-y-1/2 before:rounded-full before:bg-foreground/20 before:opacity-0 before:transition-[opacity,background-color] after:w-3 focus-visible:ring-0 focus-visible:ring-offset-0 data-[separator=active]:before:bg-primary data-[separator=active]:before:opacity-100 data-[separator=focus]:before:bg-ring data-[separator=focus]:before:opacity-100 data-[separator=hover]:before:opacity-100"
            />
            <ResizablePanel id="skill" minSize="360px" className="flex h-full min-h-0">
              {pane}
            </ResizablePanel>
          </ResizablePanelGroup>
        ) : (
          <>
            {nav}
            {pane}
          </>
        )}
      </div>
    </div>
  );
}
