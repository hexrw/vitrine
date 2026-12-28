// The Improvements page (docs/improvements.md, "The pages"): every suggestion sessions, the
// owner and Vitrine filed, in tabs by state, narrowed by target, project, session and source and
// by a search; a row opens its details, its menu and w withdraw a waiting one.
import type { SuggestionEntry, SuggestionSource, SuggestionTarget } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useRouter, useSearch } from '@tanstack/react-router';
import { Lightbulb, Search, Settings, TriangleAlert } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { boardQuery, projectsQuery, settingsQuery } from '@/api/queries';
import { suggestionsQuery } from '@/api/suggestions';
import { EmptyLine, EmptyState } from '@/components/empty-state';
import { oneTabStop } from '@/components/one-tab-stop';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { MoreButton, type RowMenuControl, useRowMenu } from '@/components/row-menu';
import { SkipTarget } from '@/components/skip-links';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { OnMac } from '@/features/remote/on-mac';
import { useShortcuts } from '@/features/shortcuts/registry';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import { ago } from '@/lib/format';
import { DECIDE, IMPROVE } from '@/lib/glossary-improvements';
import {
  type Choice,
  canDelete,
  canWithdraw,
  filterChoices,
  type ImprovementAction,
  type ImprovementFilters,
  type ImprovementTab,
  type ImproveView,
  improvementRow,
  improvementTabs,
  isFiltered,
  type Names,
  NO_FILTERS,
  shownSuggestions,
} from '@/lib/improvements';
import { stepTo } from '@/lib/inbox';
import { sessionName } from '@/lib/names';
import { focusAfter } from '@/lib/row-menu';
import { BatchesView } from './batches-view';
import { ReviewerPanel } from './reviewer-panel';
import { RulesView } from './rules-view';
import {
  copyChange,
  StateChip,
  SuggestionDetails,
  SuggestionMenu,
  useDelete,
  useWithdraw,
} from './suggestion-parts';

const ANY = '*';

const focusRow = (id: string | null) =>
  requestAnimationFrame(() => {
    if (!id) return;
    const row = document.querySelector<HTMLElement>(`[data-suggestion-row="${CSS.escape(id)}"]`);
    row?.focus();
    row?.scrollIntoView({ block: 'nearest' });
  });

const focusedRow = (): string | null =>
  document.activeElement?.closest('[data-suggestion]')?.getAttribute('data-suggestion') ?? null;

/** The rows are one Tab stop: ↑ ↓ move between them, Tab walks the one in focus, then out. */
const ROW_KEYS = oneTabStop({
  items: '[data-suggestion-row]',
  current: ['[data-suggestion-row][aria-expanded="true"]', '[data-suggestion-row]'],
  keepTab: '[data-suggestion]',
});

function Filter<V extends string>({
  label,
  any,
  value,
  choices,
  onChange,
}: {
  label: string;
  any: string;
  value: V | null;
  choices: readonly Choice<V>[];
  onChange: (value: V | null) => void;
}) {
  if (choices.length < 2 && value === null) return null;
  return (
    <Select value={value ?? ANY} onValueChange={(v) => onChange(v === ANY ? null : (v as V))}>
      <SelectTrigger size="sm" aria-label={label} className="h-7 min-w-32 max-w-56 bg-fill">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ANY}>{any}</SelectItem>
        {choices.map((c) => (
          <SelectItem key={c.value} value={c.value}>
            {c.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function Row({
  entry,
  names,
  open,
  now,
  menu,
  withdrawing,
  deleting,
  onToggle,
  onWithdraw,
  onDelete,
  onFirst,
}: {
  entry: SuggestionEntry;
  names: Names;
  open: boolean;
  now: number;
  menu: RowMenuControl<SuggestionEntry>;
  withdrawing: boolean;
  deleting: boolean;
  onToggle: () => void;
  onWithdraw: () => void;
  onDelete: () => void;
  onFirst: () => void;
}) {
  const bodyId = useId();
  const row = improvementRow(entry, names);
  return (
    <li data-suggestion={entry.id} className="group/row relative" {...menu.triggers(entry)}>
      <div className="flex items-start gap-3 px-3 py-3 sm:px-4">
        <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] gap-1">
          <button
            type="button"
            data-suggestion-row={entry.id}
            data-row-focus=""
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={onToggle}
            className="-mx-1 truncate rounded-md px-1 text-left leading-6 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {row.change}
          </button>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-muted-foreground text-xs">
            <StateChip state={entry.state} />
            <span>{row.target}</span>
            <span>{row.from}</span>
            {row.session && (
              <Link
                to="/s/$id"
                params={{ id: row.session.id }}
                className="min-w-0 max-w-[20rem] truncate text-link no-underline hover:underline"
              >
                {row.session.name}
              </Link>
            )}
            {row.duplicateOf && (
              <button
                type="button"
                onClick={onFirst}
                className="text-link outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                {IMPROVE.sameAs}
              </button>
            )}
            {row.suspicious && (
              <span className="inline-flex items-center gap-1 text-destructive">
                <TriangleAlert aria-hidden="true" className="size-3.5" />
                {IMPROVE.suspicious}
              </span>
            )}
          </p>
          <div id={bodyId} hidden={!open} className="mt-2">
            {open && (
              <SuggestionDetails
                entry={entry}
                row={row}
                now={now}
                withdrawing={withdrawing}
                onWithdraw={onWithdraw}
                deleting={deleting}
                onDelete={onDelete}
                onFirst={onFirst}
              />
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <time
            dateTime={new Date(row.when).toISOString()}
            className="mr-1 text-muted-foreground text-xs tabular-nums"
          >
            {ago(row.when, now)}
          </time>
          <MoreButton
            name={row.change}
            expanded={menu.isOpenFor(entry)}
            onOpen={(button) => menu.openAt(entry, button, 'button')}
            className="pointer-coarse:size-11"
          />
        </div>
      </div>
    </li>
  );
}

const VIEWS: readonly ImproveView[] = ['suggestions', 'batches', 'reviewer', 'rules'];

export function ImprovementsPage() {
  useDocumentTitle(IMPROVE.page);
  const now = useNow();
  const router = useRouter();
  const search = useSearch({ from: '/improvements' });
  const navigate = useNavigate({ from: '/improvements' });
  const view: ImproveView = search.view ?? 'suggestions';
  const setView = (v: ImproveView) =>
    void navigate({
      search: v === 'suggestions' ? {} : { view: v },
      replace: true,
    });
  const settings = useQuery(settingsQuery).data?.settings;
  const off = settings?.improvements === false;
  const query = useQuery({ ...suggestionsQuery, enabled: !off });
  const board = useQuery(boardQuery).data;
  const projects = useQuery(projectsQuery).data?.projects;
  const names: Names = useMemo(
    () => ({
      sessions: new Map((board?.sessions ?? []).map((s) => [s.id, sessionName(s)])),
      projects: new Map((projects ?? []).map((p) => [p.id, p.name])),
    }),
    [board, projects],
  );
  const [tab, setTab] = useState<ImprovementTab>('new');
  const [filters, setFilters] = useState<ImprovementFilters>(NO_FILTERS);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const menu = useRowMenu<SuggestionEntry>((a, b) => a.id === b.id);
  const withdraw = useWithdraw();
  const remove = useDelete();
  // The suggestion whose Delete waits for the owner's yes.
  const [deleting, setDeleting] = useState<SuggestionEntry | null>(null);

  const all = query.data?.suggestions ?? [];
  const tabs = improvementTabs(all, tab);
  const shown = shownSuggestions(all, tab, filters, names);
  const choices = filterChoices(all, names);
  const ids = shown.map((e) => e.id);
  const set = (patch: Partial<ImprovementFilters>) => setFilters((f) => ({ ...f, ...patch }));

  const toggle = (e: SuggestionEntry) =>
    setOpen((before) => {
      const next = new Set(before);
      if (next.has(e.id)) next.delete(e.id);
      else next.add(e.id);
      return next;
    });
  const showFirst = (e: SuggestionEntry) => {
    const first = all.find((x) => x.id === e.duplicateOf);
    if (!first) return;
    setTab(first.state);
    setFilters(NO_FILTERS);
    setOpen((before) => new Set(before).add(first.id));
    focusRow(first.id);
  };
  const doWithdraw = (e: SuggestionEntry) => {
    if (!canWithdraw(e.state)) return;
    // It leaves this tab: the focus goes on to the next row.
    if (tab !== 'all' && focusedRow() === e.id) focusRow(focusAfter(ids, [e.id]));
    withdraw.run(e);
  };
  const askDelete = (e: SuggestionEntry) => {
    if (canDelete(e.state)) setDeleting(e);
  };
  const doDelete = (e: SuggestionEntry) => {
    // It leaves the list: the focus goes on to the next row.
    if (focusedRow() === e.id) focusRow(focusAfter(ids, [e.id]));
    remove.run(e);
  };
  const run = (e: SuggestionEntry, id: ImprovementAction) => {
    switch (id) {
      case 'open':
        toggle(e);
        return;
      case 'session':
        if (e.sessionId) void router.navigate({ to: '/s/$id', params: { id: e.sessionId } });
        return;
      case 'first':
        showFirst(e);
        return;
      case 'copy':
        copyChange(e);
        return;
      case 'withdraw':
        doWithdraw(e);
        return;
      case 'delete':
        askDelete(e);
        return;
    }
  };

  const withRow = (fn: (e: SuggestionEntry) => void) => () => {
    const id = focusedRow();
    const e = id ? shown.find((x) => x.id === id) : undefined;
    if (!e) return false;
    fn(e);
  };
  useShortcuts(off || view !== 'suggestions' ? null : 'improvements', {
    'improvements.next': () => focusRow(stepTo(ids, focusedRow(), 1)),
    'improvements.prev': () => focusRow(stepTo(ids, focusedRow(), -1)),
    'improvements.withdraw': withRow(doWithdraw),
    'improvements.delete': withRow(askDelete),
  });

  const body = () => {
    if (off) {
      return (
        <p data-improvements-off="" className="mt-4 max-w-[70ch] text-muted-foreground text-sm">
          {IMPROVE.off}{' '}
          <Link
            to="/settings"
            search={{ q: IMPROVE.page }}
            className="inline-flex items-center gap-1 text-link no-underline hover:underline"
          >
            <Settings aria-hidden="true" className="size-3.5" />
            {IMPROVE.turnOn}
          </Link>
        </p>
      );
    }
    if (view === 'batches') {
      return (
        <BatchesView
          names={names}
          now={now}
          first={search.batch}
          ask={search.ask === 'rest'}
          askApply={search.ask === 'apply'}
        />
      );
    }
    if (view === 'reviewer') {
      const ask = search.ask === 'review' || search.ask === 'audit' ? search.ask : null;
      return <ReviewerPanel now={now} ask={ask} />;
    }
    // The rules' sizes and costs, and Prune now, are read and started on the Mac alone.
    if (view === 'rules')
      return (
        <OnMac>
          <RulesView now={now} ask={search.ask === 'prune'} />
        </OnMac>
      );
    if (query.isError) {
      return <p className="mt-4 text-destructive text-sm">{IMPROVE.loadFailed}</p>;
    }
    if (query.data && all.length === 0) {
      return (
        <EmptyState icon={Lightbulb} title={IMPROVE.empty}>
          <p>{IMPROVE.emptyAbout}</p>
          <p className="mt-3 text-xs">{IMPROVE.exampleLabel}</p>
          <code
            data-example=""
            className="mt-1 block max-w-full whitespace-pre-wrap break-words rounded-lg bg-fill px-3 py-2 text-left font-mono text-foreground text-xs"
          >
            {IMPROVE.example}
          </code>
        </EmptyState>
      );
    }
    if (!query.data) return null;
    return (
      <>
        <Tabs value={tab} onValueChange={(v) => setTab(v as ImprovementTab)} className="mt-4">
          <TabsList aria-label={IMPROVE.tabs} className="h-auto flex-wrap bg-fill">
            {tabs.map((t) => (
              <TabsTrigger key={t.tab} value={t.tab} data-tab={t.tab} className="px-3">
                {t.label}{' '}
                <span className="text-muted-foreground tabular-nums" data-tab-count="">
                  {t.count}
                </span>
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <search aria-label={IMPROVE.filters} className="mt-3 flex flex-wrap items-center gap-2">
          <div className="relative w-full max-w-64">
            <Search
              aria-hidden="true"
              className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-2 size-3.5 text-muted-foreground"
            />
            <Input
              type="search"
              value={filters.q}
              onChange={(event) => set({ q: event.target.value })}
              placeholder={IMPROVE.search}
              aria-label={IMPROVE.search}
              className="h-7 pl-7 text-sm"
            />
          </div>
          <Filter<SuggestionTarget>
            label={IMPROVE.filterBy.target}
            any={IMPROVE.any.target}
            value={filters.target}
            choices={choices.target}
            onChange={(target) => set({ target })}
          />
          <Filter
            label={IMPROVE.filterBy.project}
            any={IMPROVE.any.project}
            value={filters.project}
            choices={choices.project}
            onChange={(project) => set({ project })}
          />
          <Filter
            label={IMPROVE.filterBy.session}
            any={IMPROVE.any.session}
            value={filters.session}
            choices={choices.session}
            onChange={(session) => set({ session })}
          />
          <Filter<SuggestionSource>
            label={IMPROVE.filterBy.source}
            any={IMPROVE.any.source}
            value={filters.source}
            choices={choices.source}
            onChange={(source) => set({ source })}
          />
          {isFiltered(filters) && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7"
              onClick={() => setFilters(NO_FILTERS)}
            >
              {IMPROVE.clear}
            </Button>
          )}
        </search>
        {shown.length === 0 ? (
          <EmptyLine className="mt-4">
            {isFiltered(filters)
              ? IMPROVE.noMatch
              : IMPROVE.noneIn(tabs.find((t) => t.tab === tab)?.label ?? '')}
          </EmptyLine>
        ) : (
          <div
            className="relative mt-3"
            data-page-list='[data-suggestion-row][aria-expanded="true"]'
            {...ROW_KEYS}
          >
            <SkipTarget />
            <ul aria-label={IMPROVE.page} className="card divide-y overflow-hidden">
              {shown.map((e) => (
                <Row
                  key={e.id}
                  entry={e}
                  names={names}
                  open={open.has(e.id)}
                  now={now}
                  menu={menu}
                  withdrawing={withdraw.pending === e.id}
                  deleting={remove.pending === e.id}
                  onToggle={() => toggle(e)}
                  onWithdraw={() => doWithdraw(e)}
                  onDelete={() => askDelete(e)}
                  onFirst={() => showFirst(e)}
                />
              ))}
            </ul>
          </div>
        )}
      </>
    );
  };

  return (
    <PageFrame crumb={IMPROVE.page} underBoard={false}>
      <SuggestionMenu menu={menu} isOpen={(e) => open.has(e.id)} run={run} />
      <PageTitle>{IMPROVE.page}</PageTitle>
      {!off && (
        <Tabs
          value={view}
          onValueChange={(v) => setView(VIEWS.find((x) => x === v) ?? 'suggestions')}
          className="mt-2"
        >
          <TabsList aria-label={DECIDE.views}>
            {VIEWS.map((v) => (
              <TabsTrigger key={v} value={v} data-view={v} className="px-3">
                {DECIDE.view[v]}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      )}
      {body()}
      <AlertDialog open={deleting !== null} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{IMPROVE.deleteTitle}</AlertDialogTitle>
            <AlertDialogDescription>{IMPROVE.deleteBody}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{IMPROVE.deleteCancel}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (deleting) doDelete(deleting);
                setDeleting(null);
              }}
            >
              {IMPROVE.delete}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageFrame>
  );
}
