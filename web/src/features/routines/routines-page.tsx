// The Routines page (docs/scheduling.md, "Routines"; docs/web.md, routes): every routine as a line,
// the ones that need the owner first, and the chosen one's detail beside them (lib/routines.ts);
// its actions as buttons there and in its menu; New routine and Edit in a dialog; in the bar
// today's use of the caps, and under it why nothing runs by itself when the switch is off. The
// frame and its keys are those of every list with a detail (components/list-detail.tsx).
import { settingOf } from '@shared/settings-registry';
import { clockText } from '@shared/time-format';
import type { RoutineView } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useRouter, useSearch } from '@tanstack/react-router';
import { Plus, Repeat, Search } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { settingsQuery } from '@/api/queries';
import { type RoutineCall, routinesQuery, useRoutineCall } from '@/api/routines';
import { AppHeader } from '@/components/app-header';
import { BarBack } from '@/components/bar-back';
import { EmptyLine } from '@/components/empty-state';
import { GROUP_PAD, GROUP_ROWS, KindSign, ListName } from '@/components/group-list';
import { ListDetail } from '@/components/list-detail';
import { MenuEntries, RowMenu, useRowMenu } from '@/components/row-menu';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { toastFailure } from '@/features/errors/toast-failure';
import { useOfferActions } from '@/features/palette/page-actions';
import { useShortcuts } from '@/features/shortcuts/registry';
import { CardFace, cardLink } from '@/features/terminal/session-card';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import { undoToastAt, usePhoneLayout } from '@/hooks/use-phone';
import { language, timePrefsNow } from '@/lib/format';
import { whenLabel } from '@/lib/format-when';
import { ROW_MENU } from '@/lib/glossary-menus';
import {
  ROUTINE_ACTIONS,
  ROUTINES,
  ROUTINES_PAGE,
  type RoutineMenuAction,
} from '@/lib/glossary-routines';
import { ROUTINE_STARTERS } from '@/lib/routine-starters';
import {
  duplicateForm,
  filterRoutines,
  type RoutineFormat,
  type RoutinePrefill,
  routineGroups,
  routineMenu,
  sessionBehind,
  sortRoutines,
  starterForm,
  stepLine,
  usd,
  usdCap,
} from '@/lib/routines';
import { focusAfter, keyHint } from '@/lib/row-menu';
import { cn } from '@/lib/utils';
import { DETAIL_TITLE, RoutineDetail } from './routine-detail';
import { RoutineDialog } from './routine-dialog';
import { ROUTINE_ICONS } from './routine-icons';
import { lineOf, RoutineList } from './routine-list';

const FMT: RoutineFormat = {
  when: (ms) => whenLabel(ms, Date.now()),
  clock: (ms) => clockText(ms, timePrefsNow(), language()),
};

/** The route each action calls, for those that call one. */
const CALLS: Partial<Record<RoutineMenuAction, RoutineCall>> = {
  run: 'run',
  pause: 'pause',
  resume: 'resume',
  accept: 'accept',
  decline: 'dismiss',
  delete: 'delete',
};

const TOASTS: Partial<Record<RoutineMenuAction, (name: string) => string>> = {
  run: ROUTINES.toast.started,
  pause: ROUTINES.toast.paused,
  resume: ROUTINES.toast.resumed,
  accept: ROUTINES.toast.accepted,
  decline: ROUTINES.toast.declined,
  delete: ROUTINES.toast.deleted,
};

/** How long a toast offers Undo, and `z` with it. */
const UNDO_MS = 10_000;

const onMac = () => /Mac|iPhone|iPad/.test(navigator.userAgent);
const inDetail = () => document.activeElement?.closest('[data-routine-detail]') != null;
/** Something of its own that Enter presses has the focus. */
const onControl = () =>
  document.activeElement?.closest('a, button, summary, [role="button"]') != null;
/** Once the page has drawn what was asked for. */
const soon = (then: () => void) => requestAnimationFrame(() => requestAnimationFrame(then));
const focusTitle = () => soon(() => document.getElementById(DETAIL_TITLE)?.focus());

export function RoutinesPage() {
  useDocumentTitle(ROUTINES_PAGE);
  const now = useNow();
  const phone = usePhoneLayout();
  const navigate = useNavigate({ from: '/routines' });
  const search = useSearch({ from: '/routines' });
  const { data, isPending, error } = useQuery(routinesQuery);
  const call = useRoutineCall();
  const menu = useRowMenu<RoutineView>((a, b) => a.id === b.id);
  const [editing, setEditing] = useState<RoutineView | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  /** What New routine opens filled in with: a starter, or a routine to copy. */
  const [prefill, setPrefill] = useState<RoutinePrefill | null>(null);
  const settings = useQuery(settingsQuery).data?.settings;
  const [query, setQuery] = useState('');
  const [filtering, setFiltering] = useState(false);
  const filterField = useRef<HTMLInputElement>(null);
  /** What `z` takes back: the last change whose toast offers Undo, while it does. */
  const undoable = useRef<{ undo: () => void; until: number } | null>(null);

  /** The page still shows: a toast outlives it, and its Undo leads nobody back here. */
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  const all = sortRoutines(data?.routines ?? []);
  const groups = routineGroups(filterRoutines(all, query));
  const ids = groups.flatMap((g) => g.routines.map((r) => r.id));
  const chosen = all.find((r) => r.id === search.runs) ?? null;
  // The first line is current on arrival; its detail shows where there is room beside the list.
  const current = chosen ?? all.find((r) => r.id === ids[0]) ?? null;
  const dialogOpen = editOpen || search.new === true;

  const openNew = (filled: RoutinePrefill | null = null) => {
    setEditing(null);
    setPrefill(filled);
    void navigate({ search: (prev) => ({ ...prev, new: true, from: undefined }) });
  };
  const closeDialog = () => {
    setEditOpen(false);
    setPrefill(null);
    if (search.new)
      void navigate({
        search: (prev) => ({ ...prev, new: undefined, from: undefined }),
        replace: true,
      });
  };
  /** On a phone: the detail was opened from the list, a step in the browser's history. */
  const pushed = useRef(false);
  const router = useRouter();
  /** Shows a routine's detail. On a phone it is a page of its own, which Back leaves. */
  const choose = (id: string | undefined, replace = true) =>
    void navigate({
      search: (prev) => ({ ...prev, runs: id }),
      replace,
      viewTransition: false,
    });
  const showDetail = (id: string) => {
    const asPage = phone && !chosen;
    if (asPage) pushed.current = true;
    choose(id, !asPage);
  };
  const leaveDetail = () => {
    const id = current?.id;
    // Opened from the list, it is one step back; by its address, the list takes its place.
    if (pushed.current) router.history.back();
    else choose(undefined);
    pushed.current = false;
    if (id) soon(() => lineOf(id)?.focus());
  };
  /** A line was pressed; by a key, the focus goes on into its detail. */
  const open = (r: RoutineView, by: 'pointer' | 'key') => {
    showDetail(r.id);
    if (by === 'key' || phone) focusTitle();
  };
  const step = (by: 1 | -1) => {
    const next = stepLine(ids, current?.id ?? null, by);
    if (!next) return false;
    const within = document.activeElement?.closest('[data-routine-line]') != null;
    choose(next);
    soon(() => {
      const line = lineOf(next);
      if (within) line?.focus();
      line?.scrollIntoView({ block: 'nearest' });
    });
  };
  /** Its line is gone: the next one is current, and takes the focus the one that went had. */
  const goOn = (gone: string) => {
    const next = focusAfter(ids, [gone]);
    if (chosen?.id === gone) choose(phone ? undefined : (next ?? undefined));
    soon(() => {
      if (next && document.activeElement === document.body) lineOf(next)?.focus();
    });
  };

  /** Says what was done, with Undo: the toast's button and `z` for as long. */
  const saidWithUndo = (words: string, undo: () => Promise<unknown>, undone: string) => {
    // Each toast takes back its own change, once: an older one leaves the newer one to `z`.
    let taken = false;
    const run = () => {
      if (taken) return;
      taken = true;
      if (undoable.current?.undo === run) undoable.current = null;
      toast.dismiss(id);
      undo().then(
        () => toast.success(undone),
        (e) => toastFailure(ROUTINES.failed.action(ROUTINES.undo), e),
      );
    };
    const id = toast.success(words, {
      ...undoToastAt(),
      duration: UNDO_MS,
      action: { label: ROUTINES.undo, onClick: run },
    });
    undoable.current = { undo: run, until: Date.now() + UNDO_MS };
  };
  const putBack = (r: RoutineView, dueAt: number) =>
    call.mutateAsync({ id: r.id, call: 'unskip', dueAt });
  /** Takes a Delete or a Decline back; its line is the current one again, while the page shows. */
  const restore = async (r: RoutineView) => {
    await call.mutateAsync({ id: r.id, call: 'restore' });
    if (here.current) choose(r.id);
  };
  const failed = (action: RoutineMenuAction) => (e: Error) =>
    toastFailure(ROUTINES.failed.action(ROUTINE_ACTIONS[action]), e);

  const act = (r: RoutineView, action: RoutineMenuAction) => {
    if (action === 'skip')
      return call.mutate(
        { id: r.id, call: 'skip-next' },
        {
          onSuccess: (saved) => {
            const dueAt = 'routine' in saved ? saved.routine.skippedAt : null;
            const words = ROUTINES.toast.skipped(r.name);
            if (!dueAt) return void toast.success(words);
            saidWithUndo(words, () => putBack(r, dueAt), ROUTINES.toast.unskipped(r.name));
          },
          onError: failed(action),
        },
      );
    if (action === 'unskip') {
      if (!r.skippedAt) return;
      return void putBack(r, r.skippedAt).then(
        () => toast.success(ROUTINES.toast.unskipped(r.name)),
        failed(action),
      );
    }
    if (action === 'history') {
      showDetail(r.id);
      return soon(() => {
        const runs = document.getElementById('routine-runs');
        runs?.scrollIntoView({ block: 'start' });
        runs?.focus({ preventScroll: true });
      });
    }
    if (action === 'edit') {
      setEditing(r);
      setEditOpen(true);
      return;
    }
    if (action === 'duplicate') return openNew(duplicateForm(r, Date.now(), settings));
    const route = CALLS[action];
    if (!route) return;
    const check = action === 'accept' ? r.check?.command : undefined;
    // A check runs with the owner's rights: it is accepted only where all of it stands.
    if (check !== undefined && !document.querySelector(`[data-routine-detail="${r.id}"]`)) {
      showDetail(r.id);
      return void toast(ROUTINES.toast.readCheck(r.name));
    }
    call.mutate(
      { id: r.id, call: route, ...(check === undefined ? {} : { check }) },
      {
        onSuccess: () => {
          const words = TOASTS[action]?.(r.name) ?? r.name;
          if (action !== 'decline' && action !== 'delete') return void toast.success(words);
          goOn(r.id);
          saidWithUndo(words, () => restore(r), ROUTINES.toast.restored(r.name));
        },
        onError: failed(action),
      },
    );
  };

  const openSession = () => {
    const behind = current && sessionBehind(current);
    if (!behind) return false;
    if ('hosted' in behind)
      void navigate({ to: '/sessions/{-$id}', params: { id: behind.hosted } });
    else void navigate({ to: '/s/$id', params: { id: behind.claude } });
  };
  const openFilter = () => {
    if (all.length === 0) return false;
    if (phone && chosen) return false;
    setFiltering(true);
    soon(() => {
      filterField.current?.focus();
      filterField.current?.select();
    });
  };
  const leaveFilter = () => {
    setFiltering(false);
    if (current) soon(() => lineOf(current.id)?.focus());
  };

  useShortcuts('routines', {
    'routines.new': () => openNew(),
    // The arrows scroll a detail that has the focus.
    'routines.next': (e) => (e.key === 'ArrowDown' && inDetail() ? false : step(1)),
    'routines.prev': (e) => (e.key === 'ArrowUp' && inDetail() ? false : step(-1)),
    'routines.open': () => (onControl() || !current ? false : open(current, 'key')),
    'routines.session': openSession,
    'routines.dismiss': () =>
      current?.state === 'proposed' && !call.isPending ? act(current, 'decline') : false,
    'routines.search': openFilter,
    'routines.undo': () => {
      const last = undoable.current;
      if (!last || Date.now() > last.until) return false;
      last.undo();
    },
    'routines.menu': () => {
      const button =
        current &&
        document.querySelector<HTMLElement>(
          `[data-routine="${CSS.escape(current.id)}"] [data-row-more], [data-routine-detail="${CSS.escape(current.id)}"] [data-row-more]`,
        );
      if (!current || !button) return false;
      menu.openAt(current, button, 'button');
    },
  });
  // The palette has the shown routine's actions, as its menu has them; on a phone's list none is.
  const shown = phone ? chosen : current;
  useOfferActions(
    shown && {
      title: shown.name,
      actions: routineMenu(shown).map((e) => ({
        id: `routine-${e.id}`,
        label: e.label,
        hint: keyHint(e, onMac()),
        disabled: e.disabled ?? null,
        note: e.note,
        run: () => act(shown, e.id),
      })),
    },
  );

  const today = data?.today;
  const switchName = settingOf('schedulerRuns')?.label ?? '';
  const detail = (under: boolean): ReactNode =>
    current && (
      <RoutineDetail
        key={current.id}
        r={current}
        now={now}
        fmt={FMT}
        act={act}
        busy={call.isPending}
        menu={menu}
        under={under}
      />
    );

  const list = (under: boolean) => (
    <nav
      aria-label={ROUTINES.list}
      data-routines=""
      className="bg-(--group-ground) flex min-h-0 w-full min-w-0 flex-col"
    >
      {filtering && (
        <div className="shrink-0 px-2 pt-2">
          <Input
            ref={filterField}
            type="search"
            aria-label={ROUTINES.filterField}
            placeholder={ROUTINES.filterPlaceholder}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onBlur={() => query === '' && setFiltering(false)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                if (query) setQuery('');
                else leaveFilter();
              } else if ((e.key === 'Enter' || e.key === 'ArrowDown') && ids[0]) {
                e.preventDefault();
                choose(ids[0]);
                soon(() => lineOf(ids[0] ?? '')?.focus());
              }
            }}
            className="h-7 text-sm pointer-coarse:h-11 [&::-webkit-search-cancel-button]:hidden"
          />
        </div>
      )}
      <div
        className={cn(
          '@container/routines min-h-0 flex-1 overflow-y-auto overflow-x-hidden',
          GROUP_PAD,
        )}
      >
        {error ? (
          <p className="px-1 py-3 text-destructive text-sm" role="alert">
            {ROUTINES.failed.load}: {error.message}
          </p>
        ) : isPending ? (
          <div
            role="status"
            aria-label={ROUTINES.loading}
            className="grid gap-(--session-gap) py-2"
          >
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-(--group-row-h) rounded-(--list-radius)" />
            ))}
          </div>
        ) : ids.length === 0 ? (
          <EmptyLine
            bare
            role="status"
            action={
              <Button variant="outline" size="sm" onClick={() => setQuery('')}>
                {ROUTINES.clearFilter}
              </Button>
            }
          >
            {ROUTINES.noMatch}
          </EmptyLine>
        ) : (
          <RoutineList
            groups={groups}
            // On a phone no detail shows beside the list, so no line is marked as open.
            current={shown?.id ?? null}
            now={now}
            fmt={FMT}
            phone={phone}
            menu={menu}
            onOpen={(r, by) => (under && chosen?.id === r.id ? choose(undefined) : open(r, by))}
            under={under && chosen ? detail(true) : null}
          />
        )}
      </div>
    </nav>
  );

  const none = !error && !isPending && all.length === 0;
  return (
    // On a phone the bar at the bottom takes its part of the height (--phone-bar, app.css).
    <div className="flex h-dvh min-h-0 flex-col phone:h-[calc(100dvh-var(--phone-bar))]">
      <AppHeader
        actions={
          <>
            {all.length > 0 && (
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={ROUTINES.filterField}
                aria-keyshortcuts="/"
                title={`${ROUTINES.filter} (/)`}
                onClick={openFilter}
                className={cn(
                  'relative size-7 text-muted-foreground pointer-coarse:size-11',
                  phone && chosen && 'hidden',
                )}
              >
                <Search aria-hidden="true" />
                {query && <span className="absolute top-1 right-1 size-1.5 rounded-full bg-link" />}
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              title={`${ROUTINES.newRoutine} (C)`}
              onClick={() => openNew()}
            >
              <Plus aria-hidden="true" />
              <span className="max-sm:sr-only">{ROUTINES.newRoutine}</span>
            </Button>
          </>
        }
      >
        {phone && chosen && <BarBack name={ROUTINES_PAGE} onBack={leaveDetail} />}
        {/* On a phone's detail Back shows the name, so here it is for a screen reader alone. */}
        <ListName
          large={!(phone && chosen)}
          className={cn('shrink-0', phone && chosen && 'sr-only')}
        >
          {ROUTINES_PAGE}
        </ListName>
        {today && (
          <span className="fact truncate" data-routines-today="" title={ROUTINES.todayAbout}>
            {ROUTINES.todayRuns(today.runs, today.runsMax)}
            <span className="max-sm:hidden">
              {' · '}
              {ROUTINES.todaySpend(usd(today.spendUsd), usdCap(today.spendMaxUsd))}
            </span>
          </span>
        )}
      </AppHeader>
      {today && !today.on && (
        <p className="bg-(--group-ground) border-b px-3 py-2 text-sm" data-routines-off="">
          {ROUTINES.off(switchName)}{' '}
          <Link to="/settings" search={{ q: switchName }} className="text-link">
            {ROUTINES.openSettings}
          </Link>
        </p>
      )}
      <div id="main" tabIndex={-1} className="flex min-h-0 flex-1 outline-none">
        {none ? (
          <div className="bg-(--group-ground) min-w-0 flex-1 overflow-y-auto px-3 pt-2 pb-10">
            <p className="max-w-[70ch] px-1 py-2 text-muted-foreground text-sm">
              {ROUTINES.description}
            </p>
            <EmptyLine
              icon={Repeat}
              action={
                <Button variant="outline" size="sm" onClick={() => openNew()}>
                  <Plus aria-hidden="true" />
                  {ROUTINES.newRoutine}
                </Button>
              }
            >
              {ROUTINES.empty}
            </EmptyLine>
            <ul
              aria-label={ROUTINES.starters}
              data-routine-starters=""
              className={cn(GROUP_ROWS, 'mt-2 max-w-3xl')}
            >
              {ROUTINE_STARTERS.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    data-routine-starter={s.id}
                    onClick={() => openNew(starterForm(s, Date.now()))}
                    className={cn(cardLink(true), 'tinted-row w-full')}
                  >
                    <CardFace
                      mark={null}
                      picked={<KindSign icon={Repeat} />}
                      state={null}
                      second={s.brings}
                      age={s.when}
                    >
                      {s.name}
                    </CardFace>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <ListDetail
            list={list}
            detail={detail(false)}
            open={chosen !== null}
            keep="vitrine.routines.listWidth"
            under
          />
        )}
      </div>
      <RowMenu menu={menu} label={(r) => ROW_MENU.menuFor(r.name)}>
        {(r) => (
          <MenuEntries<RoutineMenuAction>
            entries={routineMenu(r)}
            run={(action) => act(r, action)}
            icons={ROUTINE_ICONS}
          />
        )}
      </RowMenu>
      <RoutineDialog
        open={dialogOpen}
        editing={editOpen ? editing : null}
        prefill={prefill}
        from={search.from ?? null}
        fmt={FMT}
        onOpenChange={(isOpen) => (isOpen ? undefined : closeDialog())}
      />
    </div>
  );
}
