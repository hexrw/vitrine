// What Vitrine does by itself and that waits for the owner, as To do's detail: a routine to accept,
// one that paused itself, a missed run, a wake-up or a carry-on held back. Its acts are those of its
// own page, through the same routes; Leave it alone is To do's. A proposal is accepted only with the
// whole of it in view: what it runs, where and when.
import type { RoutineView, TodoAutomation } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { routineQuery } from '@/api/routines';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { whenLabel } from '@/lib/format-when';
import { AUTOMATION } from '@/lib/glossary-todo';
import { ACT_ROW, ActButton, OpenSessionButton } from './todo-parts';
import { useAutomationActs } from './use-automation';

/** What the routine is, whole: its check, its prompt or command, its folder, its times, how it runs. */
function Whole({ routine: r, now }: { routine: RoutineView; now: number }) {
  const facts: [string, string][] = [
    [AUTOMATION.folder, r.cwd],
    [AUTOMATION.times, r.whenText],
    ...(r.nextTimes && r.nextTimes.length > 0
      ? ([[AUTOMATION.next, r.nextTimes.map((at) => whenLabel(at, now)).join(', ')]] satisfies [
          string,
          string,
        ][])
      : []),
    ...(r.model ? ([[AUTOMATION.model, r.model]] satisfies [string, string][]) : []),
    ...(r.effort ? ([[AUTOMATION.effort, r.effort]] satisfies [string, string][]) : []),
    ...(r.permissionMode && r.permissionMode !== 'default'
      ? ([[AUTOMATION.permissions, r.permissionMode]] satisfies [string, string][])
      : []),
  ];
  return (
    <>
      {r.check && (
        <div data-automation-check="" className="grid gap-1">
          <p className="text-muted-foreground text-xs">{AUTOMATION.check}</p>
          <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-md bg-(--code-bg) px-3 py-2 font-mono text-sm">
            {r.check.command}
          </pre>
          <p className="text-muted-foreground text-xs">{AUTOMATION.checkFiles}</p>
        </div>
      )}
      {/* As written, never cut: it scrolls. */}
      <pre
        data-automation-whole=""
        className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-md bg-(--code-bg) px-3 py-2 font-mono text-sm"
      >
        {r.prompt ?? r.command}
      </pre>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
        {facts.map(([name, value]) => (
          <div key={name} className="contents">
            <dt className="text-muted-foreground text-xs leading-5">{name}</dt>
            <dd className="fact break-words font-mono leading-5">{value}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

export function AutomationParts({ entry: a, now }: { entry: TodoAutomation; now: number }) {
  const proposed = a.kind === 'proposed';
  const routine = useQuery({
    ...routineQuery(a.routineId ?? ''),
    enabled: proposed && a.routineId !== undefined,
  });
  const { act, busy } = useAutomationActs();
  const whole = routine.data?.routine;
  const words = AUTOMATION.kinds[a.kind];
  return (
    <>
      {a.why && <p className="whitespace-pre-wrap break-words text-sm">{a.why}</p>}
      {proposed &&
        (whole ? (
          <Whole routine={whole} now={now} />
        ) : routine.isError ? (
          <p role="alert" className="text-muted-foreground text-sm">
            {AUTOMATION.notRead}
          </p>
        ) : (
          <Skeleton role="status" aria-label={AUTOMATION.reading} className="h-24 rounded-md" />
        ))}
      <div className={ACT_ROW}>
        <ActButton
          act="main"
          label={words.main}
          main
          disabled={busy || (proposed && !whole)}
          onClick={() => act(a, 'main', whole?.check?.command)}
        />
        {words.leave && (
          <ActButton
            act="leave"
            label={words.leave}
            disabled={busy}
            onClick={() => act(a, 'leave')}
          />
        )}
        {a.routineId && (
          <Button asChild size="sm" variant="outline" className="text-foreground no-underline">
            <Link to="/routines" search={{ runs: a.routineId }}>
              {proposed ? AUTOMATION.see : AUTOMATION.runs}
            </Link>
          </Button>
        )}
        {(a.hostedId || a.sessionId) && (
          <OpenSessionButton id={a.sessionId ?? ''} hostedId={a.hostedId} />
        )}
      </div>
    </>
  );
}
