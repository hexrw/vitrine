// How long a connection may be quiet before the server lets it go, and what gets longer than the
// rest (docs/architecture.md, "Slow lines"). Bun closes one after 10 s in which nothing moved. A
// phone on a bad line needs longer for a video or a backup, and only Linux cuts the reader of a
// large answer: there the socket says nothing until a third of its buffer, up to 1.3 MB, is free
// again, where a Mac's says so all along and each word starts the time over.
import type { Answer } from './errors.ts';

/** Seconds for everything with no reason for more: Bun's own. */
export const QUIET_S = 10;

/**
 * Seconds for the reader of a file. At the largest buffer of a Linux socket a line of 11 kB/s gets
 * all of it, however large; one that took nothing for two minutes is dead, and is closed.
 */
export const FILE_QUIET_S = 120;

/** Bun's server, as far as it is asked here. */
export interface Timed {
  timeout(req: Request, seconds: number): void;
}

/** What plays or shows by itself; a stored file and a download say so in a header of their own. */
const MEDIA = /^(image|video|audio|font)\//;

/** Whether an answer is a file: a stored one, a download, a picture, a video. */
export function sendsFile({ headers }: Response): boolean {
  return (
    headers.has('accept-ranges') ||
    headers.has('content-disposition') ||
    MEDIA.test(headers.get('content-type') ?? '')
  );
}

/**
 * An answer, its reader given the time a file takes. Every route's answer passes here (serve.ts).
 * Its body is never looked at: Bun would send a file as a stream from then on.
 */
export function forSlowReader(srv: Timed, req: Request, answer: Answer): Answer {
  const timed = (res: Response | undefined) => {
    if (res && sendsFile(res)) srv.timeout(req, FILE_QUIET_S);
    return res;
  };
  return answer instanceof Promise ? answer.then(timed) : timed(answer);
}
