// The helper's endpoints (src/shared/types.ts, helper). Mounted on the terminal bridge's app, so
// every request passes the hosted sessions' checks first (src/server/terminals.ts): a message
// spends the owner's usage and can change their settings. While the helper is off they answer 403.
import type { Context, Hono } from 'hono';
import type { HelperEvent, HelperState } from '../../shared/types.ts';
import { callerOf } from '../gate.ts';
import { type Helper, HelperError } from './service.ts';

export const HELPER_PREFIX = '/api/helper';
export const HELPER_STREAM = `${HELPER_PREFIX}/stream`;

/** How often the stream says it is still there. */
const PING_MS = 25_000;

const text = (body: Record<string, unknown>, key: string): string | null =>
  typeof body[key] === 'string' ? (body[key] as string) : null;

export function helperRoutes(
  app: Hono,
  helper: Helper,
  body: (req: Request) => Promise<Record<string, unknown>>,
  /** Told of each message as the owner writes it: where from is kept (src/core/sent-from.ts). */
  wrote: (c: Context) => void = () => {},
): void {
  const answer = async (c: Context, run: () => HelperState | Promise<HelperState>) => {
    try {
      return c.json(await run());
    } catch (error) {
      if (error instanceof HelperError) return c.json({ error: error.message }, error.status);
      throw error;
    }
  };

  app.use(`${HELPER_PREFIX}/*`, async (c, next) => {
    if (!helper.enabled()) {
      return c.json({ error: 'The helper is off; turn it on in Settings, under Helper.' }, 403);
    }
    await next();
  });
  app.use(HELPER_PREFIX, async (c, next) => {
    if (!helper.enabled()) {
      return c.json({ error: 'The helper is off; turn it on in Settings, under Helper.' }, 403);
    }
    await next();
  });

  app.get(HELPER_PREFIX, (c) =>
    answer(c, async () => {
      await helper.check();
      return helper.state();
    }),
  );

  app.get(HELPER_STREAM, (c) => {
    const encoder = new TextEncoder();
    let stop = () => {};
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const send = (event: HelperEvent) => {
          try {
            controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
          } catch {
            stop();
          }
        };
        const off = helper.subscribe(send);
        const ping = setInterval(() => send({ t: 'ping' }), PING_MS);
        stop = () => {
          off();
          clearInterval(ping);
        };
        send({ t: 'state', state: helper.state() });
      },
      cancel() {
        stop();
      },
    });
    c.req.raw.signal.addEventListener('abort', () => stop());
    return new Response(stream, {
      headers: {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  });

  app.post(`${HELPER_PREFIX}/messages`, async (c) => {
    const input = await body(c.req.raw);
    const words = text(input, 'text');
    if (words === null) return c.json({ error: 'expected { text, page? }' }, 400);
    wrote(c);
    return answer(c, () => helper.send(words, text(input, 'page'), callerOf(c)));
  });

  app.post(`${HELPER_PREFIX}/stop`, (c) => answer(c, () => helper.stop()));

  app.post(`${HELPER_PREFIX}/new`, (c) => answer(c, () => helper.newConversation()));

  app.post(`${HELPER_PREFIX}/continue`, async (c) => {
    const id = text(await body(c.req.raw), 'id');
    if (!id) return c.json({ error: 'expected { id }' }, 400);
    return answer(c, () => helper.continue(id));
  });

  app.post(`${HELPER_PREFIX}/undo`, async (c) => {
    const message = text(await body(c.req.raw), 'message');
    if (!message) return c.json({ error: 'expected { message }' }, 400);
    return answer(c, () => helper.undo(message));
  });
}
