// HEAD requests. Hono answers a HEAD by running the GET route and sending its headers alone: the
// route's body is dropped unread, and nothing ever cancels it. A body that holds something until
// it is read to the end or cancelled (an event stream's subscription and timer, a backup's
// snapshot) would hold it until the server stops, once per HEAD.
import type { MiddlewareHandler } from 'hono';

/** Cancels the body a HEAD request's route made, so what it holds is let go. Mount it first. */
export const releaseHeadBody: MiddlewareHandler = async (c, next) => {
  await next();
  if (c.req.method === 'HEAD') await c.res.body?.cancel().catch(() => {});
};
