// The master's endpoints (src/shared/types.ts, the master agent). Mounted on the terminal bridge's
// app, so every request passes the hosted sessions' checks first (src/server/terminals.ts): a
// message spends the owner's usage and a press acts on their sessions. While the `master` setting
// is off they answer 403 and do nothing.
import type { Context, Hono } from 'hono';
import type {
  ChatAnswer,
  MasterEarlierConversation,
  MasterEarlierList,
  MasterEvent,
  MasterMemoryEdit,
  MasterMemoryState,
  MasterMemoryVersion,
  MasterPress,
  MasterState,
} from '../../shared/types.ts';
import { callerOf } from '../gate.ts';
import { MEMORY_KINDS, MEMORY_MAX } from './memory.ts';
import { type Master, MasterError } from './service.ts';

export const MASTER_PREFIX = '/api/master';
export const MASTER_STREAM = `${MASTER_PREFIX}/stream`;

const PING_MS = 25_000;
const OFF = 'The master is off; turn it on in Settings, under Master.';

const text = (body: Record<string, unknown>, key: string): string | null =>
  typeof body[key] === 'string' ? (body[key] as string) : null;

const ANSWER_KINDS = new Set(['allow', 'always', 'deny', 'answers', 'approve', 'keep-planning']);

/** What the owner chose on a card, checked for shape and size; null when it is malformed. */
export function pressChoice(input: Record<string, unknown>): MasterPress | null {
  const choice: MasterPress = {};
  const { ticks, via, answer } = input;
  if (ticks !== undefined) {
    if (
      !Array.isArray(ticks) ||
      ticks.length > 10 ||
      !ticks.every((x) => typeof x === 'string' && x.length > 0 && x.length <= 200)
    ) {
      return null;
    }
    choice.ticks = ticks as string[];
  }
  if (via !== undefined) {
    if (via !== 'now' && via !== 'next') return null;
    choice.via = via;
  }
  if (answer !== undefined) {
    if (
      !answer ||
      typeof answer !== 'object' ||
      !ANSWER_KINDS.has(String((answer as { kind?: unknown }).kind)) ||
      JSON.stringify(answer).length > 4000
    ) {
      return null;
    }
    choice.answer = answer as ChatAnswer;
  }
  return choice;
}

/** A Memory page edit from a request's body, or null when it is not one. */
export function memoryEdit(input: Record<string, unknown>): MasterMemoryEdit | null {
  const edit: MasterMemoryEdit = {};
  if (input.text !== undefined) {
    if (typeof input.text !== 'string' || input.text.length > 2 * MEMORY_MAX) return null;
    edit.text = input.text;
  }
  if (input.kind !== undefined) {
    const kind = MEMORY_KINDS.find((k) => k === input.kind);
    if (!kind) return null;
    edit.kind = kind;
  }
  if (input.pinned !== undefined) {
    if (typeof input.pinned !== 'boolean') return null;
    edit.pinned = input.pinned;
  }
  if (input.retired !== undefined) {
    if (typeof input.retired !== 'boolean') return null;
    edit.retired = input.retired;
  }
  return Object.keys(edit).length > 0 ? edit : null;
}

export function masterRoutes(
  app: Hono,
  master: Master,
  body: (req: Request) => Promise<Record<string, unknown>>,
  /** Told of each message as the owner writes it: where from is kept (src/core/sent-from.ts). */
  wrote: (c: Context) => void = () => {},
): void {
  const answer = async <
    T extends
      | MasterState
      | MasterEarlierList
      | MasterEarlierConversation
      | MasterMemoryState
      | { versions: MasterMemoryVersion[] },
  >(
    c: Context,
    run: () => T | Promise<T>,
  ) => {
    try {
      return c.json(await run());
    } catch (error) {
      if (error instanceof MasterError) return c.json({ error: error.message }, error.status);
      throw error;
    }
  };

  for (const path of [MASTER_PREFIX, `${MASTER_PREFIX}/*`]) {
    app.use(path, async (c, next) => {
      if (!master.enabled()) return c.json({ error: OFF }, 403);
      await next();
    });
  }

  app.get(MASTER_PREFIX, (c) =>
    answer(c, async () => {
      await master.check();
      return master.state();
    }),
  );

  app.get(MASTER_STREAM, (c) => {
    const encoder = new TextEncoder();
    let stop = () => {};
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const send = (event: MasterEvent) => {
          try {
            controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
          } catch {
            stop();
          }
        };
        const off = master.subscribe(send);
        const ping = setInterval(() => send({ t: 'ping' }), PING_MS);
        stop = () => {
          off();
          clearInterval(ping);
        };
        send({ t: 'state', state: master.state() });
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

  app.post(`${MASTER_PREFIX}/messages`, async (c) => {
    const input = await body(c.req.raw);
    const words = text(input, 'text');
    const picks = input.picks;
    const ids =
      picks === undefined
        ? []
        : Array.isArray(picks) && picks.every((p) => typeof p === 'string' && p.length <= 200)
          ? (picks as string[])
          : null;
    if (words === null || ids === null) {
      return c.json({ error: 'expected { text, picks?: string[] }' }, 400);
    }
    wrote(c);
    return answer(c, () => master.send(words, ids, callerOf(c)));
  });

  app.post(`${MASTER_PREFIX}/stop`, (c) => answer(c, () => master.stop()));

  app.post(`${MASTER_PREFIX}/new`, (c) => answer(c, () => master.newConversation()));

  // The earlier conversations: listed, read, continued, deleted (a few seconds to undo it).
  const EARLIER = `${MASTER_PREFIX}/conversations` as const;
  app.get(EARLIER, (c) => answer(c, () => master.earlier()));
  app.get(`${EARLIER}/:id`, (c) => answer(c, () => master.readEarlier(c.req.param('id'))));
  app.post(`${EARLIER}/:id/continue`, (c) =>
    answer(c, () => master.continueEarlier(c.req.param('id'))),
  );
  app.post(`${EARLIER}/:id/keep`, (c) => answer(c, () => master.keepEarlier(c.req.param('id'))));
  app.delete(`${EARLIER}/:id`, (c) => answer(c, () => master.deleteEarlier(c.req.param('id'))));

  app.post(`${MASTER_PREFIX}/off`, (c) => answer(c, () => master.off()));
  app.post(`${MASTER_PREFIX}/on`, (c) => answer(c, () => master.on()));
  // Check in now (Mac-only, src/server/mac-only.ts): held is refused with why.
  app.post(`${MASTER_PREFIX}/check-in`, (c) => answer(c, () => master.checkInNow()));

  app.post(`${MASTER_PREFIX}/cards/:id`, async (c) => {
    const input = await body(c.req.raw).catch(() => ({}) as Record<string, unknown>);
    const choice = pressChoice(input);
    if (!choice) {
      return c.json(
        {
          error: 'expected { dismiss?, ticks?: string[] (at most 10), via?: now | next, answer? }',
        },
        400,
      );
    }
    return answer(c, () =>
      master.press(c.req.param('id'), input.dismiss === true, choice, callerOf(c)),
    );
  });

  app.post(`${MASTER_PREFIX}/actions/:id/undo`, (c) =>
    answer(c, () => master.undo(c.req.param('id'))),
  );

  // Undo under an answer's change lines (settings, Inbox marks, a reminder).
  app.post(`${MASTER_PREFIX}/messages/:id/undo`, (c) =>
    answer(c, () => master.undoChanges(c.req.param('id'))),
  );

  // The Memory page (MasterMemoryState).
  app.get(`${MASTER_PREFIX}/memory`, (c) => answer(c, () => master.memoryState()));

  app.post(`${MASTER_PREFIX}/memory/forget-project`, async (c) => {
    const project = text(
      await body(c.req.raw).catch(() => ({}) as Record<string, unknown>),
      'project',
    );
    if (!project) return c.json({ error: 'expected { project }' }, 400);
    return answer(c, () => master.forgetProject(project));
  });

  app.post(`${MASTER_PREFIX}/memory`, async (c) => {
    const words = text(await body(c.req.raw).catch(() => ({}) as Record<string, unknown>), 'text');
    if (!words || words.length > 2 * MEMORY_MAX) return c.json({ error: 'expected { text }' }, 400);
    return answer(c, () => master.addInstruction(words));
  });

  app.get(`${MASTER_PREFIX}/memory/:id/versions`, (c) =>
    answer(c, () => master.memoryVersions(c.req.param('id'))),
  );

  app.post(`${MASTER_PREFIX}/memory/:id/restore`, async (c) => {
    const version = text(
      await body(c.req.raw).catch(() => ({}) as Record<string, unknown>),
      'version',
    );
    if (!version) return c.json({ error: 'expected { version }' }, 400);
    return answer(c, () => master.restoreMemory(c.req.param('id'), version));
  });

  app.patch(`${MASTER_PREFIX}/memory/:id`, async (c) => {
    const edit = memoryEdit(await body(c.req.raw).catch(() => ({}) as Record<string, unknown>));
    if (!edit) {
      return c.json(
        {
          error: `expected { text?: string, kind?: ${MEMORY_KINDS.join(' | ')}, pinned?: boolean, retired?: boolean }`,
        },
        400,
      );
    }
    return answer(c, () => master.editMemory(c.req.param('id'), edit));
  });

  app.delete(`${MASTER_PREFIX}/memory/:id`, (c) =>
    answer(c, () => master.forgetMemory(c.req.param('id'))),
  );

  app.post(`${MASTER_PREFIX}/direct`, async (c) => {
    const input = await body(c.req.raw);
    const session = text(input, 'session');
    const words = text(input, 'text');
    if (!session || words === null) return c.json({ error: 'expected { session, text }' }, 400);
    return answer(c, () => master.direct(session, words));
  });
}
