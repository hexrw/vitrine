// The Inbox's one way to act on a notice's matter: each act through the function its own page calls
// (api/routines.ts, api/lifecycle.ts, api/teams.ts, api/session-daemon.ts). One at a time. The notice is read once it is
// done; refused, the list is asked again, so a button the matter has outrun goes.
import type { InboxAct, InboxNotification } from '@shared/types';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useRestoreRoutine } from '@/api/inbox';
import { useAllowDeclined, useCarryOn, useWakeUpAction } from '@/api/lifecycle';
import { routineQuery, useRoutineCall } from '@/api/routines';
import { useDaemonRestart } from '@/api/session-daemon';
import { useTeamWrites } from '@/api/teams';
import { toastFailure } from '@/features/errors/toast-failure';
import { ACTS } from '@/lib/inbox-acts';

export function useInboxActs({
  read,
  said,
}: {
  read: (n: InboxNotification) => void;
  /** Says it is done, with Undo when there is one. */
  said: (title: string, undo: (() => void) | null) => void;
}) {
  const client = useQueryClient();
  const routine = useRoutineCall();
  const wake = useWakeUpAction();
  const carryOn = useCarryOn();
  const allow = useAllowDeclined();
  const restore = useRestoreRoutine();
  const teams = useTeamWrites();
  const daemon = useDaemonRestart();
  const going = useRef(false);
  const [busy, setBusy] = useState(false);
  const call = ({ act, id }: InboxAct): Promise<unknown> => {
    switch (act) {
      case 'run':
      case 'resume':
        return routine.mutateAsync({ id, call: act });
      case 'accept': {
        // The proposal as the notice shows it (proposal.tsx): its check is accepted word for word.
        const check = client.getQueryData(routineQuery(id).queryKey)?.routine.check?.command;
        return routine.mutateAsync({ id, call: act, ...(check === undefined ? {} : { check }) });
      }
      case 'decline':
        return routine.mutateAsync({ id, call: 'dismiss' });
      case 'wake':
        return wake.mutateAsync({ id, action: 'now' });
      case 'carryOn':
        return carryOn.mutateAsync(id);
      case 'allow':
        return allow.mutateAsync(id);
      case 'endTeam':
        return teams.end.mutateAsync(id);
      case 'cancelRestart':
        return daemon.mutateAsync(null);
    }
  };
  const run = async (n: InboxNotification, act: InboxAct): Promise<void> => {
    if (going.current) return;
    going.current = true;
    setBusy(true);
    const words = ACTS[act.act];
    try {
      await call(act);
      // A declined proposal can be proposed again and an ended team brought back; what the other
      // acts began is under way.
      const onError = (error: Error) => toastFailure(words.failed, error);
      const undo =
        act.act === 'decline'
          ? () => restore.mutate(act.id, { onError })
          : act.act === 'endTeam'
            ? () => teams.edit.mutate({ id: act.id, dissolved: false }, { onError })
            : null;
      said(words.done(n.about?.label ?? n.title), undo);
      read(n);
    } catch (error) {
      toastFailure(words.failed, error);
    } finally {
      going.current = false;
      setBusy(false);
      void client.invalidateQueries({ queryKey: ['inbox'] });
    }
  };
  return { busy, run };
}
