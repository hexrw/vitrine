// The Routines page (docs/scheduling.md, "Routines"; docs/web.md, routes): every routine, the
// ones that need the owner first, each with its kind, state, next run and last outcome; its
// actions as buttons and in its menu; New routine and Edit in a dialog; a routine's runs in a
// side sheet; today's use of the caps, and why nothing runs by itself when the switch is off.
import { settingOf } from '@shared/settings-registry';
import { clockText } from '@shared/time-format';
import type { RoutineView } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import {
  Check,
  History,
  Pause,
  Pencil,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { type RoutineCall, routinesQuery, useRoutineCall } from '@/api/routines';
import { EmptyState } from '@/components/empty-state';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { MenuEntries, MoreButton, RowMenu, useRowMenu } from '@/components/row-menu';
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
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { toastFailure } from '@/features/errors/toast-failure';
import { useShortcuts } from '@/features/shortcuts/registry';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import { language, timePrefsNow } from '@/lib/format';
import { whenLabel } from '@/lib/format-when';
import { ROW_MENU } from '@/lib/glossary-menus';
import {
  ROUTINE_ACTIONS,
  ROUTINE_DELETE,
  ROUTINES,
  ROUTINES_PAGE,
  type RoutineMenuAction,
} from '@/lib/glossary-routines';
import {
  badOutcome,
  type RoutineFormat,
  routineMenu,
  routineRow,
  sortRoutines,
  usd,
} from '@/lib/routines';
import { cn } from '@/lib/utils';
import { RoutineDialog } from './routine-dialog';
import { RoutineRuns } from './routine-runs';

const FMT: RoutineFormat = {
  when: (ms) => whenLabel(ms, Date.now()),
  clock: (ms) => clockText(ms, timePrefsNow(), language()),
};

const ICONS = {
  run: Play,
  pause: Pause,
  resume: RotateCcw,
  accept: Check,
  decline: X,
  history: History,
  edit: Pencil,
  delete: Trash2,
} satisfies Record<RoutineMenuAction, unknown>;

/** The route each action calls, for those that call one. */
const CALLS: Partial<Record<RoutineMenuAction, RoutineCall>> = {
  run: 'run',
  pause: 'pause',
  resume: 'resume',
  accept: 'accept',
  decline: 'dismiss',
};

const TOASTS: Partial<Record<RoutineMenuAction, (name: string) => string>> = {
  run: ROUTINES.toast.started,
  pause: ROUTINES.toast.paused,
  resume: ROUTINES.toast.resumed,
  accept: ROUTINES.toast.accepted,
  decline: ROUTINES.toast.declined,
};

export function RoutinesPage() {
  useDocumentTitle(ROUTINES_PAGE);
  const now = useNow();
  const navigate = useNavigate({ from: '/routines' });
  const search = useSearch({ from: '/routines' });
  const { data, isPending, error } = useQuery(routinesQuery);
  const call = useRoutineCall();
  const menu = useRowMenu<RoutineView>((a, b) => a.id === b.id);
  const [editing, setEditing] = useState<RoutineView | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [deleting, setDeleting] = useState<RoutineView | null>(null);

  const routines = sortRoutines(data?.routines ?? []);
  const dialogOpen = editOpen || search.new === true;
  const runsOf = routines.find((r) => r.id === search.runs) ?? null;

  const openNew = () => {
    setEditing(null);
    void navigate({ search: (prev) => ({ ...prev, new: true }) });
  };
  const closeDialog = () => {
    setEditOpen(false);
    if (search.new)
      void navigate({ search: (prev) => ({ ...prev, new: undefined }), replace: true });
  };
  const showRuns = (id: string | undefined) =>
    void navigate({ search: (prev) => ({ ...prev, runs: id }) });

  useShortcuts('routines', { 'routines.new': openNew });

  const act = (r: RoutineView, action: RoutineMenuAction) => {
    if (action === 'history') return showRuns(search.runs === r.id ? undefined : r.id);
    if (action === 'edit') {
      setEditing(r);
      setEditOpen(true);
      return;
    }
    if (action === 'delete') return setDeleting(r);
    const route = CALLS[action];
    if (!route) return;
    call.mutate(
      { id: r.id, call: route },
      {
        onSuccess: () => toast.success(TOASTS[action]?.(r.name) ?? r.name),
        onError: (e) => toastFailure(ROUTINES.failed.action(ROUTINE_ACTIONS[action]), e),
      },
    );
  };

  const remove = (r: RoutineView) =>
    call.mutate(
      { id: r.id, call: 'delete' },
      {
        onSuccess: () => {
          toast.success(ROUTINES.toast.deleted(r.name));
          if (search.runs === r.id) showRuns(undefined);
        },
        onError: (e) => toastFailure(ROUTINES.failed.action(ROUTINE_DELETE.confirm), e),
      },
    );

  const today = data?.today;
  const switchName = settingOf('schedulerRuns')?.label ?? '';

  return (
    <PageFrame
      crumb={ROUTINES_PAGE}
      underBoard={false}
      actions={
        <Button size="sm" onClick={openNew}>
          <Plus aria-hidden="true" />
          {ROUTINES.newRoutine}
        </Button>
      }
    >
      <PageTitle>{ROUTINES_PAGE}</PageTitle>
      <p className="mt-1 max-w-[70ch] text-muted-foreground">{ROUTINES.description}</p>
      {today && (
        <p className="mt-2 text-muted-foreground text-sm" data-routines-today="">
          {ROUTINES.today(today.runs, today.runsMax, usd(today.spendUsd), usd(today.spendMaxUsd))}
        </p>
      )}
      {today && !today.on && (
        <p
          className="mt-3 max-w-[70ch] rounded-md border border-waiting-ink/40 bg-tint/30 px-3 py-2 text-sm"
          data-routines-off=""
        >
          {ROUTINES.off(switchName)}{' '}
          <Link to="/settings" search={{ q: switchName }} className="underline underline-offset-2">
            {ROUTINES.openSettings}
          </Link>
        </p>
      )}
      {error ? (
        <p className="mt-6 text-destructive text-sm" role="alert">
          {ROUTINES.failed.load}: {error.message}
        </p>
      ) : isPending ? null : routines.length === 0 ? (
        <EmptyState
          title={ROUTINES.empty.title}
          icon={Repeat}
          action={
            <Button onClick={openNew}>
              <Plus aria-hidden="true" />
              {ROUTINES.newRoutine}
            </Button>
          }
        >
          <p>{ROUTINES.empty.body}</p>
          {ROUTINES.empty.examples.map((line) => (
            <code
              key={line}
              className="mt-2 block break-all rounded-md bg-muted px-2 py-1 text-left font-mono text-xs"
            >
              {line}
            </code>
          ))}
        </EmptyState>
      ) : (
        <ul className="mt-5 grid gap-2" aria-label={ROUTINES.list} data-routines="">
          {routines.map((r) => {
            const row = routineRow(r, now, FMT);
            return (
              <li
                key={r.id}
                data-routine={r.id}
                data-needs-owner={row.needsOwner ? '' : undefined}
                aria-labelledby={`routine-${r.id}-name`}
                className={cn(
                  'group/row grid gap-1.5 rounded-lg border bg-card px-3 py-3 sm:px-4',
                  row.needsOwner && 'border-waiting-ink/40 bg-tint/30',
                )}
                {...menu.triggers(r)}
              >
                <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
                  <div className="min-w-0 flex-1">
                    <h2 id={`routine-${r.id}-name`} className="font-medium text-[0.9375rem]">
                      {row.name}
                    </h2>
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground text-sm">
                      <span>{row.kind}</span>
                      <span aria-hidden="true">·</span>
                      <span>{row.rule}</span>
                    </p>
                  </div>
                  <Badge
                    variant={
                      row.needsOwner
                        ? 'destructive'
                        : r.state === 'active'
                          ? 'secondary'
                          : 'outline'
                    }
                    data-routine-state={r.state}
                  >
                    {row.state}
                  </Badge>
                  <div className="flex items-center gap-1.5">
                    {row.buttons.map((action) => {
                      const Icon = ICONS[action];
                      return (
                        <Button
                          key={action}
                          size="sm"
                          variant={action === 'decline' ? 'ghost' : 'outline'}
                          disabled={call.isPending}
                          onClick={(event) => {
                            event.stopPropagation();
                            act(r, action);
                          }}
                        >
                          <Icon aria-hidden="true" />
                          {ROUTINE_ACTIONS[action]}
                        </Button>
                      );
                    })}
                    <MoreButton
                      name={r.name}
                      expanded={menu.isOpenFor(r)}
                      onOpen={(button) => menu.openAt(r, button, 'button')}
                      className="pointer-coarse:size-11"
                    />
                  </div>
                </div>
                <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
                  <span>{row.next}</span>
                  {r.state !== 'proposed' && (
                    <Button
                      variant="link"
                      size="sm"
                      className={cn(
                        'h-auto p-0',
                        row.lastOutcome && badOutcome(row.lastOutcome)
                          ? 'text-destructive'
                          : 'text-muted-foreground',
                      )}
                      onClick={(event) => {
                        event.stopPropagation();
                        act(r, 'history');
                      }}
                    >
                      {row.last}
                    </Button>
                  )}
                </p>
                {r.state === 'proposed' && (r.prompt || r.command) && (
                  <p className="line-clamp-3 whitespace-pre-wrap text-muted-foreground text-sm">
                    {r.prompt ?? r.command}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <RowMenu menu={menu} label={(r) => ROW_MENU.menuFor(r.name)}>
        {(r) => (
          <MenuEntries<RoutineMenuAction>
            entries={routineMenu(r, { history: search.runs === r.id })}
            run={(action) => act(r, action)}
            icons={ICONS}
          />
        )}
      </RowMenu>
      <RoutineDialog
        open={dialogOpen}
        editing={editOpen ? editing : null}
        fmt={FMT}
        onOpenChange={(open) => (open ? undefined : closeDialog())}
      />
      <RoutineRuns
        id={runsOf?.id ?? null}
        name={runsOf?.name ?? ''}
        fmt={FMT}
        onClose={() => showRuns(undefined)}
      />
      <AlertDialog open={deleting !== null} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{ROUTINE_DELETE.title(deleting?.name ?? '')}</AlertDialogTitle>
            <AlertDialogDescription>{ROUTINE_DELETE.body}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{ROUTINE_DELETE.cancel}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (deleting) remove(deleting);
                setDeleting(null);
              }}
            >
              {ROUTINE_DELETE.confirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageFrame>
  );
}
