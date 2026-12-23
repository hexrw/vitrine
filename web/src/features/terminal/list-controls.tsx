// The Sessions list's controls: the quick filter over the top (All, Running, Needs you, with their
// counts, each segment as wide as its words), the text filter (how many it shows, inside it) with
// Archived beside it (named, with its count, shown even when empty: the one way to list archived
// sessions), the Filters menu (states, sessions whose cache is alive, those without a terminal, and
// projects, several of each at once, with their counts), the View menu (group and order), and a
// chip for each filter on, each removable, all of them cleared in one go. One notice and one Clear filters
// at a time: beside the chips, or with the notice that the open session is hidden, or (nothing
// matching) in the list itself. What is chosen is remembered (the page keeps it in this browser,
// as the board keeps its own). On a touch screen every control is 44px tall.
import type { HostedSession } from '@shared/types';
import { Archive, ListFilter, Search, SlidersHorizontal, X } from 'lucide-react';
import type { RefObject } from 'react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Toggle } from '@/components/ui/toggle';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useMode } from '@/hooks/use-mode';
import { TERMINAL } from '@/lib/glossary-terminal';
import { partShows } from '@/lib/modes';
import {
  aliveCount,
  GROUPINGS,
  hasFilters,
  NO_FILTERS,
  noTerminalChoice,
  ORDERINGS,
  projectChoices,
  QUICK_FILTERS,
  quickCounts,
  type StateKey,
  stateChoices,
  type TerminalFilters,
  type TerminalView,
} from '@/lib/terminal-list';
import { cn } from '@/lib/utils';
import { TOUCH_ITEM } from './touch';

const toggled = <K extends string>(list: readonly K[], key: K): K[] =>
  list.includes(key) ? list.filter((k) => k !== key) : [...list, key];

/** A menu item that changes a choice and leaves the menu open for the next one. */
const keepOpen = (event: Event) => event.preventDefault();

export function ListControls({
  view,
  onView,
  sessions,
  sdkOn,
  groupKeys,
  inputRef,
  openHidden,
  matches,
  shown,
  onSubmit,
  onLeave,
}: {
  view: TerminalView;
  onView: (view: TerminalView) => void;
  /** Every session, filters aside: the menus count from them. */
  sessions: readonly HostedSession[];
  /** The setting sdkSessions: sessions without a terminal can be made. */
  sdkOn: boolean;
  /** The groups shown, for folding them all. */
  groupKeys: readonly string[];
  inputRef: RefObject<HTMLInputElement | null>;
  /** The filters hide the session open on the right: said here, by the one Clear filters. */
  openHidden: boolean;
  /** Whether the filters let any session through; when none, the list says so, not these. */
  matches: boolean;
  /** How many sessions the filters let through. */
  shown: number;
  /** Enter in the text filter: open the first session it lets through. */
  onSubmit: () => void;
  /** Esc in an empty text filter, or ↓: back to the list. */
  onLeave: () => void;
}) {
  const viewShown = partShows('listView', useMode().ctx);
  const filters = view.filters;
  const setFilters = (patch: Partial<TerminalFilters>) =>
    onView({ ...view, filters: { ...filters, ...patch } });
  const projects = projectChoices(sessions);
  const states = stateChoices(sessions, TERMINAL.state);
  const on =
    filters.projects.length +
    filters.states.length +
    (filters.cache ? 1 : 0) +
    (filters.noTerminal ? 1 : 0);
  const alive = aliveCount(sessions);
  const screenless = noTerminalChoice(sessions, filters, sdkOn);
  const folded = groupKeys.length > 0 && groupKeys.every((k) => view.collapsed.includes(k));
  const counts = quickCounts(sessions);
  const filtering = hasFilters(filters);
  // Where the one notice and the one Clear filters go (see the top of the file).
  const hiddenNotice = openHidden && matches;
  const clearByChips = matches && !openHidden;

  // The chips: what is on, in the menus' order. A project chosen once that no session runs in
  // any more still shows, so it can be taken off.
  const chips: { key: string; label: string; remove: () => void }[] = [
    ...states
      .filter((c) => filters.states.includes(c.key))
      .map((c) => ({
        key: `s:${c.key}`,
        label: c.label,
        remove: () => setFilters({ states: filters.states.filter((k) => k !== c.key) }),
      })),
    ...(filters.cache
      ? [{ key: 'cache', label: TERMINAL.cacheAlive, remove: () => setFilters({ cache: false }) }]
      : []),
    ...(filters.noTerminal
      ? [
          {
            key: 'no-terminal',
            label: TERMINAL.noTerminalFilter,
            remove: () => setFilters({ noTerminal: false }),
          },
        ]
      : []),
    ...filters.projects.map((key) => ({
      key,
      label: projects.find((p) => p.key === key)?.label ?? key.replace(/^[pf]:/, ''),
      remove: () => setFilters({ projects: filters.projects.filter((k) => k !== key) }),
    })),
  ];

  return (
    <search className="grid gap-(--list-head-gap) px-2 py-(--list-head-gap)">
      <div className="flex items-center gap-1.5">
        <ToggleGroup
          type="single"
          aria-label={TERMINAL.quickLabel}
          variant="default"
          size="sm"
          spacing={0.5}
          value={filters.quick}
          onValueChange={(next) => {
            const quick = QUICK_FILTERS.find((q) => q === next);
            if (quick) setFilters({ quick });
          }}
          // Each segment as wide as its words and count, so none is cut at the list's narrowest.
          className="segmented grid min-w-0 flex-1 grid-flow-col auto-cols-[minmax(0,auto)]"
        >
          {QUICK_FILTERS.filter((q) => q !== 'archived').map((q) => (
            <ToggleGroupItem
              key={q}
              value={q}
              data-quick={q}
              className="h-(--list-segment-h) gap-1 px-2 text-(length:--list-segment-size) pointer-coarse:h-11"
            >
              {q === 'running' && (
                <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-mark-busy" />
              )}
              <span className="truncate">{TERMINAL.quick[q]}</span>
              <span
                className={cn(
                  'shrink-0 text-xs tabular-nums',
                  q === 'needs' && counts.needs > 0
                    ? 'rounded-full bg-waiting-wash px-1.5 font-semibold text-waiting-ink'
                    : 'text-foreground/60',
                )}
              >
                <span className="sr-only">, </span>
                {counts[q]}
              </span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>

      <div className="flex items-center gap-1.5">
        <div className="relative min-w-0 flex-1">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            ref={inputRef}
            type="search"
            aria-label={TERMINAL.filterLabel}
            placeholder={TERMINAL.filterPlaceholder}
            aria-keyshortcuts="/"
            value={filters.query}
            onChange={(event) => setFilters({ query: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                if (filters.query) setFilters({ query: '' });
                else onLeave();
              } else if (event.key === 'ArrowDown') {
                event.preventDefault();
                onLeave();
              } else if (event.key === 'Enter') {
                event.preventDefault();
                onSubmit();
              }
            }}
            className={cn(
              'h-(--list-button-h) rounded-full border-transparent bg-fill pr-3 pl-8 text-(length:--list-field-size) shadow-none md:text-(length:--list-field-size) focus-visible:bg-card pointer-coarse:h-11 [&::-webkit-search-cancel-button]:hidden',
              filtering && 'pr-16',
            )}
          />
          {/* How many the filters let through, at the field's end; read out as it changes. */}
          <span
            aria-live="polite"
            className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-muted-foreground text-xs tabular-nums"
          >
            {filtering ? TERMINAL.shown(shown, sessions.length) : ''}
          </span>
        </div>
        {/* Archived: what Done put away, the one way to list it; beside the filter, named, and
            there before anything is archived, so a person who pressed Done knows where to look. */}
        <Toggle
          size="sm"
          data-quick="archived"
          aria-label={`${TERMINAL.quick.archived}, ${counts.archived}`}
          pressed={filters.quick === 'archived'}
          onPressedChange={(on) => setFilters({ quick: on ? 'archived' : 'all' })}
          className="h-(--list-button-h) shrink-0 gap-1 rounded-full bg-fill px-2.5 text-muted-foreground text-xs tabular-nums data-[state=on]:bg-foreground data-[state=on]:text-background pointer-coarse:h-11"
        >
          <Archive aria-hidden="true" className="size-3.5" />
          <span aria-hidden="true">{TERMINAL.quick.archived}</span>
          <span aria-hidden="true">{counts.archived}</span>
        </Toggle>

        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="secondary"
                  size="icon-sm"
                  aria-label={TERMINAL.filtersCount(on)}
                  className={cn(
                    'relative size-(--list-button-h) rounded-full bg-fill pointer-coarse:size-11',
                    on > 0 && 'bg-tint text-tint-ink',
                  )}
                >
                  <ListFilter aria-hidden="true" />
                  {on > 0 && (
                    <span
                      aria-hidden="true"
                      className="absolute -top-1 -right-1 grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 font-semibold text-[0.625rem] text-primary-foreground tabular-nums"
                    >
                      {on}
                    </span>
                  )}
                </Button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent>{TERMINAL.filters}</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="end" className="w-64">
            <DropdownMenuLabel className="text-muted-foreground text-xs">
              {TERMINAL.states}
            </DropdownMenuLabel>
            {states.map((c) => (
              <DropdownMenuCheckboxItem
                key={c.key}
                className={TOUCH_ITEM}
                checked={filters.states.includes(c.key)}
                disabled={c.count === 0 && !filters.states.includes(c.key)}
                onSelect={keepOpen}
                onCheckedChange={() =>
                  setFilters({ states: toggled<StateKey>(filters.states, c.key) })
                }
              >
                <span className="min-w-0 flex-1 truncate">{c.label}</span>
                <Count n={c.count} needs={c.key === 'needs' && c.count > 0} />
              </DropdownMenuCheckboxItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-muted-foreground text-xs">
              {TERMINAL.cache}
            </DropdownMenuLabel>
            <DropdownMenuCheckboxItem
              className={TOUCH_ITEM}
              checked={filters.cache === true}
              disabled={alive === 0 && !filters.cache}
              onSelect={keepOpen}
              onCheckedChange={(checked) => setFilters({ cache: checked === true })}
            >
              <span className="min-w-0 flex-1 truncate">{TERMINAL.cacheAlive}</span>
              <Count n={alive} needs={false} />
            </DropdownMenuCheckboxItem>
            {screenless !== null && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-muted-foreground text-xs">
                  {TERMINAL.startRunsIn}
                </DropdownMenuLabel>
                <DropdownMenuCheckboxItem
                  className={TOUCH_ITEM}
                  checked={filters.noTerminal === true}
                  disabled={screenless === 0 && !filters.noTerminal}
                  onSelect={keepOpen}
                  onCheckedChange={(checked) => setFilters({ noTerminal: checked === true })}
                >
                  <span className="min-w-0 flex-1 truncate">{TERMINAL.noTerminalFilter}</span>
                  <Count n={screenless} needs={false} />
                </DropdownMenuCheckboxItem>
              </>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-muted-foreground text-xs">
              {TERMINAL.projects}
            </DropdownMenuLabel>
            <div className="max-h-[min(18rem,40dvh)] overflow-y-auto overscroll-contain">
              {projects.map((c) => (
                <DropdownMenuCheckboxItem
                  key={c.key}
                  className={TOUCH_ITEM}
                  checked={filters.projects.includes(c.key)}
                  onSelect={keepOpen}
                  onCheckedChange={() => setFilters({ projects: toggled(filters.projects, c.key) })}
                >
                  <span className="min-w-0 flex-1 truncate">{c.label}</span>
                  <Count n={c.count} needs={c.needs > 0} />
                </DropdownMenuCheckboxItem>
              ))}
            </div>
            {hasFilters(filters) && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem className={TOUCH_ITEM} onSelect={() => setFilters(NO_FILTERS)}>
                  <X aria-hidden="true" /> {TERMINAL.clearFilters}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>

        {/* Grouping and ordering: Advanced mode's (lib/modes.ts PARTS). */}
        {viewShown && (
          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="secondary"
                    size="icon-sm"
                    aria-label={`${TERMINAL.viewOptions}: ${TERMINAL.group[view.group]}, ${TERMINAL.order[view.order]}`}
                    className="size-(--list-button-h) rounded-full bg-fill pointer-coarse:size-11"
                  >
                    <SlidersHorizontal aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent>{TERMINAL.viewOptions}</TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="end" className="w-60">
              <DropdownMenuLabel className="text-muted-foreground text-xs">
                {TERMINAL.groupBy}
              </DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={view.group}
                onValueChange={(value) => {
                  const group = GROUPINGS.find((g) => g === value);
                  if (group) onView({ ...view, group });
                }}
              >
                {GROUPINGS.map((g) => (
                  <DropdownMenuRadioItem
                    key={g}
                    value={g}
                    className={TOUCH_ITEM}
                    onSelect={keepOpen}
                  >
                    {TERMINAL.group[g]}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-muted-foreground text-xs">
                {TERMINAL.orderBy}
              </DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={view.order}
                onValueChange={(value) => {
                  const order = ORDERINGS.find((o) => o === value);
                  if (order) onView({ ...view, order });
                }}
              >
                {ORDERINGS.map((o) => (
                  <DropdownMenuRadioItem
                    key={o}
                    value={o}
                    className={TOUCH_ITEM}
                    onSelect={keepOpen}
                  >
                    {TERMINAL.order[o]}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
              {view.order !== 'manual' && (
                <p className="px-2 pt-1 pb-1.5 text-muted-foreground text-xs">
                  {TERMINAL.dragHint}
                </p>
              )}
              {view.group !== 'none' && groupKeys.length > 0 && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className={TOUCH_ITEM}
                    onSelect={() =>
                      onView({
                        ...view,
                        collapsed: folded
                          ? view.collapsed.filter((k) => !groupKeys.includes(k))
                          : [...new Set([...view.collapsed, ...groupKeys])],
                      })
                    }
                  >
                    {folded ? TERMINAL.expandAll : TERMINAL.collapseAll}
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-1">
          {chips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              onClick={chip.remove}
              aria-label={TERMINAL.removeFilter(chip.label)}
              className="inline-flex h-6 max-w-full items-center gap-1 rounded-full bg-tint pr-1.5 pl-2.5 font-medium text-tint-ink text-xs outline-none hover:bg-tint/80 focus-visible:ring-2 focus-visible:ring-ring/50 pointer-coarse:h-11 pointer-coarse:pr-3 pointer-coarse:pl-3.5"
            >
              <span className="truncate">{chip.label}</span>
              <X aria-hidden="true" className="size-3 shrink-0" />
            </button>
          ))}
          {clearByChips && <ClearFilters onClick={() => setFilters(NO_FILTERS)} />}
        </div>
      )}
      {hiddenNotice && (
        <div className="flex items-center gap-2 rounded-xl bg-fill py-1 pr-1 pl-3 text-xs">
          <p className="min-w-0 flex-1 text-muted-foreground">{TERMINAL.hiddenOpen}</p>
          <ClearFilters onClick={() => setFilters(NO_FILTERS)} />
        </div>
      )}
    </search>
  );
}

function ClearFilters({ onClick }: { onClick: () => void }) {
  return (
    <Button
      variant="ghost"
      size="xs"
      className="h-6 shrink-0 rounded-full px-2 text-muted-foreground pointer-coarse:h-11 pointer-coarse:px-3"
      onClick={onClick}
    >
      {TERMINAL.clearFilters}
    </Button>
  );
}

function Count({ n, needs }: { n: number; needs: boolean }) {
  return (
    <span
      className={cn(
        'shrink-0 text-xs tabular-nums',
        needs ? 'font-semibold text-waiting-ink' : 'text-muted-foreground',
      )}
    >
      {n}
    </span>
  );
}
