// When the trackers are asked (docs/tickets-board.md, "The page"): as the page opens, every two
// minutes while it is open and on screen, and by Refresh. The tickets kept stay on the page while
// they are; one reading at a time. Where the server refuses it, they are not asked again.
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '@/api/client';
import { readTicketBoard, ticketBoardQuery } from '@/api/ticket-board';
import { ticketSourcesQuery } from '@/api/tickets';
import { useTabVisible } from '@/hooks/use-tab-visible';
import { nextReadIn, opensElsewhere } from '@/lib/ticket-board';

interface Running {
  /** Asked for by the owner. */
  now: boolean;
  done: Promise<void>;
}

export interface Reading {
  reading: boolean;
  /** Why the server could not be asked, in its own words where it has some; null while it can. */
  failed: { why: string | null } | null;
  readNow: () => void;
}

/** `here` is false where the board does not open: nothing is asked then. */
export function useReading(project: string, here: boolean): Reading {
  const client = useQueryClient();
  const visible = useTabVisible();
  const [reading, setReading] = useState(false);
  const [failed, setFailed] = useState<Reading['failed']>(null);
  const running = useRef<Running | null>(null);
  const last = useRef<number | null>(null);
  const refused = useRef(false);

  const read = useCallback(
    (now: boolean): Promise<void> => {
      const before = running.current;
      // One that runs already will do, unless the owner asks while a quiet one does.
      if (before && (before.now || !now)) return before.done;
      const ask = async () => {
        await before?.done;
        setReading(true);
        try {
          const board = await readTicketBoard(project, now);
          const { queryKey } = ticketBoardQuery(project);
          // What was asked for before this answer came must not put the older tickets back.
          await client.cancelQueries({ queryKey });
          client.setQueryData(queryKey, board);
          // Ticket sources lists the GitHub Projects this reading found.
          void client.invalidateQueries({ queryKey: ticketSourcesQuery(project).queryKey });
          setFailed(null);
          refused.current = false;
        } catch (error) {
          refused.current = error instanceof ApiError && opensElsewhere(error.status);
          setFailed({ why: error instanceof ApiError ? error.said : null });
        }
        last.current = Date.now();
      };
      const mine: Running = { now, done: Promise.resolve() };
      mine.done = ask().then(() => {
        if (running.current !== mine) return;
        running.current = null;
        setReading(false);
      });
      running.current = mine;
      return mine.done;
    },
    [client, project],
  );

  useEffect(() => {
    if (!visible || !here) return;
    let stopped = false;
    let timer = 0;
    const step = () => {
      if (stopped) return;
      const wait = nextReadIn(last.current, Date.now(), refused.current);
      if (wait === null) return;
      if (wait > 0) timer = window.setTimeout(step, wait);
      else void read(false).then(step);
    };
    step();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [visible, here, read]);

  return { reading, failed, readNow: () => void read(true) };
}
