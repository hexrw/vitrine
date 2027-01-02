// The Sessions list's bar, one row in line with the page's beside it: the list's name and how many
// it holds, Filter, View and New session. The filter field stands in the bar's place while it has
// the focus or words in it (`/`; Esc clears it, then gives the bar back), with how many it lets
// through. View is the one menu for what the list shows: all, what runs, what asks or the archive
// (what Done put away, with its count, there before anything is archived), the filters (states,
// sessions whose cache is alive, those without a terminal, projects, several of each at once, with
// their counts, and one team), the groups, the teams before them, the order and the density. Under
// the bar, only while something is filtered, a chip for each filter on, each removable, all of them
// cleared in one go. One notice and one Clear filters at a time: beside the chips, or with the notice
// that the open session is hidden, or (nothing matching) in the list itself. What is chosen is
// remembered (the page keeps it in this browser, as the board keeps its own). On a touch screen every
// control is 44 px tall.
import { REFUSED_LIST } from '@shared/blocked-words';
import type { HostedSession, TeamBrief } from '@shared/types';
import { Link } from '@tanstack/react-router';
import { Plus, Search, SlidersHorizontal, X } from 'lucide-react';
import type { ReactNode, RefObject } from 'react';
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
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useMode } from '@/hooks/use-mode';
import { useSaveSetting } from '@/hooks/use-save-setting';
import type { FilterGroup } from '@/lib/filter-menu';
import { SESSIONS_PAGE } from '@/lib/glossary';
import { TEAM } from '@/lib/glossary-team';
import { LONG, TERMINAL } from '@/lib/glossary-terminal';
import { partShows } from '@/lib/modes';
import {
  aliveCount,
  GROUPINGS,
  hasFilters,
  longCount,
  NO_FILTERS,
  NO_TEAM,
  noTerminalChoice,
  ORDERINGS,
  projectChoices,
  QUICK_FILTERS,
  quickCounts,
  type StateKey,
  stateChoices,
  type TerminalFilters,
  type TerminalView,
  teamChoicesOf,
} from '@/lib/terminal-list';
import { cn } from '@/lib/utils';
import { TOUCH_ITEM } from './touch';

const toggled = <K extends string>(list: readonly K[], key: K): K[] =>
  list.includes(key) ? list.filter((k) => k !== key) : [...list, key];

const DENSITIES = ['compact', 'comfortable'] as const;

/** A menu item that changes a choice and leaves the menu open for the next one. */
const keepOpen = (event: Event) => event.preventDefault();

export function ListControls({
  ready,
  heading: Heading = 'h2',
  notice,
  pauseAll = null,
  onNew,
  density,
  view,
  onView,
  sessions,
  total = sessions.length,
  computers = null,
  teams,
  sdkOn,
  groupKeys,
  inputRef,
  openHidden,
  matches,
  shown,
  onSubmit,
  onLeave,
}: {
  /** The sessions are here; the bar stands before them, with its name alone. */
  ready: boolean;
  /** Its name's element: the page's h1 where the list is the page (a phone). */
  heading?: 'h1' | 'h2';
  /** Under the bar, before the chips. */
  notice?: ReactNode;
  /** Pausing every long-living session; null while there is none. */
  pauseAll?: { paused: boolean; set: (paused: boolean) => void } | null;
  /** New session, from the button given; none while no session can be started. */
  onNew: ((from: HTMLElement) => void) | null;
  density: 'compact' | 'comfortable';
  view: TerminalView;
  onView: (view: TerminalView) => void;
  /** Every session, filters aside: the menus count from them. */
  sessions: readonly HostedSession[];
  /** How many `shown` is of: more than `sessions` while other computers' are chosen from too. */
  total?: number;
  /** The filter by computer (lib/filter-menu.ts computerGroup); null while none is linked. */
  computers?: FilterGroup | null;
  /** The teams there are (docs/teams.md); absent while they are off. */
  teams?: readonly TeamBrief[];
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
  const { ctx } = useMode();
  const viewShown = partShows('listView', ctx);
  const saveSetting = useSaveSetting();
  const filters = view.filters;
  const setFilters = (patch: Partial<TerminalFilters>) =>
    onView({ ...view, filters: { ...filters, ...patch } });
  const projects = projectChoices(sessions);
  const states = stateChoices(sessions, TERMINAL.state);
  const oneComputer = computers && computers.value !== computers.none ? computers : null;
  const inTeams = teams && teams.length > 0 ? teamChoicesOf(sessions, teams) : null;
  const on =
    (oneComputer ? 1 : 0) +
    (filters.team === undefined ? 0 : 1) +
    filters.projects.length +
    filters.states.length +
    (filters.cache ? 1 : 0) +
    (filters.noTerminal ? 1 : 0) +
    (filters.long ? 1 : 0) +
    (filters.quick === 'all' ? 0 : 1);
  const alive = aliveCount(sessions);
  const living = longCount(sessions);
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
    ...(filters.quick === 'all'
      ? []
      : [
          {
            key: 'quick',
            label: TERMINAL.quick[filters.quick],
            remove: () => setFilters({ quick: 'all' }),
          },
        ]),
    ...(oneComputer
      ? [
          {
            key: 'computer',
            label:
              oneComputer.options.find((o) => o.value === oneComputer.value)?.label ??
              oneComputer.value,
            remove: () => oneComputer.onChange(oneComputer.none),
          },
        ]
      : []),
    ...(filters.team === undefined
      ? []
      : [
          {
            key: 'team',
            // One that ended since is still taken off here.
            label:
              filters.team === NO_TEAM
                ? TEAM.inNone
                : (teams?.find((t) => t.id === filters.team)?.name ?? TEAM.endedFilter),
            remove: () => setFilters({ team: undefined }),
          },
        ]),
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
    ...(filters.long
      ? [{ key: 'long', label: LONG.name, remove: () => setFilters({ long: false }) }]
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

  const LABEL = 'text-muted-foreground text-xs';
  const BUTTON =
    'size-7 shrink-0 text-glass-ink-soft hover:text-glass-ink data-[state=open]:bg-fill-strong data-[state=open]:text-glass-ink pointer-coarse:size-11';
  return (
    <search className="shrink-0">
      <div
        data-list-bar=""
        className="bar relative gap-0.5 pr-1.5 pl-[1.125rem] phone:pr-1 phone:pl-4"
      >
        <Heading
          data-page-name={Heading === 'h1' ? '' : undefined}
          // On a phone a page that opens with its name, large, on its own ground (app.css).
          data-large-name=""
          tabIndex={-1}
          className="truncate font-semibold text-sm outline-none"
        >
          {SESSIONS_PAGE}
        </Heading>
        {ready && counts.all > 0 && (
          <span className="ml-1.5 shrink-0 text-muted-foreground text-xs tabular-nums phone:text-sm">
            {filtering && !filters.query ? TERMINAL.shown(shown, total) : counts.all}
          </span>
        )}
        <span className="flex-1" />
        {ready && sessions.length > 0 && (
          <>
            {/* The field, over the bar but for View and New: shown with the focus or with words. */}
            <div
              data-list-filter=""
              data-on={filters.query !== ''}
              className={cn(
                'peer pointer-events-none absolute inset-y-0 left-0 z-[1] flex items-center gap-2 bg-(--glass) pr-1 pl-3 opacity-0 focus-within:pointer-events-auto focus-within:opacity-100 data-[on=true]:pointer-events-auto data-[on=true]:opacity-100',
                onNew
                  ? 'right-[4rem] pointer-coarse:right-[6rem]'
                  : 'right-[2.25rem] pointer-coarse:right-[3.25rem]',
              )}
            >
              <Search aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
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
                className="h-7 min-w-0 flex-1 border-0 bg-transparent px-0 text-sm shadow-none focus-visible:ring-0 md:text-sm dark:bg-transparent pointer-coarse:h-11 [&::-webkit-search-cancel-button]:hidden"
              />
              {/* How many the filters let through; read out as it changes. */}
              <span aria-live="polite" className="fact shrink-0">
                {filters.query ? TERMINAL.shown(shown, total) : ''}
              </span>
              {filters.query !== '' && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={TERMINAL.clearFilter}
                  className="size-6 shrink-0 text-muted-foreground pointer-coarse:size-11"
                  onClick={() => {
                    setFilters({ query: '' });
                    inputRef.current?.focus();
                  }}
                >
                  <X aria-hidden="true" />
                </Button>
              )}
            </div>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={TERMINAL.filterPlaceholder}
                  aria-keyshortcuts="/"
                  // The field is the keyboard's stop; this is where a pointer looks for it.
                  tabIndex={-1}
                  className={BUTTON}
                  onClick={() => inputRef.current?.focus()}
                >
                  <Search aria-hidden="true" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{TERMINAL.filterPlaceholder} (/)</TooltipContent>
            </Tooltip>
            <DropdownMenu>
              <Tooltip>
                <TooltipTrigger asChild>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      data-list-view=""
                      aria-label={TERMINAL.viewCount(on)}
                      className={cn(BUTTON, 'relative')}
                    >
                      <SlidersHorizontal aria-hidden="true" />
                      {on > 0 && (
                        <span
                          aria-hidden="true"
                          className="absolute top-1 right-1 size-1.5 rounded-full bg-link"
                        />
                      )}
                    </Button>
                  </DropdownMenuTrigger>
                </TooltipTrigger>
                <TooltipContent>{TERMINAL.viewAbout}</TooltipContent>
              </Tooltip>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuRadioGroup
                  aria-label={TERMINAL.quickLabel}
                  value={filters.quick}
                  onValueChange={(next) => {
                    const quick = QUICK_FILTERS.find((q) => q === next);
                    if (quick) setFilters({ quick });
                  }}
                >
                  {QUICK_FILTERS.map((q) => (
                    <DropdownMenuRadioItem
                      key={q}
                      value={q}
                      data-quick={q}
                      className={TOUCH_ITEM}
                      onSelect={keepOpen}
                    >
                      <span className="min-w-0 flex-1 truncate">{TERMINAL.quick[q]}</span>
                      <Count n={counts[q]} needs={q === 'needs' && counts.needs > 0} />
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
                <DropdownMenuSeparator />
                {pauseAll && (
                  <>
                    <DropdownMenuCheckboxItem
                      className={TOUCH_ITEM}
                      checked={pauseAll.paused}
                      onCheckedChange={pauseAll.set}
                    >
                      {LONG.pauseAll}
                    </DropdownMenuCheckboxItem>
                    <DropdownMenuSeparator />
                  </>
                )}
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger inset className={TOUCH_ITEM}>
                    {TERMINAL.filters}
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="w-60">
                    {computers && (
                      <>
                        <DropdownMenuLabel className={LABEL}>{computers.label}</DropdownMenuLabel>
                        <DropdownMenuRadioGroup
                          aria-label={computers.label}
                          data-computer-filter=""
                          value={computers.value}
                          onValueChange={computers.onChange}
                        >
                          {computers.options.map((o) => (
                            <DropdownMenuRadioItem
                              key={o.value}
                              value={o.value}
                              className={TOUCH_ITEM}
                              onSelect={keepOpen}
                            >
                              <span className="min-w-0 flex-1 truncate">{o.label}</span>
                              {o.count !== undefined && <Count n={o.count} needs={false} />}
                            </DropdownMenuRadioItem>
                          ))}
                        </DropdownMenuRadioGroup>
                        <DropdownMenuSeparator />
                      </>
                    )}
                    {inTeams && (
                      <>
                        <DropdownMenuLabel className={LABEL}>{TEAM.team}</DropdownMenuLabel>
                        <DropdownMenuRadioGroup
                          aria-label={TEAM.team}
                          data-team-filter=""
                          value={filters.team ?? ''}
                          onValueChange={(team) => setFilters({ team: team || undefined })}
                          className="max-h-[min(14rem,30dvh)] overflow-y-auto overscroll-contain"
                        >
                          <DropdownMenuRadioItem
                            value=""
                            className={TOUCH_ITEM}
                            onSelect={keepOpen}
                          >
                            {TEAM.anyTeam}
                          </DropdownMenuRadioItem>
                          {inTeams.map((t) => (
                            <DropdownMenuRadioItem
                              key={t.key}
                              value={t.key}
                              className={TOUCH_ITEM}
                              onSelect={keepOpen}
                            >
                              <span className="min-w-0 flex-1 truncate">{t.label}</span>
                              <Count n={t.count} needs={false} />
                            </DropdownMenuRadioItem>
                          ))}
                        </DropdownMenuRadioGroup>
                        <DropdownMenuSeparator />
                      </>
                    )}
                    <DropdownMenuLabel className={LABEL}>{TERMINAL.states}</DropdownMenuLabel>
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
                    <DropdownMenuLabel className={LABEL}>{TERMINAL.cache}</DropdownMenuLabel>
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
                    <DropdownMenuSeparator />
                    <DropdownMenuLabel className={LABEL}>{LONG.type}</DropdownMenuLabel>
                    <DropdownMenuCheckboxItem
                      className={TOUCH_ITEM}
                      checked={filters.long === true}
                      disabled={living === 0 && !filters.long}
                      onSelect={keepOpen}
                      onCheckedChange={(checked) => setFilters({ long: checked === true })}
                    >
                      <span className="min-w-0 flex-1 truncate">{LONG.name}</span>
                      <Count n={living} needs={false} />
                    </DropdownMenuCheckboxItem>
                    {screenless !== null && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuLabel className={LABEL}>
                          {TERMINAL.startRunsIn}
                        </DropdownMenuLabel>
                        <DropdownMenuCheckboxItem
                          className={TOUCH_ITEM}
                          checked={filters.noTerminal === true}
                          disabled={screenless === 0 && !filters.noTerminal}
                          onSelect={keepOpen}
                          onCheckedChange={(checked) =>
                            setFilters({ noTerminal: checked === true })
                          }
                        >
                          <span className="min-w-0 flex-1 truncate">
                            {TERMINAL.noTerminalFilter}
                          </span>
                          <Count n={screenless} needs={false} />
                        </DropdownMenuCheckboxItem>
                      </>
                    )}
                    <DropdownMenuSeparator />
                    <DropdownMenuLabel className={LABEL}>{TERMINAL.projects}</DropdownMenuLabel>
                    <div className="max-h-[min(18rem,40dvh)] overflow-y-auto overscroll-contain">
                      {projects.map((c) => (
                        <DropdownMenuCheckboxItem
                          key={c.key}
                          className={TOUCH_ITEM}
                          checked={filters.projects.includes(c.key)}
                          onSelect={keepOpen}
                          onCheckedChange={() =>
                            setFilters({ projects: toggled(filters.projects, c.key) })
                          }
                        >
                          <span className="min-w-0 flex-1 truncate">{c.label}</span>
                          <Count n={c.count} needs={c.needs > 0} />
                        </DropdownMenuCheckboxItem>
                      ))}
                    </div>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
                {/* Grouping and ordering: Advanced mode's (lib/modes.ts PARTS). */}
                {viewShown && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuLabel className={LABEL}>{TERMINAL.groupBy}</DropdownMenuLabel>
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
                    {inTeams && partShows('teamsFirst', ctx) && (
                      <DropdownMenuCheckboxItem
                        className={TOUCH_ITEM}
                        title={TEAM.firstNote}
                        checked={view.teamsFirst !== false}
                        onSelect={keepOpen}
                        onCheckedChange={(first) =>
                          onView({ ...view, teamsFirst: first === true ? undefined : false })
                        }
                      >
                        {TEAM.first}
                      </DropdownMenuCheckboxItem>
                    )}
                    <DropdownMenuSeparator />
                    <DropdownMenuLabel className={LABEL}>{TERMINAL.orderBy}</DropdownMenuLabel>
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
                    {groupKeys.length > 0 && (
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
                  </>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger inset className={TOUCH_ITEM}>
                    {TERMINAL.density.label}
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    <DropdownMenuRadioGroup
                      value={density}
                      onValueChange={(value) => {
                        const next = DENSITIES.find((d) => d === value);
                        if (next) saveSetting({ sessionsDensity: next });
                      }}
                    >
                      {DENSITIES.map((d) => (
                        <DropdownMenuRadioItem
                          key={d}
                          value={d}
                          className={TOUCH_ITEM}
                          onSelect={keepOpen}
                        >
                          {TERMINAL.density[d]}
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild inset className={TOUCH_ITEM}>
                  <Link to="/blocked" className="text-inherit no-underline">
                    {REFUSED_LIST}
                  </Link>
                </DropdownMenuItem>
                {filtering && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      inset
                      className={TOUCH_ITEM}
                      onSelect={() => setFilters(NO_FILTERS)}
                    >
                      {TERMINAL.clearFilters}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
        {onNew && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                data-new-session=""
                aria-label={TERMINAL.newSession}
                aria-keyshortcuts="n"
                className={BUTTON}
                onClick={(event) => onNew(event.currentTarget)}
              >
                <Plus aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{TERMINAL.newSession} (N)</TooltipContent>
          </Tooltip>
        )}
      </div>
      {notice}

      {chips.length > 0 && (
        <div data-list-chips="" className="flex flex-wrap items-center gap-1 px-3 pt-2 pb-1">
          {chips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              onClick={chip.remove}
              aria-label={TERMINAL.removeFilter(chip.label)}
              className="inline-flex h-6 max-w-full items-center gap-1 rounded-sm bg-tint pr-1.5 pl-2 text-tint-ink text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11 pointer-coarse:pr-3 pointer-coarse:pl-3.5"
            >
              <span className="truncate">{chip.label}</span>
              <X aria-hidden="true" className="size-3 shrink-0" />
            </button>
          ))}
          {clearByChips && <ClearFilters onClick={() => setFilters(NO_FILTERS)} />}
        </div>
      )}
      {hiddenNotice && (
        <div className="mx-3 my-1 flex items-center gap-2 rounded-md bg-fill py-1 pr-1 pl-3 text-xs">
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
      className="h-6 shrink-0 px-2 text-muted-foreground pointer-coarse:h-11 pointer-coarse:px-3"
      onClick={onClick}
    >
      {TERMINAL.clearFilters}
    </Button>
  );
}

function Count({ n, needs }: { n: number; needs: boolean }) {
  return <span className={cn('fact ml-auto shrink-0', needs && 'text-waiting-ink')}>{n}</span>;
}
