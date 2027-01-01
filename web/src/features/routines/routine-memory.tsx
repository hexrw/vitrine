// What the runs of a routine share (docs/long-living.md, "A routine's memory"), on the routine's
// page: the lessons they wrote, where the last one left off, and Undo for the last thing a run
// changed. The same lists as on a long-living session's page. Loaded when a routine keeps one.
import { useQuery } from '@tanstack/react-query';
import { longQuery } from '@/api/long';

import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList } from '@/components/ui/tabs';
import { InlineError } from '@/features/errors/error-box';
import { PlaybookTab, StateTab, Tab, useWrite } from '@/features/session/long-block';
import { useNow } from '@/hooks/use-now';
import { LONG_UNDO, LONG_MEMORY as LONG_WORDS, ROUTINE_MEMORY as WORDS } from '@/lib/glossary-long';
import { lastLine } from '@/lib/long';

export function RoutineMemory({ routineId }: { routineId: string }) {
  const now = useNow();
  const { data, error, refetch, isFetching } = useQuery(longQuery(routineId));
  const write = useWrite(routineId);
  const memory = data?.memory;
  const last = memory?.last;
  return (
    <section aria-labelledby="routine-memory-title" data-routine-memory="" className="grid gap-1.5">
      <h3 id="routine-memory-title" className="type-section" title={WORDS.about}>
        {WORDS.title}
      </h3>
      {error && !memory ? (
        <InlineError
          error={error}
          title={LONG_WORDS.notRead}
          retrying={isFetching}
          onTryAgain={() => void refetch()}
        />
      ) : !data ? (
        <Skeleton role="status" aria-label={LONG_WORDS.reading} className="h-20 rounded-lg" />
      ) : !memory ? (
        <p className="text-muted-foreground text-sm">{WORDS.none}</p>
      ) : (
        <>
          {last && (
            <div data-long-last={last.what} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <p className="min-w-0 flex-1 basis-60 break-words text-sm">
                <span className="text-muted-foreground">{LONG_UNDO.last}:</span>{' '}
                {lastLine(last, now)}
              </p>
              <Button
                size="sm"
                variant="outline"
                disabled={write.busy}
                title={LONG_UNDO.about}
                className="pointer-coarse:min-h-11"
                onClick={() => write.run({ to: 'undo', body: { at: last.at } })}
              >
                {LONG_UNDO.undo}
              </Button>
            </div>
          )}
          <Tabs defaultValue="playbook" className="min-w-0 gap-2">
            <TabsList className="h-8 w-auto max-w-sm bg-fill pointer-coarse:h-11!">
              <Tab value="playbook" count={memory.playbook.kept} />
              <Tab value="state" />
            </TabsList>
            <TabsContent value="playbook" className="min-w-0">
              <PlaybookTab
                sessionId={routineId}
                memory={memory}
                write={write}
                note={WORDS.playbookNote}
              />
            </TabsContent>
            <TabsContent value="state" className="min-w-0">
              <StateTab memory={memory} none={WORDS.noState} />
            </TabsContent>
          </Tabs>
        </>
      )}
    </section>
  );
}
