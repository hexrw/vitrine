// The plugins as the list shows them, under their marketplace's heading (which folds, and has a
// button that refreshes its catalogue); each row with its name, its description on a second line,
// whether it is installed, off or behind its catalogue, and its version at the end. Above them the
// controls, as the Skills list has them: the text filter, the Filters menu (states and
// marketplaces, several at once, with their counts) and a chip for each filter on. On a touch
// screen every row, heading and control is 44px tall.
import type { PluginMarketplace, PluginSummary } from '@shared/types';
import { Link } from '@tanstack/react-router';
import { ChevronRight, ListFilter, RefreshCw, Search, X } from 'lucide-react';
import type { RefObject } from 'react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { PLUGINS, SKILLS } from '@/lib/glossary-skills';
import {
  hasPluginFilters,
  marketplaceChoices,
  NO_PLUGIN_FILTERS,
  PLUGIN_STATE_FILTERS,
  type PluginFilters,
  type PluginGroup,
  type PluginView,
  pluginLabel,
  stateCounts,
} from '@/lib/plugins-list';
import { cn } from '@/lib/utils';

const TOUCH_ITEM = 'pointer-coarse:min-h-11';
const keepOpen = (event: Event) => event.preventDefault();

/** A row's link, by plugin id. */
export const pluginLink = (id: string) =>
  document.querySelector<HTMLElement>(`[data-plugin-link="${globalThis.CSS.escape(id)}"]`);

export function PluginControls({
  view,
  onView,
  plugins,
  marketplaces,
  groupKeys,
  inputRef,
  shown,
  onSubmit,
  onLeave,
}: {
  view: PluginView;
  onView: (view: PluginView) => void;
  plugins: readonly PluginSummary[];
  marketplaces: readonly PluginMarketplace[];
  groupKeys: readonly string[];
  inputRef: RefObject<HTMLInputElement | null>;
  shown: number;
  onSubmit: () => void;
  onLeave: () => void;
}) {
  const filters = view.filters;
  const setFilters = (patch: Partial<PluginFilters>) =>
    onView({ ...view, filters: { ...filters, ...patch } });
  const counts = stateCounts(plugins);
  const markets = marketplaceChoices(plugins, marketplaces);
  const on = filters.states.length + filters.marketplaces.length;
  const filtering = hasPluginFilters(filters);
  const folded = groupKeys.length > 0 && groupKeys.every((k) => view.collapsed.includes(k));
  const chips = [
    ...filters.states.map((s) => ({
      key: `state:${s}`,
      label: PLUGINS.state[s],
      remove: () => setFilters({ states: filters.states.filter((x) => x !== s) }),
    })),
    ...filters.marketplaces.map((m) => ({
      key: `market:${m}`,
      label: m,
      remove: () => setFilters({ marketplaces: filters.marketplaces.filter((x) => x !== m) }),
    })),
  ];
  const toggle = <T extends string>(list: readonly T[], value: T): T[] =>
    list.includes(value) ? list.filter((x) => x !== value) : [...list, value];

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
            aria-label={PLUGINS.filterLabel}
            placeholder={PLUGINS.filterPlaceholder}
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
            {filtering ? SKILLS.shown(shown, plugins.length) : ''}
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
            <DropdownMenuLabel className="text-muted-foreground text-xs">
              {PLUGINS.states}
            </DropdownMenuLabel>
            {PLUGIN_STATE_FILTERS.map((s) => (
              <DropdownMenuCheckboxItem
                key={s}
                className={TOUCH_ITEM}
                checked={filters.states.includes(s)}
                onSelect={keepOpen}
                onCheckedChange={() => setFilters({ states: toggle(filters.states, s) })}
              >
                <span className="min-w-0 flex-1 truncate">{PLUGINS.state[s]}</span>
                <Count n={counts[s]} />
              </DropdownMenuCheckboxItem>
            ))}
            {markets.length > 1 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-muted-foreground text-xs">
                  {PLUGINS.marketplaces}
                </DropdownMenuLabel>
                <div className="max-h-[min(20rem,45dvh)] overflow-y-auto overscroll-contain">
                  {markets.map((m) => (
                    <DropdownMenuCheckboxItem
                      key={m.key}
                      className={TOUCH_ITEM}
                      checked={filters.marketplaces.includes(m.key)}
                      onSelect={keepOpen}
                      onCheckedChange={() =>
                        setFilters({ marketplaces: toggle(filters.marketplaces, m.key) })
                      }
                    >
                      <span className="min-w-0 flex-1 truncate">{m.label}</span>
                      <Count n={m.count} />
                    </DropdownMenuCheckboxItem>
                  ))}
                </div>
              </>
            )}
            {groupKeys.length > 1 && (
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
            {filtering && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className={TOUCH_ITEM}
                  onSelect={() => setFilters(NO_PLUGIN_FILTERS)}
                >
                  <X aria-hidden="true" /> {SKILLS.clearFilters}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {chips.length > 0 && (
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
        </div>
      )}
    </search>
  );
}

function Count({ n }: { n: number }) {
  return <span className="shrink-0 text-muted-foreground text-xs tabular-nums">{n}</span>;
}

export function PluginList({
  groups,
  selected,
  refreshing,
  canRefresh,
  onToggleGroup,
  onRefresh,
}: {
  groups: readonly PluginGroup[];
  selected: string | null;
  /** The marketplace being refreshed, if one is. */
  refreshing: string | null;
  canRefresh: boolean;
  onToggleGroup: (key: string) => void;
  onRefresh: (name: string) => void;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
      {groups.map((group) => (
        <section key={group.key} aria-label={group.key} data-group={group.key}>
          <div className="sticky top-0 z-[2] flex min-w-0 items-center gap-1 bg-card pt-0.5">
            <h2 className="min-w-0 flex-1">
              <button
                type="button"
                aria-expanded={!group.collapsed}
                data-group-heading={group.key}
                onClick={() => onToggleGroup(group.key)}
                className="flex h-6 w-full min-w-0 items-center gap-1.5 rounded-lg px-2 text-left outline-none hover:bg-fill/60 focus-visible:ring-2 focus-visible:ring-ring/50 pointer-coarse:h-11"
              >
                <ChevronRight
                  aria-hidden="true"
                  className={cn(
                    'size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 ease-out-soft',
                    !group.collapsed && 'rotate-90',
                  )}
                />
                <span className="min-w-0 truncate font-semibold text-[0.8125rem]">{group.key}</span>
                <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                  <span className="sr-only">, </span>
                  {group.plugins.length}
                  <span className="sr-only">
                    {' '}
                    {group.plugins.length === 1 ? 'plugin' : 'plugins'}
                  </span>
                </span>
                {group.updates > 0 && (
                  <span className="shrink-0 rounded-md bg-tint px-1.5 font-medium text-[0.6875rem] text-tint-ink leading-4">
                    {PLUGINS.updates(group.updates)}
                  </span>
                )}
                {group.collapsed && group.plugins.some((p) => p.id === selected) && (
                  <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-primary" />
                )}
              </button>
            </h2>
            {canRefresh && group.marketplace?.known && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={PLUGINS.refresh(group.key)}
                    disabled={refreshing !== null}
                    onClick={() => onRefresh(group.key)}
                    className="size-6 shrink-0 text-muted-foreground pointer-coarse:size-11"
                  >
                    <RefreshCw
                      aria-hidden="true"
                      className={cn('size-3.5', refreshing === group.key && 'animate-spin')}
                    />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{PLUGINS.refreshHint}</TooltipContent>
              </Tooltip>
            )}
          </div>
          {!group.collapsed && group.marketplace?.problem && (
            <p className="px-3 pb-1 text-muted-foreground text-xs">
              {PLUGINS.problem[group.marketplace.problem]}
            </p>
          )}
          {!group.collapsed && group.plugins.length > 0 && (
            <ul aria-label={group.key} className="grid grid-cols-[minmax(0,1fr)]">
              {group.plugins.map((p) => (
                <Row key={p.id} plugin={p} active={p.id === selected} />
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}

function Row({ plugin, active }: { plugin: PluginSummary; active: boolean }) {
  const installed = plugin.installs.find((i) => i.scope === 'user') ?? plugin.installs[0];
  const version = installed?.version ?? plugin.version;
  const off = plugin.state === 'off';
  return (
    <li className="min-w-0">
      <Link
        to="/skills/plugins/{-$plugin}"
        params={{ plugin: plugin.id }}
        data-plugin-link={plugin.id}
        data-active={active}
        aria-current={active ? 'page' : undefined}
        className="flex min-w-0 flex-col rounded-xl px-3 py-1 text-foreground no-underline outline-none transition-colors hover:bg-fill/60 focus-visible:ring-2 focus-visible:ring-ring/50 data-[active=true]:bg-fill pointer-coarse:py-2"
      >
        <span className="flex min-w-0 items-baseline gap-1.5 text-[0.875rem] leading-5">
          <span className={cn('min-w-0 flex-1 truncate font-medium', off && 'opacity-60')}>
            {pluginLabel(plugin)}
          </span>
          {plugin.state === 'on' && (
            <span className="shrink-0 self-center rounded-md bg-fill px-1.5 font-medium text-[0.6875rem] text-foreground leading-4">
              {PLUGINS.onMark}
            </span>
          )}
          {off && (
            <span className="shrink-0 self-center rounded-md bg-fill px-1.5 font-medium text-[0.6875rem] text-muted-foreground leading-4">
              {PLUGINS.offMark}
            </span>
          )}
          {plugin.update && (
            <span className="shrink-0 self-center rounded-md bg-tint px-1.5 font-medium text-[0.6875rem] text-tint-ink leading-4">
              {PLUGINS.updateMark}
            </span>
          )}
          {version && (
            <span className="max-w-[6rem] shrink-0 truncate text-muted-foreground text-xs tabular-nums">
              {version}
            </span>
          )}
        </span>
        <span
          className={cn(
            'truncate text-xs leading-4',
            plugin.description ? 'text-muted-foreground' : 'text-muted-foreground/70 italic',
            off && 'opacity-60',
          )}
        >
          {plugin.listed ? (plugin.description ?? plugin.id) : PLUGINS.unlisted}
        </span>
      </Link>
    </li>
  );
}
