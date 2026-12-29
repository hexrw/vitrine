// A long-living session's memory on its page (docs/long-living.md): reading it, the mode, the charter
// with its proposals, the lessons and the export. All of it is the owner's (src/server/owner-table.ts):
// a session has `vitrine charter` and `vitrine lesson`, which only propose and only write its own
// notes. A paired device may do all of it but turn the mode on, which is decided at the computer that
// runs the session.
import type { Context, Hono } from 'hono';
import type { Db } from '../core/db.ts';
import { getHosted, hostedIdsOf } from '../core/hosted.ts';
import { memoryMarkdown, viewOf } from '../core/long/export.ts';
import {
  addLesson,
  dropLesson,
  editLesson,
  findLesson,
  formRefusal,
  keepLesson,
  type LessonInput,
  pinLesson,
  versionsOf,
} from '../core/long/lessons.ts';
import {
  dropText,
  keepText,
  LongError,
  type MemoryRow,
  makeLong,
  memoryOf,
  memoryOfHosted,
  setMode,
  setText,
} from '../core/long/memory.ts';
import { getSession } from '../core/store.ts';
import { CHARTER_PARTS } from '../shared/long.ts';
import type {
  LongCharterPart,
  LongLessonVersionsResponse,
  LongMode,
  LongResponse,
} from '../shared/types.ts';
import { callerOf } from './gate.ts';

const AT = '/api/sessions/:id/long';

/** Why a device away from the computer does not turn it on; it may turn it off. */
export const LONG_AT_COMPUTER =
  'A session is made long-living at the computer that runs it; from here you may make it a normal one again.';

type Body = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

async function bodyOf(c: Context): Promise<Body> {
  const value: unknown = await c.req.json().catch(() => null);
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new LongError('expected a JSON object');
  }
  return value as Body;
}

const lessonOf = (body: Body): LessonInput => ({
  rule: str(body.rule),
  happened: str(body.happened),
  when: str(body.when).trim() || null,
});

interface Whose {
  sessionId: string | null;
  hostedId: string | null;
  title: string;
}

/** Whether a session has a lasting memory, and whether it is in use: what its page asks before it reads it. */
export function longModeOf(db: Db, sessionId: string): { mode: LongMode } | null {
  const memory = memoryOf(db, sessionId);
  return memory ? { mode: memory.mode as LongMode } : null;
}

export function longRoutes(
  app: Hono,
  db: Db,
  { notify }: { notify: (sessions?: string[]) => void },
): void {
  /** A Claude session's id, or a hosted record's before Claude has started in it. */
  const whose = (id: string): Whose => {
    const hosted = getHosted(db, id);
    const sessionId = hosted ? hosted.claudeSessionId : id;
    const card = sessionId ? getSession(db, sessionId) : null;
    if (!hosted && !card) throw new LongError(`no session ${id}`, 404);
    return {
      sessionId,
      hostedId: hosted?.id ?? hostedIdsOf(db, id).at(-1) ?? null,
      title: hosted?.title ?? card?.name ?? 'A session',
    };
  };
  const memoryFor = ({ sessionId, hostedId }: Whose): MemoryRow | null =>
    (sessionId ? memoryOf(db, sessionId) : null) ??
    (hostedId && !sessionId ? memoryOfHosted(db, hostedId) : null);
  const known = (who: Whose): MemoryRow => {
    const memory = memoryFor(who);
    if (!memory)
      throw new LongError('This session never was long-living, so it has no memory.', 404);
    return memory;
  };
  const answer = (c: Context, who: Whose) => {
    const memory = memoryFor(who);
    return c.json({ memory: memory ? viewOf(db, memory) : null } satisfies LongResponse);
  };
  /** Runs a route's work, a refusal answered in its words. */
  const saying =
    (work: (c: Context) => Response | Promise<Response>) =>
    async (c: Context): Promise<Response> => {
      try {
        return await work(c);
      } catch (error) {
        if (error instanceof LongError) return c.json({ error: error.message }, error.status);
        throw error;
      }
    };
  const changed = (c: Context, who: Whose) => {
    notify(who.sessionId ? [who.sessionId] : undefined);
    return answer(c, who);
  };
  const id = (c: Context) => c.req.param('id') ?? '';

  app.get(
    AT,
    saying((c) => answer(c, whose(id(c)))),
  );

  app.post(
    `${AT}/mode`,
    saying(async (c) => {
      const body = await bodyOf(c);
      const who = whose(id(c));
      if (body.mode === 'normal') {
        const memory = memoryFor(who);
        if (memory) setMode(db, memory, 'normal');
        return changed(c, who);
      }
      if (body.mode !== 'long') throw new LongError('mode: long or normal');
      if (callerOf(c).kind !== 'local') return c.json({ error: LONG_AT_COMPUTER }, 403);
      makeLong(db, who, str(body.purpose) || null);
      return changed(c, who);
    }),
  );

  app.post(
    `${AT}/charter`,
    saying(async (c) => {
      const body = await bodyOf(c);
      const who = whose(id(c));
      const memory = known(who);
      if (body.act === 'set') {
        const part = CHARTER_PARTS.find((p): p is LongCharterPart => p === body.part);
        if (!part) throw new LongError(`part: ${CHARTER_PARTS.join(', ')}`);
        setText(db, memory.id, part, str(body.text));
      } else if (body.act === 'keep') keepText(db, memory.id, str(body.id));
      else if (body.act === 'drop') dropText(db, memory.id, str(body.id));
      else throw new LongError('act: set, keep or drop');
      return changed(c, who);
    }),
  );

  app.post(
    `${AT}/lessons`,
    saying(async (c) => {
      const lesson = lessonOf(await bodyOf(c));
      const who = whose(id(c));
      const memory = known(who);
      const wrong = formRefusal(lesson);
      if (wrong) throw new LongError(wrong);
      addLesson(db, memory.id, lesson, { by: 'owner' });
      return changed(c, who);
    }),
  );

  app.get(
    `${AT}/lessons/:lesson`,
    saying((c) => {
      const row = findLesson(db, known(whose(id(c))).id, c.req.param('lesson') ?? '');
      return c.json({ versions: versionsOf(db, row.id) } satisfies LongLessonVersionsResponse);
    }),
  );

  app.post(
    `${AT}/lessons/:lesson`,
    saying(async (c) => {
      const body = await bodyOf(c);
      const who = whose(id(c));
      const row = findLesson(db, known(who).id, c.req.param('lesson') ?? '');
      switch (body.act) {
        case 'edit':
          editLesson(db, row, lessonOf(body));
          break;
        case 'pin':
        case 'unpin':
          pinLesson(db, row, body.act === 'pin');
          break;
        case 'keep':
          keepLesson(db, row);
          break;
        case 'drop':
          dropLesson(db, row, 'owner', str(body.why).trim().slice(0, 240) || null);
          break;
        default:
          throw new LongError('act: edit, pin, unpin, keep or drop');
      }
      return changed(c, who);
    }),
  );

  app.get(
    `${AT}/export`,
    saying((c) => {
      const who = whose(id(c));
      const text = memoryMarkdown(db, known(who), { title: who.title });
      const name = `${
        who.title
          .replace(/[^\p{L}\p{N}]+/gu, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 60) || 'session'
      }-memory.md`;
      return new Response(text, {
        headers: {
          'content-type': 'text/markdown; charset=utf-8',
          'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
          'cache-control': 'no-store',
        },
      });
    }),
  );
}
