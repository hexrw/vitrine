// A routine's runs in its detail (docs/scheduling.md, "Routines"), newest first, a line each: how it
// ended in the gutter, when, what came of it, how long it took and what it cost. One is open, the
// newest until another is chosen: how it started and why it ended so, its session as a link, what
// that said last, a command's exit code and the last lines of its output, and its check's, folded.
import type { RoutineResponse } from '@shared/types';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { lazy, Suspense, useState } from 'react';
import { toast } from 'sonner';
import { useArchiveHosted } from '@/api/lifecycle';
import { ROUTINES_KEY } from '@/api/routines';
import { CodeBlock } from '@/components/code-block';
import { CopyButton } from '@/components/copy-button';
import { Line, lineClass } from '@/components/line';
import { StateShape } from '@/components/state-shape';
import { Button } from '@/components/ui/button';
import { toastFailure } from '@/features/errors/toast-failure';
import { loadMarkdown } from '@/lazy';
import { ROUTINE_HISTORY as H, ROUTINES } from '@/lib/glossary-routines';
import { monthWords, newestRunId, type RoutineFormat, type RunLine, runLine } from '@/lib/routines';
import { cn } from '@/lib/utils';

const Markdown = lazy(loadMarkdown);

export function RoutineRuns({
  name,
  runs,
  now,
  fmt,
}: {
  name: string;
  /** Undefined while they load. */
  runs: RoutineResponse['runs'] | undefined;
  now: number;
  fmt: RoutineFormat;
}) {
  // Undefined: the newest is open; null: the owner closed the one that was.
  const [chosen, setChosen] = useState<string | null | undefined>(undefined);
  const open = chosen === undefined ? newestRunId(runs ?? [], now) : chosen;
  const month = runs ? monthWords(runs, now) : null;
  return (
    <section aria-labelledby="routine-runs" data-routine-runs="" className="grid gap-1">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h3 id="routine-runs" tabIndex={-1} className="type-section outline-none">
          <span className="sr-only">{H.of(name)}</span>
          {H.heading}
        </h3>
        {month && <p className="fact">{month}</p>}
      </div>
      {!runs ? (
        <p className="text-muted-foreground text-sm">{H.loading}</p>
      ) : runs.length === 0 ? (
        <p className="text-muted-foreground text-sm">{H.empty}</p>
      ) : (
        <ol className="-mx-1">
          {runs.map((run) => {
            const line = runLine(run, fmt);
            const shown = line.id === open;
            return (
              <li key={line.id} data-run={line.id}>
                <button
                  type="button"
                  aria-expanded={shown}
                  onClick={() => setChosen(shown ? null : line.id)}
                  className={cn(lineClass({ open: shown }))}
                >
                  <Line
                    mark={<StateShape shape={line.shape} label={line.outcome} />}
                    facts={
                      <>
                        {line.duration && <span>{line.duration}</span>}
                        {line.cost && <span className="min-w-12 text-right">{line.cost}</span>}
                      </>
                    }
                  >
                    <span className="flex min-w-0 items-baseline gap-2">
                      <span className="fact min-w-32 shrink-0">{line.when}</span>
                      <span className="min-w-0 truncate">
                        <span data-outcome={line.outcomeId}>{line.outcome}</span>
                        {line.gist && <span className="text-muted-foreground">. {line.gist}</span>}
                      </span>
                    </span>
                  </Line>
                </button>
                {shown && <RunBody line={line} />}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/** Its session is archived: said, with the way back. */
function BringBack({ hostedId }: { hostedId: string }) {
  const archive = useArchiveHosted();
  const queryClient = useQueryClient();
  return (
    <span data-run-archived="" className="inline-flex items-baseline gap-2">
      {H.archived}
      <Button
        type="button"
        size="xs"
        variant="ghost"
        disabled={archive.isPending}
        onClick={() =>
          archive.mutate(
            { ids: [hostedId], archived: false },
            {
              onSuccess: () => {
                toast.success(H.broughtBack);
                void queryClient.invalidateQueries({ queryKey: ROUTINES_KEY });
              },
              onError: (e) => toastFailure(ROUTINES.failed.action(H.bringBack), e),
            },
          )
        }
        className="pointer-coarse:h-11"
      >
        {H.bringBack}
      </Button>
    </span>
  );
}

/** What its check did: folded, but for a run that ended with it. */
function Check({
  label,
  output,
  open,
}: NonNullable<RunLine['check']> & {
  open: boolean;
}) {
  return (
    <details data-run-check="" open={open} className="min-w-0 text-muted-foreground text-xs">
      <summary className="cursor-pointer pointer-coarse:py-3">{label}</summary>
      <div className="pt-1.5">
        {output ? (
          <CodeBlock
            code={output}
            language={null}
            label={label}
            copies={H.copiesCheck}
            scrollClassName="max-h-60"
          />
        ) : (
          H.checkQuiet
        )}
      </div>
    </details>
  );
}

/** The open run, under its line, from where the line's words start. */
function RunBody({ line }: { line: RunLine }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2 pt-1 pr-2 pb-3 pl-7">
      {line.why && <p className="text-sm [overflow-wrap:anywhere]">{line.why}</p>}
      <div className="flex flex-wrap items-baseline gap-x-3 text-muted-foreground text-xs">
        <span>{line.trigger}</span>
        {line.exit && <span className="fact">{line.exit}</span>}
        {line.hostedId && (
          <Link to="/sessions/{-$id}" params={{ id: line.hostedId }} className="text-link">
            {H.session}
          </Link>
        )}
        {line.archived && line.hostedId && <BringBack hostedId={line.hostedId} />}
      </div>
      {line.output && line.hostedId && (
        <section aria-label={H.said} data-run-said="" className="grid min-w-0 gap-1">
          <div className="flex items-center gap-1">
            <h4 className="font-normal text-muted-foreground text-xs">{H.said}</h4>
            <CopyButton
              text={line.output}
              what={H.copiesSaid}
              className="size-6 pointer-coarse:size-11"
            />
          </div>
          <Suspense fallback={<p className="whitespace-pre-wrap text-sm">{line.output}</p>}>
            <Markdown text={line.output} className="max-w-none" />
          </Suspense>
        </section>
      )}
      {line.output && !line.hostedId && (
        <CodeBlock
          code={line.output}
          language={null}
          label={H.output}
          copies={H.copiesOutput}
          scrollClassName="max-h-80"
        />
      )}
      {line.check && <Check {...line.check} open={line.outcomeId === 'nothing'} />}
    </div>
  );
}
