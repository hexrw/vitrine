// The Skills list's controls, as the Sessions list has them: the text filter (how many it shows,
// inside it; the skills' text is searched on the server as typing pauses), the Filters menu
// (sources, several at once, with their counts, "with hints only" and "turned off only"), the View
// menu (group and order), and a chip for each filter on, each removable, all cleared in one go.
// What is chosen is remembered in this browser. On a touch screen every control is 44px tall.
import type { SkillSource, SkillSummary } from '@shared/types';
import { ListFilter, Search, SlidersHorizontal, X } from 'lucide-react';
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
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { SKILLS } from '@/lib/glossary-skills';
import {
  hasSkillFilters,
  NO_SKILL_FILTERS,
  SKILL_GROUPINGS,
  SKILL_ORDERS,
  type SkillFilters,
  type SkillView,
  sourceChoices,
} from '@/lib/skills-list';
import { cn } from '@/lib/utils';

const TOUCH_ITEM = 'pointer-coarse:min-h-11';

/** A menu item that changes a choice and leaves the menu open for the next one. */
const keepOpen = (event: Event) => event.preventDefault();

export function SkillControls({
  view,
  onView,
  skills,
  sources,
  groupKeys,
  inputRef,
  shown,
  matches,
  searchingText,
  onSubmit,
  onLeave,
}: {
  view: SkillView;
  onView: (view: SkillView) => void;
  /** Every skill, filters aside: the menus count from them. */
  skills: readonly SkillSummary[];
  sources: readonly SkillSource[];
  /** The groups shown, for folding them all. */
  groupKeys: readonly string[];
  inputRef: RefObject<HTMLInputElement | null>;
  shown: number;
  /** Whether the filters let any skill through; when none, the list says so, not these. */
  matches: boolean;
  /** The server is looking for the words in the skills' text. */
  searchingText: boolean;
  /** Enter in the text filter: open the first skill it lets through. */
  onSubmit: () => void;
  /** Esc in an empty text filter, or ↓: back to the list. */
  onLeave: () => void;
}) {
  const filters = view.filters;
  const setFilters = (patch: Partial<SkillFilters>) =>
    onView({ ...view, filters: { ...filters, ...patch } });
  const choices = sourceChoices(skills, sources);
  const on = filters.sources.length + (filters.hints ? 1 : 0) + (filters.off ? 1 : 0);
  const folded = groupKeys.length > 0 && groupKeys.every((k) => view.collapsed.includes(k));
  const filtering = hasSkillFilters(filters);

  const chips: { key: string; label: string; remove: () => void }[] = [
    ...(filters.hints
      ? [{ key: 'hints', label: SKILLS.withHints, remove: () => setFilters({ hints: false }) }]
      : []),
    ...(filters.off
      ? [{ key: 'off', label: SKILLS.offOnly, remove: () => setFilters({ off: false }) }]
      : []),
    ...filters.sources.map((key) => ({
      key,
      label: choices.find((c) => c.key === key)?.label ?? key.replace(/^\w+:/, ''),
      remove: () => setFilters({ sources: filters.sources.filter((k) => k !== key) }),
    })),
  ];

  return (
    <search className="grid grid-cols-[minmax(0,1fr)] gap-2 px-2 pt-2 pb-2">
      <div className="flex items-center gap-1.5">
        <div className="relative min-w-0 flex-1">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            ref={inputRef}
            type="search"
            aria-label={SKILLS.filterLabel}
            placeholder={SKILLS.filterPlaceholder}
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
              'h-8 rounded-full border-transparent bg-fill pr-3 pl-8 text-sm shadow-none focus-visible:bg-card pointer-coarse:h-11 [&::-webkit-search-cancel-button]:hidden',
              filtering && 'pr-16',
            )}
          />
          <span
            aria-live="polite"
            className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-muted-foreground text-xs tabular-nums"
          >
            {filtering ? SKILLS.shown(shown, skills.length) : ''}
          </span>
        </div>

        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="secondary"
                  size="icon-sm"
                  aria-label={SKILLS.filtersCount(on)}
                  className={cn(
                    'relative rounded-full bg-fill pointer-coarse:size-11',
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
            <TooltipContent>{SKILLS.filters}</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="end" className="w-64">
            <DropdownMenuCheckboxItem
              className={TOUCH_ITEM}
              checked={filters.hints}
              onSelect={keepOpen}
              onCheckedChange={(checked) => setFilters({ hints: checked === true })}
            >
              <span className="min-w-0 flex-1 truncate">{SKILLS.withHints}</span>
              <Count n={skills.filter((s) => s.problems.length > 0).length} />
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem
              className={TOUCH_ITEM}
              checked={filters.off}
              onSelect={keepOpen}
              onCheckedChange={(checked) => setFilters({ off: checked === true })}
            >
              <span className="min-w-0 flex-1 truncate">{SKILLS.offOnly}</span>
              <Count n={skills.filter((s) => s.off === true).length} />
            </DropdownMenuCheckboxItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-muted-foreground text-xs">
              {SKILLS.sources}
            </DropdownMenuLabel>
            <div className="max-h-[min(20rem,45dvh)] overflow-y-auto overscroll-contain">
              {choices.map((c) => (
                <DropdownMenuCheckboxItem
                  key={c.key}
                  className={TOUCH_ITEM}
                  checked={filters.sources.includes(c.key)}
                  onSelect={keepOpen}
                  onCheckedChange={() =>
                    setFilters({
                      sources: filters.sources.includes(c.key)
                        ? filters.sources.filter((k) => k !== c.key)
                        : [...filters.sources, c.key],
                    })
                  }
                >
                  <span className="min-w-0 flex-1 truncate">{c.label}</span>
                  <Count n={c.count} />
                </DropdownMenuCheckboxItem>
              ))}
            </div>
            {filtering && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className={TOUCH_ITEM}
                  onSelect={() => setFilters(NO_SKILL_FILTERS)}
                >
                  <X aria-hidden="true" /> {SKILLS.clearFilters}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>

        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="secondary"
                  size="icon-sm"
                  aria-label={`${SKILLS.viewOptions}: ${SKILLS.group[view.group]}, ${SKILLS.order[view.order]}`}
                  className="rounded-full bg-fill pointer-coarse:size-11"
                >
                  <SlidersHorizontal aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent>{SKILLS.viewOptions}</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel className="text-muted-foreground text-xs">
              {SKILLS.groupBy}
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={view.group}
              onValueChange={(value) => {
                const group = SKILL_GROUPINGS.find((g) => g === value);
                if (group) onView({ ...view, group });
              }}
            >
              {SKILL_GROUPINGS.map((g) => (
                <DropdownMenuRadioItem key={g} value={g} className={TOUCH_ITEM} onSelect={keepOpen}>
                  {SKILLS.group[g]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-muted-foreground text-xs">
              {SKILLS.orderBy}
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={view.order}
              onValueChange={(value) => {
                const order = SKILL_ORDERS.find((o) => o === value);
                if (order) onView({ ...view, order });
              }}
            >
              {SKILL_ORDERS.map((o) => (
                <DropdownMenuRadioItem key={o} value={o} className={TOUCH_ITEM} onSelect={keepOpen}>
                  {SKILLS.order[o]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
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
                  {folded ? SKILLS.expandAll : SKILLS.collapseAll}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {(chips.length > 0 || searchingText) && (
        <div className="flex flex-wrap items-center gap-1">
          {chips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              onClick={chip.remove}
              aria-label={SKILLS.removeFilter(chip.label)}
              className="inline-flex h-6 max-w-full items-center gap-1 rounded-full bg-tint pr-1.5 pl-2.5 font-medium text-tint-ink text-xs outline-none hover:bg-tint/80 focus-visible:ring-2 focus-visible:ring-ring/50 pointer-coarse:h-11 pointer-coarse:pr-3 pointer-coarse:pl-3.5"
            >
              <span className="truncate">{chip.label}</span>
              <X aria-hidden="true" className="size-3 shrink-0" />
            </button>
          ))}
          {matches && chips.length > 0 && (
            <Button
              variant="ghost"
              size="xs"
              className="h-6 shrink-0 rounded-full px-2 text-muted-foreground pointer-coarse:h-11 pointer-coarse:px-3"
              onClick={() => setFilters(NO_SKILL_FILTERS)}
            >
              {SKILLS.clearFilters}
            </Button>
          )}
          {searchingText && (
            <span role="status" className="px-1 text-muted-foreground text-xs">
              {SKILLS.searchingText}
            </span>
          )}
        </div>
      )}
    </search>
  );
}

function Count({ n }: { n: number }) {
  return <span className="shrink-0 text-muted-foreground text-xs tabular-nums">{n}</span>;
}
