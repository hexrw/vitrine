// One routine beside the list, or under its line, or as a page of its own on a phone: its name and
// when it runs next, its actions (the rest in its menu), what it runs, by which rules, and its runs.
// A proposal shows what it would run with, its check whole, Edit before Accept.
import type { RoutineView } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { lazy, Suspense } from 'react';
import { routineQuery } from '@/api/routines';
import { CodeBlock } from '@/components/code-block';
import { UNDER_ROW } from '@/components/group-list';
import { MoreButton, type RowMenuControl } from '@/components/row-menu';
import { StateShape } from '@/components/state-shape';
import { Button } from '@/components/ui/button';
import { loadRoutineMemory } from '@/lazy';
import {
  ROUTINE_DETAIL as D,
  ROUTINE_ACTIONS,
  ROUTINE_HISTORY,
  ROUTINES,
  type RoutineMenuAction,
} from '@/lib/glossary-routines';
import {
  detailButtons,
  type RoutineFormat,
  routineFacts,
  routineRow,
  sessionBehind,
} from '@/lib/routines';
import { cn } from '@/lib/utils';
import { ROUTINE_ICONS } from './routine-icons';
import { RoutineRuns } from './routine-runs';

const RoutineMemory = lazy(() => loadRoutineMemory().then((m) => ({ default: m.RoutineMemory })));

/** The heading the focus goes to when a line is opened by a key. */
export const DETAIL_TITLE = 'routine-detail-title';

/** Long lines of a prompt or a command wrap: each is read whole, not scrolled along. */
const WRAPS =
  '[&_.code-lines]:min-w-0! [&_pre]:min-w-0 [&_pre]:whitespace-pre-wrap! [&_pre]:break-words';

export function RoutineDetail({
  r,
  now,
  fmt,
  act,
  busy,
  menu,
  under,
}: {
  r: RoutineView;
  now: number;
  fmt: RoutineFormat;
  act: (r: RoutineView, action: RoutineMenuAction) => void;
  /** An action is on its way. */
  busy: boolean;
  menu: RowMenuControl<RoutineView>;
  /** Under its line, in the list's own scroll. */
  under: boolean;
}) {
  const { data } = useQuery(routineQuery(r.id));
  const row = routineRow(r, now, fmt);
  const code = r.action === 'start' ? r.prompt : r.command;
  // The session that proposed it, until a run has one of its own (a link in the runs).
  const proposer = sessionBehind(r);
  return (
    <section
      aria-label={ROUTINES.detail(r.name)}
      data-routine-detail={r.id}
      className={cn(
        'min-w-0 flex-1',
        under ? UNDER_ROW : 'min-h-0 overflow-y-auto overflow-x-hidden',
      )}
    >
      <div
        className={cn(
          'grid max-w-[52rem] grid-cols-[minmax(0,1fr)] gap-5',
          !under && 'px-6 pt-4 pb-10 phone:px-4',
        )}
      >
        <header className="grid gap-2">
          <div className="grid gap-0.5">
            <h2
              id={DETAIL_TITLE}
              tabIndex={-1}
              className="font-semibold text-base outline-none [overflow-wrap:anywhere]"
            >
              {r.name}
            </h2>
            <p className="flex flex-wrap items-center gap-x-2 text-muted-foreground text-sm">
              <span className="flex items-center gap-1.5">
                <StateShape shape={row.mark.shape} label={row.mark.label} />
                <span
                  data-routine-state={r.state}
                  className={cn(row.needsOwner && 'text-waiting-ink')}
                >
                  {row.state}
                </span>
              </span>
              <span aria-hidden="true">·</span>
              <span>{row.next}</span>
              {proposer && 'claude' in proposer && (
                <Link
                  to="/s/$id"
                  params={{ id: proposer.claude }}
                  data-touch=""
                  className="text-link"
                >
                  {ROUTINE_HISTORY.session}
                </Link>
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {detailButtons(r).map(({ action, main }) => {
              const Icon = ROUTINE_ICONS[action];
              return (
                <Button
                  key={action}
                  type="button"
                  size="sm"
                  variant={main ? 'default' : 'outline'}
                  disabled={busy}
                  onClick={() => act(r, action)}
                  className="pointer-coarse:h-11"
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
        </header>
        {r.check && (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
            <CodeBlock
              code={r.check.command}
              language={null}
              label={D.check}
              copies={D.copiesCheck}
              className={WRAPS}
            />
            {r.state === 'proposed' && (
              <p className="text-muted-foreground text-xs">{D.checkFiles}</p>
            )}
          </div>
        )}
        {code && (
          <CodeBlock
            code={code}
            language={null}
            label={r.action === 'start' ? D.prompt : D.command}
            copies={r.action === 'start' ? D.copiesPrompt : D.copiesCommand}
            scrollClassName="max-h-80"
            className={WRAPS}
          />
        )}
        <NextTimes r={data?.routine ?? r} fmt={fmt} act={(action) => act(r, action)} busy={busy} />
        <section aria-labelledby="routine-facts" className="grid gap-1.5">
          <h3 id="routine-facts" className="type-section">
            {D.facts}
          </h3>
          <dl className="grid grid-cols-[8rem_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
            {routineFacts(r, fmt).map((f) => (
              <div key={f.key} data-routine-fact={f.key} className="contents">
                <dt className="text-muted-foreground">{f.label}</dt>
                <dd
                  className={cn('[overflow-wrap:anywhere]', f.mono && 'fact font-mono leading-5')}
                >
                  {f.value}
                </dd>
              </div>
            ))}
          </dl>
        </section>
        {r.long && r.state !== 'proposed' && (
          <Suspense fallback={null}>
            <RoutineMemory routineId={r.id} />
          </Suspense>
        )}
        {r.state !== 'proposed' && (
          <RoutineRuns name={r.name} runs={data?.runs} now={now} fmt={fmt} />
        )}
      </div>
    </section>
  );
}

/** Its next five times, the first with Skip; a time skipped stays, with the way to put it back. */
function NextTimes({
  r,
  fmt,
  act,
  busy,
}: {
  /** As GET /api/routines/:id answers: the list's answer has no `nextTimes`. */
  r: RoutineView;
  fmt: RoutineFormat;
  act: (action: RoutineMenuAction) => void;
  busy: boolean;
}) {
  const times = r.nextTimes ?? [];
  const skipped = r.state === 'active' ? (r.skippedAt ?? null) : null;
  if (times.length === 0 && skipped === null) return null;
  const once = r.state === 'paused' || r.state === 'proposed' ? D.timesOnce[r.state] : null;
  const lines = [
    ...times.map((at) => ({ at, action: null as 'skip' | 'unskip' | null })),
    ...(skipped === null ? [] : [{ at: skipped, action: 'unskip' as const }]),
  ].sort((a, b) => a.at - b.at);
  // Only a time that is scheduled can be skipped: not those of a paused routine or a proposal.
  const next = r.state === 'active' ? times[0] : undefined;
  return (
    <section aria-labelledby="routine-times" data-routine-times="" className="grid gap-1.5">
      <h3 id="routine-times" className="type-section">
        {D.times}
        {once && <span className="font-normal text-muted-foreground">, {once}</span>}
      </h3>
      <ol>
        {lines.map(({ at, action: put }) => {
          const action = put ?? (at === next ? ('skip' as const) : null);
          return (
            <li key={at} className="flex min-h-7 items-center gap-3 pointer-coarse:min-h-11">
              <time
                dateTime={new Date(at).toISOString()}
                className={cn('fact min-w-32', put && 'line-through')}
              >
                {fmt.when(at)}
              </time>
              {put && <span className="text-muted-foreground text-xs">{D.skipped}</span>}
              {action && (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => act(action)}
                  className="text-muted-foreground pointer-coarse:h-11"
                >
                  {ROUTINE_ACTIONS[action]}
                </Button>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
