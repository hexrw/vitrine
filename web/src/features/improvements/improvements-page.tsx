// The Improvements page (docs/improvements.md, "The pages"): every suggestion sessions, the
// owner and Vitrine filed, as a list with the current one's detail beside it. One row of tabs: New,
// Proposed, then the batches, the rules and the reviewer; the other states and the target, project,
// session and source are in the filters. A line's menu and w withdraw a waiting one.
import type { SuggestionEntry, SuggestionSource, SuggestionTarget } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useRouter, useSearch } from '@tanstack/react-router';
import { Lightbulb, Settings } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';
import { boardQuery, projectsQuery, settingsQuery } from '@/api/queries';
import { suggestionsQuery } from '@/api/suggestions';
import { AppHeader } from '@/components/app-header';
import { EmptyLine, EmptyState } from '@/components/empty-state';
import { FilterMenu } from '@/components/filter-menu';
import { GROUP_PAD, GROUP_ROWS, ListName, UNDER_ROW } from '@/components/group-list';
import { ListDetail } from '@/components/list-detail';
import { oneTabStop } from '@/components/one-tab-stop';
import { useRowMenu } from '@/components/row-menu';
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
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { OnMac } from '@/features/remote/on-mac';
import { useShortcuts } from '@/features/shortcuts/registry';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useMarks } from '@/hooks/use-marks';
import { useNow } from '@/hooks/use-now';
import { usePhoneLayout } from '@/hooks/use-phone';
import type { FilterGroup } from '@/lib/filter-menu';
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
  stateChoices,
  suggestionOwner,
} from '@/lib/improvements';
import { stepTo } from '@/lib/inbox';
import { sessionName } from '@/lib/names';
import { focusAfter } from '@/lib/row-menu';
import { cn } from '@/lib/utils';
import { BatchesView } from './batches-view';
import { DetailPane, detailBeside, ImprovementLine } from './improvement-line';
import { ReviewerPanel } from './reviewer-panel';
import { RulesView } from './rules-view';
import {
  copyChange,
  SuggestionDetails,
  SuggestionMenu,
  useDelete,
  useWithdraw,
} from './suggestion-parts';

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
  current: ['[data-suggestion-row][aria-current="true"]', '[data-suggestion-row]'],
  keepTab: '[data-suggestion]',
});

/** The page's one row of tabs: the two states that wait for something, then the other views. */
type PageTab = ImprovementTab | Exclude<ImproveView, 'suggestions'>;

/** One filter of the menu: every value the suggestions hold; nothing for a single one. */
function choiceGroup<V extends string>(
  label: string,
  any: string,
  value: V | null,
  choices: readonly Choice<V>[],
  onChange: (value: V | null) => void,
): FilterGroup[] {
  if (choices.length < 2 && value === null) return [];
  return [
    {
      label,
      value: value ?? '',
      none: '',
      options: [{ value: '', label: any }, ...choices],
      onChange: (v) => onChange(choices.find((c) => c.value === v)?.value ?? null),
    },
  ];
}

const OTHER_VIEWS = ['batches', 'rules', 'reviewer'] as const;

/** A tab looks as a view's chip does on To do and in the Inbox. */
const TAB =
  'h-full border-0 px-2.5 text-muted-foreground data-[state=active]:bg-fill-strong data-[state=active]:font-semibold dark:data-[state=active]:bg-fill-strong';

export function ImprovementsPage() {
  useDocumentTitle(IMPROVE.page);
  const marks = useMarks();
  // A change of a batch is open: on a phone that is a page under the list, as a suggestion is.
  const [deep, setDeep] = useState(false);
  const now = useNow();
  const router = useRouter();
  const phone = usePhoneLayout();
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
  // The line picked; beside the list the first one stands until another is.
  const [picked, setPicked] = useState<string | null>(null);
  const menu = useRowMenu<SuggestionEntry>((a, b) => a.id === b.id);
  const withdraw = useWithdraw();
  const remove = useDelete();
  // The suggestion whose Delete waits for the owner's yes.
  const [deleting, setDeleting] = useState<SuggestionEntry | null>(null);

  const all = query.data?.suggestions ?? [];
  const states = improvementTabs(all, tab);
  const shown = shownSuggestions(all, tab, filters, names);
  const choices = filterChoices(all, names);
  const ids = shown.map((e) => e.id);
  const set = (patch: Partial<ImprovementFilters>) => setFilters((f) => ({ ...f, ...patch }));

  const current = shown.find((e) => e.id === picked) ?? shown[0] ?? null;
  const isOpen = (e: SuggestionEntry) => (detailBeside() ? current?.id === e.id : picked === e.id);
  const toggle = (e: SuggestionEntry) =>
    setPicked((before) => (before === e.id && !detailBeside() ? null : e.id));
  const showFirst = (e: SuggestionEntry) => {
    const first = all.find((x) => x.id === e.duplicateOf);
    if (!first) return;
    setTab(first.state);
    setFilters(NO_FILTERS);
    setPicked(first.id);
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
    const id = focusedRow() ?? (detailBeside() ? current?.id : null);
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

  const setTabTo = (t: PageTab) => {
    const other = OTHER_VIEWS.find((v) => v === t);
    if (other) return setView(other);
    if (view !== 'suggestions') setView('suggestions');
    setPicked(null);
    setTab(states.find((x) => x.tab === t)?.tab ?? 'new');
  };
  const groups: FilterGroup[] = [
    {
      label: IMPROVE.filterBy.state,
      value: tab,
      none: 'new',
      options: stateChoices(all, tab).map((t) => ({
        value: t.tab,
        label: t.label,
        count: t.count,
      })),
      onChange: (v) => {
        setPicked(null);
        setTab(stateChoices(all, tab).find((t) => t.tab === v)?.tab ?? 'new');
      },
    },
    ...choiceGroup<SuggestionTarget>(
      IMPROVE.filterBy.target,
      IMPROVE.any.target,
      filters.target,
      choices.target,
      (target) => set({ target }),
    ),
    ...choiceGroup(
      IMPROVE.filterBy.project,
      IMPROVE.any.project,
      filters.project,
      choices.project,
      (project) => set({ project }),
    ),
    ...choiceGroup(
      IMPROVE.filterBy.session,
      IMPROVE.any.session,
      filters.session,
      choices.session,
      (session) => set({ session }),
    ),
    ...choiceGroup<SuggestionSource>(
      IMPROVE.filterBy.source,
      IMPROVE.any.source,
      filters.source,
      choices.source,
      (source) => set({ source }),
    ),
  ];

  const detail = (e: SuggestionEntry) => (
    <article data-suggestion-detail={e.id} aria-label={IMPROVE.field.change}>
      <SuggestionDetails
        entry={e}
        row={improvementRow(e, names)}
        now={now}
        withdrawing={withdraw.pending === e.id}
        onWithdraw={() => doWithdraw(e)}
        deleting={remove.pending === e.id}
        onDelete={() => askDelete(e)}
        onFirst={() => showFirst(e)}
      />
    </article>
  );

  const list = (inline: boolean) => (
    <div className="bg-(--group-ground) flex min-h-0 w-full min-w-0 flex-col">
      <search
        aria-label={IMPROVE.filters}
        className="flex shrink-0 items-center gap-2 px-2 pt-2 phone:px-3"
      >
        <Input
          type="search"
          value={filters.q}
          onChange={(event) => set({ q: event.target.value })}
          placeholder={IMPROVE.search}
          aria-label={IMPROVE.search}
          className="h-7 min-w-0 flex-1 text-sm pointer-coarse:h-11"
        />
        <FilterMenu groups={groups} className="shrink-0" />
      </search>
      <div
        className={cn('relative min-h-0 flex-1 overflow-y-auto pt-2', GROUP_PAD)}
        data-page-list='[data-suggestion-row][aria-current="true"]'
        {...ROW_KEYS}
      >
        <SkipTarget />
        {isFiltered(filters) && (
          <Button size="sm" variant="ghost" onClick={() => setFilters(NO_FILTERS)}>
            {IMPROVE.clear}
          </Button>
        )}
        {shown.length === 0 ? (
          <EmptyLine bare>
            {isFiltered(filters)
              ? IMPROVE.noMatch
              : IMPROVE.noneIn(states.find((t) => t.tab === tab)?.label ?? '')}
          </EmptyLine>
        ) : (
          <ul aria-label={IMPROVE.page} className={GROUP_ROWS}>
            {shown.map((e) => {
              const row = improvementRow(e, names);
              const open = inline ? picked === e.id : current?.id === e.id;
              return (
                <li key={e.id} data-suggestion={e.id} {...menu.triggers(e)}>
                  <ImprovementLine
                    owner={suggestionOwner(e, names, marks)}
                    state={e.state}
                    words={row.change}
                    second={[
                      row.suspicious && IMPROVE.suspicious,
                      tab === 'all' && row.state,
                      row.duplicateOf && IMPROVE.sameAs,
                      row.target,
                      row.session?.name,
                      row.from,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                    tone={row.suspicious ? 'failed' : 'plain'}
                    when={row.when}
                    now={now}
                    open={open}
                    inline={inline}
                    onPick={(press) => {
                      if (press) toggle(e);
                      else if (detailBeside()) setPicked(e.id);
                    }}
                    menuOpen={menu.isOpenFor(e)}
                    onMenu={(button) => menu.openAt(e, button, 'button')}
                    button={{ 'data-suggestion-row': e.id }}
                  >
                    {inline && open && <div className={UNDER_ROW}>{detail(e)}</div>}
                  </ImprovementLine>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );

  /** A view that is a page of its own, not a list with a detail. */
  const pane = (children: ReactNode) => (
    <div className="bg-(--group-ground) min-w-0 flex-1 overflow-y-auto px-3 pt-1 pb-10 phone:px-4">
      {children}
    </div>
  );

  const body = () => {
    if (off) {
      return pane(
        <p data-improvements-off="" className="mt-2 max-w-[70ch] text-muted-foreground text-sm">
          {IMPROVE.off}{' '}
          <Link
            to="/settings"
            search={{ q: IMPROVE.page }}
            className="inline-flex items-center gap-1 text-link no-underline hover:underline"
          >
            <Settings aria-hidden="true" className="size-3.5" />
            {IMPROVE.turnOn}
          </Link>
        </p>,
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
          onDetail={setDeep}
        />
      );
    }
    if (view === 'reviewer') {
      const ask = search.ask === 'review' || search.ask === 'audit' ? search.ask : null;
      return pane(<ReviewerPanel now={now} ask={ask} />);
    }
    // The rules' sizes and costs, and Prune now, are read and started on the Mac alone.
    if (view === 'rules')
      return pane(
        <OnMac>
          <RulesView now={now} ask={search.ask === 'prune'} />
        </OnMac>,
      );
    if (query.isError) {
      return pane(<p className="mt-2 text-destructive text-sm">{IMPROVE.loadFailed}</p>);
    }
    if (query.data && all.length === 0) {
      return pane(
        <EmptyState icon={Lightbulb} title={IMPROVE.empty}>
          <p>{IMPROVE.emptyAbout}</p>
          <p className="mt-3 text-xs">{IMPROVE.exampleLabel}</p>
          <code
            data-example=""
            className="mt-1 block max-w-full whitespace-pre-wrap break-words rounded-md bg-(--code-bg) px-3 py-2 text-left font-mono text-foreground text-xs"
          >
            {IMPROVE.example}
          </code>
        </EmptyState>,
      );
    }
    if (!query.data) return null;
    return (
      <ListDetail
        list={list}
        detail={
          <DetailPane back={IMPROVE.back} onBack={() => setPicked(null)}>
            {current && detail(current)}
          </DetailPane>
        }
        open={picked !== null}
        keep="vitrine.improvements.listWidth"
        under
      />
    );
  };

  // In the bar, as the views of To do and the Inbox; under it on a phone.
  const tabs = (className: string) =>
    !off && (
      <Tabs
        value={view === 'suggestions' ? tab : view}
        onValueChange={(v) => setTabTo(v as PageTab)}
        className={cn('overflow-x-auto', className)}
      >
        <TabsList aria-label={DECIDE.views} className="h-7! gap-0.5 bg-transparent p-0 phone:h-11!">
          {states.map((t) => (
            <TabsTrigger key={t.tab} value={t.tab} data-tab={t.tab} className={TAB}>
              {t.label}{' '}
              <span className="fact" data-tab-count="">
                {t.count}
              </span>
            </TabsTrigger>
          ))}
          {OTHER_VIEWS.map((v) => (
            <TabsTrigger key={v} value={v} data-view={v} className={TAB}>
              {DECIDE.view[v]}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
    );

  return (
    <div className="flex h-dvh min-h-0 flex-col phone:h-[calc(100dvh-var(--phone-bar))]">
      <AppHeader>
        <ListName large={!deep && picked === null}>{IMPROVE.page}</ListName>
        {all.length > 0 && <span className="fact shrink-0 phone:text-sm">{all.length}</span>}
        {!phone && tabs('ml-1 min-w-0')}
      </AppHeader>
      {phone && tabs('bg-(--group-ground) shrink-0 px-2 py-0.5')}
      <div id="main" tabIndex={-1} className="flex min-h-0 flex-1 outline-none">
        {body()}
      </div>
      <SuggestionMenu menu={menu} isOpen={isOpen} run={run} />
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
    </div>
  );
}
