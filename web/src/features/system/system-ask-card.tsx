import { systemAct, systemTarget } from '@shared/system-words';
import type { SystemAsk } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { systemRequestsQuery, useAnswerSystem } from '@/api/system';
import { Button } from '@/components/ui/button';
import { CardActions, CardFrame } from '@/features/conversation/card-frame';
import { toastFailure } from '@/features/errors/toast-failure';
import { onlyOnMac } from '@/features/remote/caller';
import { SYSTEM_ASKS } from '@/lib/glossary-system';
import { reachLine, readyLine, systemChoices } from '@/lib/system-asks';
import { cn } from '@/lib/utils';

/**
 * What a session asks to have opened on this computer, whole, with its own line for why, and the
 * answers: this once, remembered for the session or its project, or no. Only at this computer: a
 * paired device sees what waits and where it is answered. The chat's waiting card, for To do, the
 * needs-you panel, the home pane and the chat.
 */
export function SystemAskCard({
  ask,
  onAnswered,
  className,
}: {
  ask: SystemAsk;
  onAnswered?: (allowed: boolean) => void;
  className?: string;
}) {
  const answer = useAnswerSystem();
  const open = useQuery(systemRequestsQuery).data?.appOpen;
  const elsewhere = onlyOnMac();
  const reach = reachLine(ask);
  const ready = readyLine(ask);
  const act = systemAct(ask);
  return (
    <CardFrame
      as="section"
      tone="waiting"
      title={act}
      aria-label={act}
      data-system-ask={ask.id}
      className={cn('text-sm', className)}
    >
      <pre className="max-h-[max(10rem,24dvh)] overflow-auto whitespace-pre-wrap rounded-md border bg-(--code-bg) px-2.5 py-1 font-mono text-(--code-plain) text-sm [overflow-wrap:anywhere]">
        {systemTarget(ask)}
      </pre>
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
          <CardActions className="flex flex-wrap items-start gap-2">
            {systemChoices(ask).map((choice) => (
              <Button
                key={choice.id}
                size="sm"
                variant={choice.id === 'once' ? 'default' : 'outline'}
                className="pointer-coarse:h-11"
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
          </CardActions>
          {reach && <p className="text-muted-foreground text-xs">{reach}</p>}
          {open === false && (
            <p className="text-muted-foreground text-xs">{SYSTEM_ASKS.appClosed}</p>
          )}
        </>
      )}
    </CardFrame>
  );
}
