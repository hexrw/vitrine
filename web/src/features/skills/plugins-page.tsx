// The Skills page's Plugins view: the marketplaces Claude Code knows on this machine and every
// plugin they offer, grouped by marketplace, with a summary over the list (how many, how many
// installed, how many behind their catalogue: a button that shows only those), and the chosen
// plugin beside the list (plugin-detail.tsx), or, while none is open, the marketplaces themselves:
// where each comes from, when it was last fetched, and a button that refreshes it. It shares the
// Skills view's split, header tabs and keys: j and k move through the list, / filters it, o folds
// a marketplace.
import type { PluginsResponse } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { PackageSearch, RefreshCw, SearchX, Store } from 'lucide-react';
import { useDeferredValue, useRef } from 'react';
import { pluginsQuery } from '@/api/skills';
import { AppHeader } from '@/components/app-header';
import { EmptyLine, EmptyState } from '@/components/empty-state';
import { ListDetail } from '@/components/list-detail';
import { GROUP } from '@/components/page-group';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { onlyOnMac } from '@/features/remote/caller';
import { OnMac } from '@/features/remote/on-mac';
import { useShortcuts } from '@/features/shortcuts/registry';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import { useStored } from '@/hooks/use-stored';
import { ago } from '@/lib/format';
import { PLUGINS, SKILLS } from '@/lib/glossary-skills';
import {
  filterPlugins,
  groupPlugins,
  hasPluginFilters,
  NO_PLUGIN_FILTERS,
  type PluginFilters,
  parsePluginView,
  pluginLabel,
  pluginViewWord,
  sortPlugins,
  updateCount,
  visiblePluginIds,
} from '@/lib/plugins-list';
import { stepSkill } from '@/lib/skills-list';
import { cn } from '@/lib/utils';
import { useMarketplaceRefresh } from './plugin-actions';
import { PluginDetail } from './plugin-detail';
import { PluginControls, PluginList, pluginLink } from './plugin-list';
import { SkillsTabs } from './skills-tabs';

/** One line (it wraps on a phone) over the list and the plugin. */
function PluginSummaryLine({
  data,
  updatesOn,
  onUpdates,
  className,
}: {
  data: PluginsResponse;
  updatesOn: boolean;
  onUpdates: (on: boolean) => void;
  className?: string;
}) {
  const updates = updateCount(data.plugins);
  const installed = data.plugins.filter((p) => p.state !== 'available').length;
  return (
    <section
      aria-label={PLUGINS.summary}
      className={cn('flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm', className)}
    >
      <p className="min-w-0">
        <span className="font-semibold tabular-nums">
          {PLUGINS.counts(data.plugins.length, data.marketplaces.length)}
        </span>
        <span className="text-muted-foreground">, {PLUGINS.installed(installed)}</span>
      </p>
      <span className="ml-auto flex items-center gap-1.5">
        {updates === 0 ? (
          <span className="text-muted-foreground text-sm">{PLUGINS.upToDate}</span>
        ) : (
          <Button
            variant="secondary"
            size="sm"
            aria-pressed={updatesOn}
            title={updatesOn ? PLUGINS.updatesAll : PLUGINS.updatesShow}
            onClick={() => onUpdates(!updatesOn)}
            className={cn(
              'h-7 gap-1.5 bg-fill px-3 tabular-nums pointer-coarse:h-11',
              updatesOn && 'bg-fill-strong text-foreground',
            )}
          >
            <RefreshCw aria-hidden="true" />
            {PLUGINS.updates(updates)}
          </Button>
        )}
      </span>
    </section>
  );
}

/** Beside the list while no plugin is open: the marketplaces, each with a refresh. */
function MarketplaceOverview({
  data,
  now,
  refreshing,
  onRefresh,
}: {
  data: PluginsResponse;
  now: number;
  refreshing: string | null;
  onRefresh: (name: string) => void;
}) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 sm:px-6">
      <div className="grid grid-cols-[minmax(0,1fr)] max-w-[72ch] gap-6">
        <p className="text-muted-foreground">{PLUGINS.pickOne}</p>
        <section
          aria-labelledby="plugin-marketplaces"
          className="grid grid-cols-[minmax(0,1fr)] gap-3"
        >
          <h2 id="plugin-marketplaces" className="type-section">
            {PLUGINS.marketplaces}
          </h2>
          <ul className={cn(GROUP, 'grid grid-cols-[minmax(0,1fr)]')}>
            {data.marketplaces.map((m) => {
              const installed = data.plugins.filter(
                (p) => p.marketplace === m.name && p.state !== 'available',
              ).length;
              return (
                <li
                  key={m.name}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 rounded-sm px-2 py-2"
                >
                  <div className="grid min-w-0 gap-0.5 text-sm">
                    <span className="break-words font-medium">{m.name}</span>
                    {m.description && <span className="break-words">{m.description}</span>}
                    <span className="break-all text-muted-foreground">
                      {PLUGINS.marketplaceFrom(m.source, m.from)}
                    </span>
                    <span className="text-muted-foreground">
                      {PLUGINS.marketplaceCounts(m.plugins, installed)}
                      {m.updatedAt ? `, ${PLUGINS.refreshedAt(ago(m.updatedAt, now))}` : ''}
                    </span>
                    {m.autoUpdate && (
                      <span className="text-muted-foreground">{PLUGINS.autoUpdate}</span>
                    )}
                    {m.problem && <span className="font-medium">{PLUGINS.problem[m.problem]}</span>}
                    {!m.known && <span className="font-medium">{PLUGINS.unknown}</span>}
                  </div>
                  {m.known && data.command && !onlyOnMac() && (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={refreshing !== null}
                      onClick={() => onRefresh(m.name)}
                      aria-label={PLUGINS.refresh(m.name)}
                      title={PLUGINS.refreshHint}
                      className="gap-1.5 pointer-coarse:h-11"
                    >
                      <RefreshCw
                        aria-hidden="true"
                        className={cn(refreshing === m.name && 'animate-spin')}
                      />
                      <span className="max-sm:sr-only">{PLUGINS.refreshWord}</span>
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="text-muted-foreground text-sm">{PLUGINS.when}</p>
          <OnMac>
            {!data.command && <p className="font-semibold text-sm">{PLUGINS.noCommand}</p>}
          </OnMac>
        </section>
      </div>
    </div>
  );
}

export function PluginsPage({ id }: { id: string | null }) {
  useDocumentTitle(PLUGINS.page);
  const navigate = useNavigate();
  const now = useNow();
  const list = useQuery(pluginsQuery);
  const plugins = list.data?.plugins ?? [];
  const marketplaces = list.data?.marketplaces ?? [];
  const current = id ? plugins.find((p) => p.id === id) : undefined;
  const paneOpen = id !== null;
  const refresh = useMarketplaceRefresh();

  const [view, setView] = useStored('vitrine.plugins.view', parsePluginView, pluginViewWord);
  const query = useDeferredValue(view.filters.query);
  const filters = { ...view.filters, query };
  const filtered = filterPlugins(plugins, filters);
  const groups = groupPlugins(
    sortPlugins(filtered),
    marketplaces,
    view.collapsed,
    !hasPluginFilters(filters),
  );
  const shownIds = visiblePluginIds(groups);
  const filterInput = useRef<HTMLInputElement>(null);

  const setFilters = (next: PluginFilters) => setView({ ...view, filters: next });
  const toggleGroup = (key: string) =>
    setView({
      ...view,
      collapsed: view.collapsed.includes(key)
        ? view.collapsed.filter((k) => k !== key)
        : [...view.collapsed, key],
    });
  const go = (to: string | null, replace = false) =>
    void navigate({
      to: '/skills/plugins/{-$plugin}',
      params: { plugin: to ?? undefined },
      replace,
    });
  const choose = (to: string, focusRow: boolean) => {
    go(to, true);
    if (focusRow) requestAnimationFrame(() => pluginLink(to)?.focus());
  };
  const inList = () =>
    document.activeElement?.closest('[data-plugin-link], [data-group-heading]') != null;
  const step = (by: 1 | -1) => {
    const focused = document.activeElement?.getAttribute('data-plugin-link') ?? null;
    const next = stepSkill(shownIds, focused ?? id, by);
    if (next) choose(next, inList());
  };
  const foldGroup = () => {
    const heading = document.activeElement?.getAttribute('data-group-heading');
    const key = heading ?? current?.marketplace ?? null;
    if (!key) return false;
    toggleGroup(key);
  };
  const backToList = () => {
    const target = (id && shownIds.includes(id) ? id : shownIds[0]) ?? null;
    if (target) pluginLink(target)?.focus();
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
  const updatesOn = view.filters.states.length === 1 && view.filters.states[0] === 'update';

  const nav = (
    <nav aria-label={PLUGINS.list} className="flex h-full min-h-0 w-full flex-col">
      {list.data && plugins.length > 0 && (
        <PluginControls
          view={view}
          onView={setView}
          plugins={plugins}
          marketplaces={marketplaces}
          groupKeys={groups.map((g) => g.key)}
          inputRef={filterInput}
          shown={filtered.length}
          onSubmit={() => {
            const first = shownIds[0];
            if (first) choose(first, true);
          }}
          onLeave={backToList}
        />
      )}
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-2 pb-2 phone:px-3">
        {list.isPending ? (
          <div role="status" aria-label="Loading" className="grid gap-1 p-1">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-12 rounded-lg" />
            ))}
          </div>
        ) : list.error ? (
          <p role="alert" className="px-3 py-2 text-muted-foreground text-sm">
            {list.error.message}
          </p>
        ) : marketplaces.length === 0 ? (
          <EmptyLine bare>{PLUGINS.noneBody}</EmptyLine>
        ) : filtered.length === 0 && hasPluginFilters(filters) ? (
          <EmptyLine
            bare
            role="status"
            action={
              <Button
                variant="outline"
                size="sm"
                className="pointer-coarse:h-11"
                onClick={() => setFilters(NO_PLUGIN_FILTERS)}
              >
                {SKILLS.clearFilters}
              </Button>
            }
          >
            {PLUGINS.noMatch}
          </EmptyLine>
        ) : (
          <PluginList
            groups={groups}
            selected={id}
            refreshing={refresh.busy}
            canRefresh={list.data?.command != null && !onlyOnMac()}
            onToggleGroup={toggleGroup}
            onRefresh={refresh.run}
          />
        )}
      </div>
    </nav>
  );

  const pane = (
    <section
      aria-label={current ? PLUGINS.pane(pluginLabel(current)) : PLUGINS.overview}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
    >
      {id && current && list.data ? (
        <PluginDetail
          key={current.id}
          summary={current}
          data={list.data}
          now={now}
          onBack={() => go(null)}
        />
      ) : id && list.data ? (
        <EmptyState
          icon={SearchX}
          title={PLUGINS.goneTitle}
          className="m-auto border-0 bg-transparent"
          action={
            <Button variant="outline" onClick={() => go(null)}>
              {PLUGINS.back}
            </Button>
          }
        >
          <p>{PLUGINS.goneBody}</p>
        </EmptyState>
      ) : list.data && marketplaces.length > 0 ? (
        <MarketplaceOverview
          data={list.data}
          now={now}
          refreshing={refresh.busy}
          onRefresh={refresh.run}
        />
      ) : list.data ? (
        <EmptyState
          icon={Store}
          title={PLUGINS.noneTitle}
          className="m-auto border-0 bg-transparent"
        >
          <p>{PLUGINS.noneBody}</p>
        </EmptyState>
      ) : (
        <div className="grid flex-1 place-items-center">
          <PackageSearch aria-hidden="true" className="size-6 text-muted-foreground" />
        </div>
      )}
    </section>
  );

  return (
    // On a phone the bar at the bottom takes its part of the height (--phone-bar, app.css).
    <div
      data-ground="grouped"
      data-large-title=""
      className="flex h-dvh min-h-0 flex-col phone:h-[calc(100dvh-var(--phone-bar))]"
    >
      <AppHeader>
        <SkillsTabs current="plugins" updates={updateCount(plugins)} />
      </AppHeader>
      {list.data && plugins.length > 0 && (
        <PluginSummaryLine
          data={list.data}
          updatesOn={updatesOn}
          onUpdates={(on) => setFilters({ ...view.filters, states: on ? ['update'] : [] })}
          className={cn('border-b px-3 py-2 phone:px-4', paneOpen && 'max-md:hidden')}
        />
      )}
      <div id="main" tabIndex={-1} className="flex min-h-0 flex-1 outline-none">
        <ListDetail
          list={nav}
          detail={pane}
          open={paneOpen}
          keep="vitrine.skills.listWidth"
          from={620}
        />
      </div>
    </div>
  );
}
