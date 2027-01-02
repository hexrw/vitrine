// "May have stopped before the end" (docs/sessions.md): a strip over a session whose last message
// only promised work, on its page and over its chat and terminal, with Keep going. The press sends
// one plain prompt as the owner's own, the way typing it in the chat's box does, and like a send
// there it asks first while the session's cache is gone (cold-confirm.tsx): the strip then says
// what it costs and the button becomes Send anyway. Nothing here is ever sent without a press.
import type { HostedSession } from '@shared/types';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FastForward } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { sendPrompt } from '@/api/chat';
import { patchList } from '@/api/hosted';
import { StateShape } from '@/components/state-shape';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { COLD } from '@/lib/glossary-context';
import { STOPPED_EARLY } from '@/lib/glossary-terminal';
import { goesOnItself } from '@/lib/session-row';
import { cn } from '@/lib/utils';
import { useColdSend } from '../chat/cold-confirm';

/** Strips dismissed, or answered, by session: the message each was about. */
const dismissed = new Map<string, number | null>();

/** Sends the prompt: the strip's button, the row's menu and the palette. */
export function useKeepGoing() {
  const client = useQueryClient();
  const send = useMutation({
    // One id for the press, so a request repeated is typed once.
    mutationFn: ({ session, sendId }: { session: HostedSession; sendId: string }) =>
      sendPrompt(session.id, STOPPED_EARLY.prompt, sendId),
    onSuccess: (answer, { session }) => {
      dismissed.set(session.id, session.stoppedEarly?.at ?? null);
      patchList(client, answer.session);
      toast.success(STOPPED_EARLY.sent);
    },
    onError: (error) => toast.error(`${STOPPED_EARLY.failed}: ${error.message}`),
  });
  return {
    pending: send.isPending,
    run: (session: HostedSession) => send.mutate({ session, sendId: crypto.randomUUID() }),
  };
}

export function StoppedEarlyStrip({
  session,
  className,
}: {
  session: HostedSession;
  className?: string;
}) {
  const go = useKeepGoing();
  const cold = useColdSend(session);
  // Pressed once with the cache gone: it says the cost, and the next press sends.
  const [askedFor, setAskedFor] = useState<string | null>(null);
  const [, setShown] = useState(0);
  const at = session.stoppedEarly?.at ?? null;
  const gone = dismissed.has(session.id) && dismissed.get(session.id) === at;
  if (!session.stoppedEarly || gone) return null;
  const asks = cold.ask && askedFor === session.id;
  return (
    <section
      aria-label={STOPPED_EARLY.stripName}
      data-stopped-early=""
      className={cn('flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm', className)}
    >
      <StateShape shape="idle" />
      <p role="status" title={STOPPED_EARLY.why} className="min-w-0 flex-1 basis-48">
        {asks
          ? cold.words
          : [STOPPED_EARLY.line, goesOnItself(session) ? STOPPED_EARLY.lineLong : null]
              .filter(Boolean)
              .join(' ')}
      </p>
      {/* Side by side, under the words where these leave them no room. */}
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <Button
          variant="outline"
          size="sm"
          className="pointer-coarse:h-11"
          data-keep-going=""
          disabled={go.pending}
          title={STOPPED_EARLY.note}
          onClick={() => (cold.ask && !asks ? setAskedFor(session.id) : go.run(session))}
        >
          {go.pending ? (
            <Spinner aria-hidden="true" className="size-3.5" />
          ) : (
            <FastForward aria-hidden="true" />
          )}
          {asks ? COLD.sendAnyway : STOPPED_EARLY.keepGoing}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="pointer-coarse:h-11"
          onClick={() => {
            dismissed.set(session.id, at);
            setShown((n) => n + 1);
          }}
        >
          {STOPPED_EARLY.dismiss}
        </Button>
      </div>
    </section>
  );
}
