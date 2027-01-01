// The two acts of each thing Vitrine does by itself that waits on To do, through the routes its own
// page calls, and Leave it, which only To do has. The list and the counts are asked again after.
import type { TodoAutomation } from '@shared/types';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { useCarryOn, useWakeUpAction } from '@/api/lifecycle';
import { useLongWrite } from '@/api/long';
import { useRoutineCall } from '@/api/routines';
import { useLeaveTodo } from '@/api/todo';
import { toastFailure } from '@/features/errors/toast-failure';
import { AUTOMATION } from '@/lib/glossary-todo';

export function useAutomationActs(): {
  /** `check`: the proposal's, as the detail shows it. */
  act: (entry: TodoAutomation, which: 'main' | 'leave', check?: string) => void;
  busy: boolean;
} {
  const client = useQueryClient();
  const routine = useRoutineCall();
  const wake = useWakeUpAction();
  const carryOn = useCarryOn();
  const leave = useLeaveTodo();
  const charter = useLongWrite();
  const [busy, setBusy] = useState(false);
  const call = (a: TodoAutomation, main: boolean, check?: string): Promise<unknown> | null => {
    switch (a.kind) {
      case 'proposed':
        return a.routineId
          ? routine.mutateAsync(
              main
                ? { id: a.routineId, call: 'accept', ...(check === undefined ? {} : { check }) }
                : { id: a.routineId, call: 'dismiss' },
            )
          : null;
      case 'paused':
        return a.routineId && main
          ? routine.mutateAsync({ id: a.routineId, call: 'resume' })
          : null;
      case 'missed':
        if (!main) return leave.mutateAsync(a.key);
        return a.routineId ? routine.mutateAsync({ id: a.routineId, call: 'run' }) : null;
      case 'wake-held':
        return a.scheduleId
          ? wake.mutateAsync({ id: a.scheduleId, action: main ? 'now' : 'cancel' })
          : null;
      case 'carry-on':
        if (!main) return leave.mutateAsync(a.key);
        return a.scheduleId ? carryOn.mutateAsync(a.scheduleId) : null;
      case 'charter':
        return a.sessionId && a.textId
          ? charter.mutateAsync({
              id: a.sessionId,
              write: { to: 'charter', body: { act: main ? 'keep' : 'drop', id: a.textId } },
            })
          : null;
      case 'lesson':
        return a.memoryOf && a.lessonId
          ? charter.mutateAsync({
              id: a.memoryOf,
              write: {
                to: 'lesson',
                lesson: a.lessonId,
                body: { act: main ? 'share' : 'unshare' },
              },
            })
          : null;
    }
  };
  return {
    busy,
    act: (a, which, check) => {
      const words = AUTOMATION.kinds[a.kind];
      const sent = call(a, which === 'main', check);
      if (!sent) return;
      setBusy(true);
      sent
        .then(
          async () => {
            toast.success(which === 'main' ? words.did(a.title) : words.left(a.title));
            await Promise.all(
              ['todo', 'board'].map((key) => client.invalidateQueries({ queryKey: [key] })),
            );
          },
          (error: Error) =>
            toastFailure(AUTOMATION.failed(which === 'main' ? words.main : words.leave), error),
        )
        .finally(() => setBusy(false));
    },
  };
}
