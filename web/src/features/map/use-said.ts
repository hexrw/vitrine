// What a session on the map says besides its state: the line the Sessions list has under its title,
// from the same answers the list reads (what it asks, what it does now, why it stopped).
import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import { doingFrom, useNowData } from '@/api/now';
import { todoQuery } from '@/api/queries';
import type { LineTone } from '@/components/line';
import type { MapNode } from '@/lib/map/scene';
import { asksNow, doesNow, rowLine, secondLine } from '@/lib/session-row';

export interface Said {
  text: string;
  tone: LineTone;
}

export function useSaid(waiting: boolean, now: number): (node: MapNode) => Said | null {
  const doing = useNowData();
  const todo = useQuery({ ...todoQuery('open'), enabled: waiting }).data;
  return useCallback(
    ({ session: s, linked, waits, word }) => {
      if (linked) {
        if (!waits) return null;
        return { text: [word, linked.waitingFor].filter(Boolean).join(': '), tone: 'waiting' };
      }
      if (!s) return null;
      const dialog = waits
        ? todo?.dialogs?.find((d) => d.session.id === s.claudeSessionId)
        : undefined;
      const does = doingFrom(doing, s.claudeSessionId);
      const busy = waits
        ? null
        : { ...does, words: doesNow(doing, s.claudeSessionId) ?? does.words };
      return secondLine(s, rowLine(s, busy, true, now), now, asksNow(dialog));
    },
    [doing, todo, now],
  );
}
