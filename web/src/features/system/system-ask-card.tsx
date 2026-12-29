import { systemAct, systemTarget } from '@shared/system-words';
import type { SystemAsk } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { systemRequestsQuery, useAnswerSystem } from '@/api/system';
import { Button } from '@/components/ui/button';
import { toastFailure } from '@/features/errors/toast-failure';
import { onlyOnMac } from '@/features/remote/caller';
import { SYSTEM_ASKS } from '@/lib/glossary-system';
import { reachLine, readyLine, systemChoices } from '@/lib/system-asks';

/**
 * What a session asks to have opened on this computer, whole, with its own line for why, and the
 * answers: this once, remembered for the session or its project, or no. Only at this computer: a
 * paired device sees what waits and where it is answered.
 */
export function SystemAskCard({
  ask,
  onAnswered,
}: {
  ask: SystemAsk;
  onAnswered?: (allowed: boolean) => void;
}) {
  const answer = useAnswerSystem();
  const open = useQuery(systemRequestsQuery).data?.appOpen;
  const elsewhere = onlyOnMac();
  const reach = reachLine(ask);
  const ready = readyLine(ask);
  return (
    <div data-system-ask={ask.id} className="grid max-w-3xl gap-2 text-sm">
      <p className="font-medium">{systemAct(ask)}</p>
      <p className="whitespace-pre-wrap break-all rounded-lg bg-fill px-3 py-2 font-mono text-xs">
        {systemTarget(ask)}
      </p>
      {ask.shell && <p>{SYSTEM_ASKS.shell}</p>}
      {ask.why && (
        <p className="break-words text-muted-foreground">
          {SYSTEM_ASKS.why} {ask.why}
        </p>
      )}
      {elsewhere ? (
        <p className="text-muted-foreground">{elsewhere}</p>
      ) : (
        <>
          {ready && <p className="text-muted-foreground">{ready}</p>}
          <div className="flex flex-wrap gap-2">
            {systemChoices(ask).map((choice) => (
              <Button
                key={choice.id}
                size="sm"
                variant={choice.id === 'once' ? 'default' : 'outline'}
                disabled={answer.isPending}
                onClick={() =>
                  answer.mutate(
                    { id: ask.id, ...choice.answer },
                    {
                      onSuccess: () => onAnswered?.(choice.answer.allow),
                      onError: (error) => toastFailure(SYSTEM_ASKS.failed, error),
                    },
                  )
                }
              >
                {choice.label}
              </Button>
            ))}
          </div>
          {reach && <p className="text-muted-foreground text-xs">{reach}</p>}
          {open === false && (
            <p className="text-muted-foreground text-xs">{SYSTEM_ASKS.appClosed}</p>
          )}
        </>
      )}
    </div>
  );
}
