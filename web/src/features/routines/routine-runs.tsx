// A routine's history in a side sheet (docs/scheduling.md, "Routines"): its runs, newest first,
// each with when, how it started, its outcome and why, the session as a link, a script's exit code
// and the last lines of its output, and what it cost.
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { routineQuery } from '@/api/routines';
import { Badge } from '@/components/ui/badge';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { ROUTINE_HISTORY as H } from '@/lib/glossary-routines';
import { badOutcome, type RoutineFormat, runLine } from '@/lib/routines';

export function RoutineRuns({
  id,
  name,
  fmt,
  onClose,
}: {
  /** The routine whose runs are shown; null closes the sheet. */
  id: string | null;
  name: string;
  fmt: RoutineFormat;
  onClose: () => void;
}) {
  return (
    <Sheet open={id !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full gap-0 sm:max-w-lg" data-routine-runs="">
        <SheetHeader>
          <SheetTitle>{H.title(name)}</SheetTitle>
          <SheetDescription>{H.description}</SheetDescription>
        </SheetHeader>
        {id && <RunList id={id} fmt={fmt} />}
      </SheetContent>
    </Sheet>
  );
}

function RunList({ id, fmt }: { id: string; fmt: RoutineFormat }) {
  const { data, isPending } = useQuery(routineQuery(id));
  if (isPending) return <p className="px-4 text-muted-foreground text-sm">{H.loading}</p>;
  const runs = data?.runs ?? [];
  if (runs.length === 0) return <p className="px-4 text-muted-foreground text-sm">{H.empty}</p>;
  return (
    <ol
      className="grid gap-0 overflow-y-auto px-4 pb-4"
      aria-label={H.title(data?.routine.name ?? '')}
    >
      {runs.map((run) => {
        const line = runLine(run, fmt);
        return (
          <li key={line.id} className="grid gap-1 border-b py-3 last:border-b-0" data-run={line.id}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-sm">{line.when}</span>
              <Badge
                variant={badOutcome(line.outcomeId) ? 'destructive' : 'secondary'}
                data-outcome={line.outcomeId}
              >
                {line.outcome}
              </Badge>
              <span className="text-muted-foreground text-xs">{line.trigger}</span>
            </div>
            {line.why && <p className="text-sm">{line.why}</p>}
            {(line.facts.length > 0 || line.hostedId) && (
              <p className="flex flex-wrap gap-x-3 text-muted-foreground text-xs">
                {line.facts.map((fact) => (
                  <span key={fact}>{fact}</span>
                ))}
                {line.hostedId && (
                  <Link
                    to="/sessions/{-$id}"
                    params={{ id: line.hostedId }}
                    className="text-foreground underline underline-offset-2"
                  >
                    {H.session}
                  </Link>
                )}
              </p>
            )}
            {line.output && (
              <details className="text-xs">
                <summary className="cursor-pointer text-muted-foreground">{H.output}</summary>
                <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-2 font-mono">
                  {line.output}
                </pre>
              </details>
            )}
          </li>
        );
      })}
    </ol>
  );
}
