import type { PlanProgress, PlanTask } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Check, Circle, LoaderCircle } from 'lucide-react';
import { planQuery } from '@/api/page-queries';
import { Progress } from '@/components/ui/progress';
import { useNow } from '@/hooks/use-now';
import { ago } from '@/lib/format';
import { cn } from '@/lib/utils';
import { RowError, RowLoading } from './parts';

const SOURCE = {
  tasks: 'From its task list',
  todos: 'From its to-do list',
  disk: "From Claude Code's live task folder",
} as const;

/** Done of all, as a bar with both ends said in words. */
export function PlanBar({ progress, className }: { progress: PlanProgress; className?: string }) {
  const value = progress.total > 0 ? (progress.done / progress.total) * 100 : 0;
  return (
    <Progress
      value={value}
      aria-label={`${progress.done} of ${progress.total} tasks done`}
      className={cn('h-1.5 bg-fill', className)}
    />
  );
}

function TaskState({ task }: { task: PlanTask }) {
  if (task.state === 'completed') {
    return (
      <span className="grid size-5 shrink-0 place-items-center rounded-full bg-busy text-white">
        <Check aria-hidden="true" className="size-3" strokeWidth={3} />
        <span className="sr-only">Done</span>
      </span>
    );
  }
  if (task.state === 'in_progress') {
    return (
      <span className="grid size-5 shrink-0 place-items-center text-primary">
        <LoaderCircle
          aria-hidden="true"
          className="size-4.5 motion-safe:animate-spin [animation-duration:2.4s]"
        />
        <span className="sr-only">In progress</span>
      </span>
    );
  }
  return (
    <span className="grid size-5 shrink-0 place-items-center text-muted-foreground">
      <Circle aria-hidden="true" className="size-4" />
      <span className="sr-only">Not started</span>
    </span>
  );
}

/** Claude's own checklist: each task with its state, the one running in its own words. */
export function PlanBody({ sessionId }: { sessionId: string }) {
  const now = useNow();
  const { data, error, refetch } = useQuery(planQuery(sessionId));
  if (!data) {
    return error ? (
      <RowError what="the plan" error={error} onRetry={() => void refetch()} />
    ) : (
      <RowLoading lines={4} label="Loading the plan" />
    );
  }
  if (data.tasks.length === 0 || !data.progress) {
    return <p className="text-muted-foreground">This session keeps no task list.</p>;
  }
  const { progress } = data;
  return (
    <div className="grid max-w-[80ch] gap-3">
      <div className="flex items-center gap-3">
        <PlanBar progress={progress} className="max-w-72 flex-1" />
        <span className="shrink-0 text-sm tabular-nums">
          <span className="font-semibold">{progress.done}</span>
          <span className="text-muted-foreground"> of {progress.total} done</span>
        </span>
        {data.source && (
          <span className="ml-auto text-muted-foreground text-xs max-sm:hidden">
            {SOURCE[data.source]}
          </span>
        )}
      </div>
      <ol className="grid gap-0.5">
        {data.tasks.map((task) => (
          <li
            key={task.id}
            className={cn(
              'flex items-start gap-3 rounded-xl px-2 py-1.5',
              task.state === 'in_progress' && 'bg-tint',
            )}
          >
            <TaskState task={task} />
            <div className="min-w-0 flex-1">
              <p
                className={cn(
                  'break-words text-sm leading-5',
                  task.state === 'completed' && 'text-muted-foreground',
                  task.state === 'in_progress' && 'font-medium text-tint-ink',
                )}
              >
                {task.state === 'in_progress' && task.activeForm ? task.activeForm : task.subject}
              </p>
              {task.description && (
                <p className="mt-0.5 line-clamp-2 text-muted-foreground text-xs leading-4">
                  {task.description}
                </p>
              )}
            </div>
            <span className="shrink-0 pt-0.5 text-muted-foreground text-xs tabular-nums">
              {task.state === 'completed'
                ? ago(task.completedAt, now)
                : task.state === 'in_progress' && (task.startedAt ?? task.changedAt)
                  ? `started ${ago(task.startedAt ?? task.changedAt, now)}`
                  : ''}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
