// The event streams' heartbeat (GET /api/events, GET /api/sessions/:id/chat/events): a `beat` event
// as a stream opens and every 20 s after, its data the milliseconds until the next. A connection a
// network dropped without a word looks open to a browser; the page sees that the beats stopped and
// opens the stream again (web/src/lib/event-stream.ts). A page that knows no `beat` ignores it.

export const HEARTBEAT = 'beat';
export const HEARTBEAT_MS = 20_000;

/** The heartbeat as a stream sends it. */
export const heartbeat = (ms: number = HEARTBEAT_MS): string =>
  `event: ${HEARTBEAT}\ndata: ${ms}\n\n`;

/** The time until the next heartbeat, from one's data; null when it does not say. */
export function untilNextBeat(data: unknown): number | null {
  const ms = Number(data);
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}
