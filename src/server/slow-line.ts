// How long a connection may be quiet before the server lets it go, and what gets longer than the
// rest (docs/architecture.md, "Slow lines"). Bun closes one after 10 s in which nothing moved. A
// phone on a bad line needs longer for a video, a backup or a photo it sends, and only Linux cuts
// the reader of a large answer: there the socket says nothing until a third of its buffer, up to
// 1.3 MB, is free again, where a Mac's says so all along and each word starts the time over.
import type { Answer } from './errors.ts';
import { isRead } from './owner-table.ts';

/** Seconds for everything with no reason for more: Bun's own. */
export const QUIET_S = 10;

/**
 * Seconds for the reader of a file. At the largest buffer of a Linux socket a line of 11 kB/s gets
 * all of it, however large; one that took nothing for two minutes is dead, and is closed.
 */
export const FILE_QUIET_S = 120;

/**
 * Seconds for a request that brings much. Bun starts its time over only after 16 kB for each second
 * of it have come, on a Mac too, so below 16 kB/s this is the time for the whole upload. Just under
 * the 255 s where Bun stops counting.
 */
export const UPLOAD_QUIET_S = 240;

/** Above this a request's body is an upload: a file, not a form. */
export const UPLOAD_FROM = 16 * 1024;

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

/** Whether a request brings so much that a slow line needs longer for it. A read brings nothing. */
export function bringsMuch({ method, headers }: Request): boolean {
  if (isRead(method)) return false;
  return Number(headers.get('content-length')) > UPLOAD_FROM || headers.has('transfer-encoding');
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
