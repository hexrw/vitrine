// The read marks in the browser (lib/read-marks.ts; docs/remote.md, "What follows you"): the server
// keeps them for the person, so a session read here has no news on the phone. They come with the
// Sessions list; laid over them is what this page looked at and what other open pages tell, so a mark
// shows at once and no list is asked again for it.
import type { ReadMarksInput, ReadMarksResponse } from '@shared/types';
import {
  MarkOutbox,
  type Marks,
  mergeMarks,
  NO_MARKS,
  OLD_KEYS,
  oldMarks,
  parseReadEvent,
  settleMarks,
} from '@/lib/read-marks';
import { jsonBody } from './client';
import { after } from './event-stream';
import { hostedApi } from './hosted-api';

let mine: Marks = NO_MARKS;
const listeners = new Set<() => void>();

function setMine(next: Marks): void {
  if (next === mine) return;
  mine = next;
  for (const listener of listeners) listener();
}

/** The marks this page knows beyond the Sessions list's answer. */
export const pageMarks = (): Marks => mine;
export function onPageMarks(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Marks sent with this device's clock beside them: the server keeps them by its own. */
const send = (marks: Omit<ReadMarksInput, 'now'>): Promise<Marks> =>
  hostedApi<ReadMarksResponse>('/read-marks', {
    method: 'POST',
    body: jsonBody({ now: Date.now(), ...marks } satisfies ReadMarksInput),
    // Marks sent as the page goes away still arrive.
    keepalive: true,
  }).then(({ marks: kept }) => kept);

const outbox = new MarkOutbox({
  send: async (marks) => {
    const kept = await send({
      sessions: marks.sessions,
      ...(marks.home === null ? {} : { home: marks.home }),
    });
    setMine(settleMarks(mine, marks, kept));
  },
  now: () => Date.now(),
  after,
});

let leaving = false;
/** What waits goes as the page is hidden or left. */
function sendOnLeaving(): void {
  if (leaving) return;
  leaving = true;
  window.addEventListener('pagehide', () => outbox.flush());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') outbox.flush();
  });
}

function add(marks: Marks): void {
  sendOnLeaving();
  setMine(mergeMarks(mine, marks));
  outbox.add(marks);
}

/** The owner looked at a session, up to now. */
export const markSession = (id: string): void =>
  add({ sessions: { [id]: Date.now() }, home: null });
/** The owner left the home pane, or marked it all seen. */
export const markHome = (at: number): void => add({ sessions: {}, home: at });

/** A `read` event: what another open page marked. */
export const marksHeard = (data: string): void => setMine(mergeMarks(mine, parseReadEvent(data)));

/**
 * What this browser kept by itself before the server did, sent up once; the keys go once the server
 * has it (tried again at the next load otherwise). It counts here meanwhile.
 */
export function sendOldMarks(): void {
  const read = (key: string) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  };
  const old = oldMarks(read, Date.now());
  if (!old) return;
  setMine(mergeMarks(mine, { sessions: old.sessions ?? {}, home: old.home ?? null }));
  void send(old).then(
    () => {
      for (const key of Object.values(OLD_KEYS)) localStorage.removeItem(key);
    },
    () => {},
  );
}
