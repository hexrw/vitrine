// The State section at the top of the Activity panel: what Claude Code keeps for the session
// (what waits on the owner, the goal, the plan, tasks, background work, schedules, the mode and
// model, the context and the environment), one line per group that opens onto its details.
// Comes with the calls (api/calls.ts), so it follows the session as they do; the task list is
// the board's own reader (api/page-queries.ts, planQuery). Goals, plans and prompts are the
// owner's private text: shown as text, a plan as sanitised Markdown.
import type { PlanResponse, SessionSelfCompact, SessionState } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronRight } from 'lucide-react';
import { lazy, Suspense, useId, useMemo, useState } from 'react';
import { planQuery, sessionSpendQuery } from '@/api/page-queries';
import { settingsQuery } from '@/api/queries';
import { SessionDialogBox } from '@/features/answers/dialog-box';
import { HeldRequest } from '@/features/chat/held-request';
import { PlanBody } from '@/features/session/insights/plan-row';
import { useStored } from '@/hooks/use-stored';
import { loadMarkdown } from '@/lazy';
import { STATE } from '@/lib/glossary-activity';
import { type StateGroup, stateGroups, type TasksBrief } from '@/lib/session-state';
import { usageBrief } from '@/lib/usage-history';
import { cn } from '@/lib/utils';

const Markdown = lazy(loadMarkdown);

const OPEN_KEY = 'vitrine.activity.state';

/** Claude's own task list in brief, from the board's reader. */
function tasksBrief(plan: PlanResponse | undefined): TasksBrief | null {
  if (!plan?.progress) return null;
  const current = plan.tasks.find((t) => t.state === 'in_progress');
  return {
    done: plan.progress.done,
    total: plan.progress.total,
    current: current ? (current.activeForm ?? current.subject) : null,
  };
}

function Tone({ group }: { group: StateGroup }) {
  // A shape beside the colour: a filled dot at work, a ring waiting on the owner.
  if (group.tone === 'plain') return <span aria-hidden="true" className="size-1.5 shrink-0" />;
  return (
    <span
      aria-hidden="true"
      className={cn(
        'size-1.5 shrink-0 rounded-full',
        group.tone === 'active' && 'bg-mark-busy',
        group.tone === 'waiting' && 'ring-[1.5px] ring-waiting-ink',
      )}
    />
  );
}

function Details({
  group,
  sessionId,
  asking,
}: {
  group: StateGroup;
  sessionId: string;
  /** The session waits on Claude Code: its question dialog is read and answered from here. */
  asking?: boolean;
}) {
  return (
    <div className="grid min-w-0 gap-2 pt-1 pr-1 pb-3 pl-[1.375rem]">
      {group.key === 'waiting' && (
        <HeldRequest
          sessionId={sessionId}
          className="text-[0.8125rem]"
          fallback={
            asking ? <SessionDialogBox sessionId={sessionId} className="text-[0.8125rem]" /> : null
          }
        />
      )}
      {group.text && (
        <p className="whitespace-pre-wrap text-[0.8125rem] leading-5 [overflow-wrap:anywhere]">
          {group.text}
        </p>
      )}
      {group.markdown && (
        <div className="max-h-80 min-w-0 overflow-auto rounded-lg bg-fill px-3 py-2">
          <Suspense
            fallback={<p className="whitespace-pre-wrap text-[0.8125rem]">{group.markdown}</p>}
          >
            <Markdown text={group.markdown} className="text-[0.8125rem]!" />
          </Suspense>
        </div>
      )}
      {group.key === 'tasks' && (
        <div className="text-[0.8125rem]">
          <PlanBody sessionId={sessionId} />
        </div>
      )}
      {group.items.length > 0 && (
        <dl className="grid min-w-0 grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)] gap-x-3 gap-y-1 text-[0.8125rem] leading-5 max-sm:grid-cols-[minmax(0,6rem)_minmax(0,1fr)]">
          {group.items.map((item) => (
            <div key={`${item.label}\n${item.value}`} className="contents">
              <dt className="truncate text-muted-foreground text-xs leading-5">{item.label}</dt>
              <dd
                title={item.value}
                className={cn(
                  'min-w-0 [overflow-wrap:anywhere]',
                  item.code && 'font-mono text-[0.75rem]',
                  item.tone === 'waiting' && 'font-medium text-waiting-ink',
                )}
              >
                {item.link ? (
                  <Link
                    to="/s/$id"
                    params={{ id: item.link.sessionId }}
                    hash={item.link.hash}
                    className="underline-offset-2 hover:underline"
                  >
                    {item.value}
                  </Link>
                ) : (
                  item.value
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

function GroupRow({
  group,
  sessionId,
  asking,
}: {
  group: StateGroup;
  sessionId: string;
  asking?: boolean;
}) {
  // Waiting on a question the board can answer: open, with its box.
  const [open, setOpen] = useState(group.key === 'waiting' && asking === true);
  const id = useId();
  return (
    <li data-state-group={group.key} className="min-w-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        title={[group.summary, group.aside].filter(Boolean).join(' · ')}
        className="flex w-full min-w-0 items-center gap-2 rounded-lg px-2 py-1 text-left text-[0.8125rem] leading-5 outline-none hover:bg-fill/60 focus-visible:ring-2 focus-visible:ring-ring/50 aria-expanded:bg-fill/60"
      >
        <Tone group={group} />
        <span className="w-[5.5rem] shrink-0 truncate text-muted-foreground text-xs">
          {group.title}
        </span>
        <span
          className={cn(
            'min-w-0 flex-1 truncate',
            group.tone === 'waiting' && 'font-medium text-waiting-ink',
          )}
        >
          {group.summary}
        </span>
        {group.aside && (
          <span className="max-w-[45%] shrink-0 truncate text-muted-foreground text-xs tabular-nums">
            {group.aside}
          </span>
        )}
        <ChevronRight
          aria-hidden="true"
          className={cn(
            'size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none',
            open && 'rotate-90',
          )}
        />
      </button>
      {open && (
        <div id={id}>
          <Details group={group} sessionId={sessionId} asking={asking} />
        </div>
      )}
    </li>
  );
}

export interface StateSectionProps {
  sessionId: string;
  state: SessionState | null | undefined;
  /** Self-compaction's part of the calls' answer, for the Context group. */
  selfCompact?: SessionSelfCompact | null;
  /** Earlier lines were left out: counts are of the part read. */
  cut: boolean;
  now: number;
  className?: string;
}

export function StateSection({
  sessionId,
  state,
  selfCompact = null,
  cut,
  now,
  className,
}: StateSectionProps) {
  const [open, setOpen] = useStored(
    OPEN_KEY,
    (raw) => raw !== 'closed',
    (v) => (v ? 'open' : 'closed'),
  );
  const plan = useQuery({ ...planQuery(sessionId), retry: false }).data;
  const spend = useQuery({ ...sessionSpendQuery(sessionId), retry: false }).data;
  const cost =
    useQuery({ ...settingsQuery, select: (r) => r.settings.usageShowCost ?? true }).data ?? true;
  const groups = useMemo(
    () =>
      state
        ? stateGroups(state, {
            now,
            cut,
            tasks: tasksBrief(plan),
            selfCompact,
            sessionId,
            usage: spend ? usageBrief(spend, cost) : null,
          })
        : [],
    [state, now, cut, plan, selfCompact, sessionId, spend, cost],
  );
  const listId = useId();
  if (groups.length === 0) return null;
  const waiting = groups.some((g) => g.tone === 'waiting');
  return (
    <section
      aria-label={STATE.section}
      data-state-section=""
      className={cn('grid min-w-0', className)}
    >
      <h3 className="min-w-0">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpen(!open)}
          className="flex w-full min-w-0 items-center gap-1.5 rounded-md px-2 py-1 text-left font-medium text-muted-foreground text-xs outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <ChevronRight
            aria-hidden="true"
            className={cn(
              'size-3 shrink-0 transition-transform motion-reduce:transition-none',
              open && 'rotate-90',
            )}
          />
          {STATE.title}
          {!open && (
            <span
              className={cn(
                'min-w-0 truncate font-normal',
                waiting && 'font-medium text-waiting-ink',
              )}
            >
              {groups
                .slice(0, 3)
                .map((g) => g.title)
                .join(', ')}
            </span>
          )}
        </button>
      </h3>
      {open && (
        <ul id={listId} className="grid min-w-0 gap-px">
          {groups.map((group) => (
            <GroupRow
              key={group.key}
              group={group}
              sessionId={sessionId}
              asking={!!state?.waitingFor}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
