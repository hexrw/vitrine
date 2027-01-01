// Above the box of a session without a terminal whose last turn was refused for want of a login
// (lib/chat-login.ts): a terminal for /login, and the turn once more. Trying again is a press of
// the owner's, and like a send from the box it asks first while the session's cache is gone.
import type { HostedSession } from '@shared/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { RotateCcw, SquareTerminal } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { sendPrompt } from '@/api/chat';
import { hostedSessionsQuery, patchList, useCreateHosted, useHostedAction } from '@/api/hosted';
import { StateShape } from '@/components/state-shape';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { loginStart, loginTerminal, startsAnew } from '@/lib/chat-login';
import { LOGIN } from '@/lib/glossary-chat';
import { COLD } from '@/lib/glossary-context';
import { useColdSend } from './cold-confirm';

export function LoginNeeded({ session }: { session: HostedSession }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const create = useCreateHosted();
  const action = useHostedAction();
  const cold = useColdSend(session);
  const [asked, setAsked] = useState(false);
  const list = useQuery({ ...hostedSessionsQuery, enabled: false }).data;
  const open = loginTerminal(list?.sessions ?? []);

  const show = (id: string, pane: 'chat' | 'terminal') =>
    void navigate({ to: '/sessions/{-$id}', params: { id }, search: { pane } });
  const showLogin = (id: string) => {
    show(id, 'terminal');
    toast(LOGIN.opened, {
      action: { label: LOGIN.back, onClick: () => show(session.id, 'chat') },
    });
  };
  const openLogin = () => {
    if (open) return showLogin(open.id);
    create.mutate(loginStart(session), {
      onSuccess: (made) => showLogin(made.id),
      onError: (error) => toast.error(`${LOGIN.openFailed}: ${error.message}`),
    });
  };

  const again = useMutation({
    // One id for the press, so a request repeated is sent once.
    mutationFn: async (sendId: string) => {
      if (startsAnew(session)) await action.mutateAsync({ id: session.id, action: 'stop' });
      return sendPrompt(session.id, LOGIN.prompt, sendId);
    },
    onSuccess: (answer) => patchList(client, answer.session),
    onError: (error) => toast.error(`${LOGIN.againFailed}: ${error.message}`),
  });
  const asks = cold.ask && asked;

  return (
    <section
      aria-label={LOGIN.name}
      data-chat-login=""
      className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm"
    >
      <StateShape shape="waiting" />
      <p role="status" className="min-w-0 flex-1 basis-48">
        {asks ? cold.words : LOGIN.line}
      </p>
      {/* Side by side, under the words where these leave them no room. */}
      <div className="ml-auto flex flex-wrap items-center gap-1">
        <Button
          variant="outline"
          size="sm"
          className="pointer-coarse:h-11"
          disabled={create.isPending}
          title={open ? undefined : LOGIN.openNote}
          onClick={openLogin}
        >
          {create.isPending ? (
            <Spinner aria-hidden="true" className="size-3.5" />
          ) : (
            <SquareTerminal aria-hidden="true" />
          )}
          {open ? LOGIN.show : LOGIN.open}
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="pointer-coarse:h-11"
          disabled={again.isPending}
          title={LOGIN.againNote}
          onClick={() => (cold.ask && !asks ? setAsked(true) : again.mutate(crypto.randomUUID()))}
        >
          {again.isPending ? (
            <Spinner aria-hidden="true" className="size-3.5" />
          ) : (
            <RotateCcw aria-hidden="true" />
          )}
          {asks ? COLD.sendAnyway : LOGIN.again}
        </Button>
      </div>
    </section>
  );
}
