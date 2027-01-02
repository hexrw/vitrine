// A long-living session's memory on its page (docs/long-living.md): reading it, the mode, the charter
// with its proposals, the lessons and the export. All of it is the owner's (src/server/owner-table.ts):
// a session has `vitrine charter` and `vitrine lesson`, which only propose and only write its own
// notes. A paired device may do all of it but turn the mode on, which is decided at the computer that
// runs the session. From outside it is read with the board access token.
import type { Context, Hono } from 'hono';
import type { Db } from '../core/db.ts';
import { getHosted, hostedIdsOf } from '../core/hosted.ts';
import { suggestLesson } from '../core/long/digest.ts';
import { memoryMarkdown, viewOf } from '../core/long/export.ts';
import { ownerDrops } from '../core/long/facts.ts';
import { type LongOptions, setOptions, setPaused, wordOf } from '../core/long/keep-store.ts';
import { keepingOf } from '../core/long/keep-view.ts';
import {
  addLesson,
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
  routineMemory,
  setMode,
  setText,
} from '../core/long/memory.ts';
import { addItem, closeItem, editItem, findItem, moveItem } from '../core/long/queue.ts';
import { scoreOf } from '../core/long/score.ts';
import { shareLesson, unshareLesson } from '../core/long/share.ts';
import { undoLast } from '../core/long/undo.ts';
import { getRoutine, ROUTINE_ID } from '../core/routines.ts';
import { secret } from '../core/secrets.ts';
import { getSession } from '../core/store.ts';
import { guardInstalled, installGuard } from '../hooks/guard-install.ts';
import { CHARTER_PARTS } from '../shared/long.ts';
import { isLongMay, LONG_MAY } from '../shared/long-keep.ts';
import type {
  LongCharterPart,
  LongLessonVersionsResponse,
  LongMode,
  LongResponse,
  LongScoreResponse,
  LongWord,
} from '../shared/types.ts';
import { callerOf } from './gate.ts';
import { refreshGuard } from './long/keeper.ts';
import { sessionSpendUsd } from './scheduler.ts';
import { writeRefused } from './settings-routes.ts';

const AT = '/api/sessions/:id/long';

/** Why a device away from the computer does not turn it on; it may turn it off. */
export const LONG_AT_COMPUTER =
  'A session is made long-living at the computer that runs it; from here you may make it short-living again.';

/** Its budget and what it may do with nobody there: no device away from the computer loosens them. */
export const BOUNDS_AT_COMPUTER =
  'Its budget and what it may do alone are changed at the computer that runs it; from here you may pause it.';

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
  /** What the runs of this routine share, in place of a session's. */
  routineId?: string;
}

/** What only a session has: a mode of its own, a charter, steps and a budget. */
const SESSION_ONLY = 'That is a session’s. A routine has its prompt and its times instead.';

/** Whether a session has a lasting memory, and whether it is in use: what its page asks before it reads it. */
export function longModeOf(
  db: Db,
  sessionId: string,
): { mode: LongMode; state: LongWord | null } | null {
  const memory = memoryOf(db, sessionId);
  return memory ? { mode: memory.mode as LongMode, state: wordOf(memory) } : null;
}

export function longRoutes(
  app: Hono,
  db: Db,
  {
    notify,
    spend = (sessionId) => sessionSpendUsd(db, sessionId),
    boardToken = () => secret('boardToken'),
  }: {
    notify: (sessions?: string[]) => void;
    spend?: (sessionId: string) => number;
    /** The board access token; the secrets' when not given. */
    boardToken?: () => string | undefined;
  },
): void {
  /**
   * A Claude session's id, a hosted record's before Claude has started in it, or a routine's, whose
   * runs share a memory: its playbook and states are read and changed as a session's are.
   */
  const whose = (id: string): Whose => {
    if (ROUTINE_ID.test(id)) {
      const routine = getRoutine(db, id);
      if (!routine || routine.state === 'deleted') throw new LongError(`no routine ${id}`, 404);
      return { sessionId: null, hostedId: null, title: routine.name, routineId: id };
    }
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
  const sessionOf = (id: string): Whose => {
    const who = whose(id);
    if (who.routineId) throw new LongError(SESSION_ONLY, 409);
    return who;
  };
  const memoryFor = ({ sessionId, hostedId, routineId }: Whose): MemoryRow | null =>
    routineId
      ? routineMemory(db, routineId)
      : ((sessionId ? memoryOf(db, sessionId) : null) ??
        (hostedId && !sessionId ? memoryOfHosted(db, hostedId) : null));
  const known = (who: Whose): MemoryRow => {
    const memory = memoryFor(who);
    if (!memory)
      throw new LongError(
        who.routineId
          ? 'No run of this routine has kept anything yet.'
          : 'This session never was long-living, so it has no memory.',
        404,
      );
    return memory;
  };
  const answer = (c: Context, who: Whose) => {
    const memory = memoryFor(who);
    if (!memory) return c.json({ memory: null } satisfies LongResponse);
    // Nothing has a routine go on by itself but its times.
    if (who.routineId) return c.json({ memory: viewOf(db, memory) } satisfies LongResponse);
    const keeping = keepingOf(db, memory, { spend, guarded: guardInstalled() });
    return c.json({ memory: { ...viewOf(db, memory), keeping } } satisfies LongResponse);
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
  /** A read: the owner's words to the session and its handoffs, for no caller from outside. */
  const reading = (work: (c: Context) => Response) =>
    saying((c) => {
      const no = writeRefused(c, boardToken, 'a session’s memory is read');
      return no ? c.json({ error: no }, 403) : work(c);
    });
  const changed = (c: Context, who: Whose) => {
    notify(who.sessionId ? [who.sessionId] : undefined);
    return answer(c, who);
  };
  const id = (c: Context) => c.req.param('id') ?? '';

  app.get(
    AT,
    reading((c) => answer(c, whose(id(c)))),
  );

  app.post(
    `${AT}/mode`,
    saying(async (c) => {
      const body = await bodyOf(c);
      const who = sessionOf(id(c));
      if (body.mode === 'normal') {
        const memory = memoryFor(who);
        if (memory) setMode(db, memory, 'normal');
        refreshGuard(db);
        return changed(c, who);
      }
      if (body.mode !== 'long') throw new LongError('mode: long or normal');
      if (callerOf(c).kind !== 'local') return c.json({ error: LONG_AT_COMPUTER }, 403);
      const made = makeLong(db, who, str(body.purpose) || null);
      if (typeof body.unwatched === 'boolean') setOptions(db, made, { unwatched: body.unwatched });
      installGuard();
      refreshGuard(db);
      return changed(c, who);
    }),
  );

  /** What is left to do: the owner's steps come first when they say so, and all of it is theirs. */
  app.post(
    `${AT}/next`,
    saying(async (c) => {
      const body = await bodyOf(c);
      const who = sessionOf(id(c));
      addItem(db, known(who), { text: str(body.text), top: body.top === true }, 'owner');
      return changed(c, who);
    }),
  );

  app.post(
    `${AT}/next/:item`,
    saying(async (c) => {
      const body = await bodyOf(c);
      const who = sessionOf(id(c));
      const row = findItem(db, known(who), c.req.param('item') ?? '');
      switch (body.act) {
        case 'done':
          closeItem(db, row, { state: 'done', proof: null });
          break;
        case 'drop':
          closeItem(db, row, {
            state: 'dropped',
            why: str(body.why).trim().slice(0, 240) || 'by the owner',
          });
          break;
        case 'move':
          moveItem(db, row, Number(body.place));
          break;
        case 'edit':
          editItem(db, row, str(body.text));
          break;
        default:
          throw new LongError('act: done, drop, move or edit');
      }
      return changed(c, who);
    }),
  );

  // From wherever the owner is: a pause spends nothing, and going on is within the bounds.
  app.post(
    `${AT}/pause`,
    saying(async (c) => {
      const body = await bodyOf(c);
      if (typeof body.paused !== 'boolean') throw new LongError('paused: true or false');
      const who = sessionOf(id(c));
      const memory = known(who);
      if (memory.mode !== 'long') throw new LongError('It is a short-living session.', 409);
      setPaused(db, memory.id, body.paused);
      return changed(c, who);
    }),
  );

  app.post(
    `${AT}/bounds`,
    saying(async (c) => {
      if (callerOf(c).kind !== 'local') return c.json({ error: BOUNDS_AT_COMPUTER }, 403);
      const body = await bodyOf(c);
      const who = sessionOf(id(c));
      const given: Partial<LongOptions> = {};
      if (body.dayUsd !== undefined) {
        if (body.dayUsd !== null && typeof body.dayUsd !== 'number')
          throw new LongError('dayUsd: a number of dollars, or null for the setting');
        given.dayUsd = body.dayUsd;
      }
      if (body.may !== undefined) {
        if (!Array.isArray(body.may) || !body.may.every(isLongMay))
          throw new LongError(`may: ${LONG_MAY.join(', ')}`);
        given.may = body.may;
      }
      if (body.deploy !== undefined) {
        if (!Array.isArray(body.deploy) || !body.deploy.every((x) => typeof x === 'string'))
          throw new LongError('deploy: a list of commands');
        given.deploy = body.deploy;
      }
      if (body.unwatched !== undefined) {
        if (typeof body.unwatched !== 'boolean') throw new LongError('unwatched: true or false');
        given.unwatched = body.unwatched;
      }
      setOptions(db, known(who), given);
      refreshGuard(db);
      return changed(c, who);
    }),
  );

  app.post(
    `${AT}/charter`,
    saying(async (c) => {
      const body = await bodyOf(c);
      const who = sessionOf(id(c));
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
    reading((c) => {
      const row = findLesson(db, known(whose(id(c))).id, c.req.param('lesson') ?? '');
      return c.json({ versions: versionsOf(db, row.id) } satisfies LongLessonVersionsResponse);
    }),
  );

  app.post(
    `${AT}/lessons/:lesson`,
    saying(async (c) => {
      const body = await bodyOf(c);
      const who = whose(id(c));
      const memory = known(who);
      const row = findLesson(db, memory.id, c.req.param('lesson') ?? '');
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
          ownerDrops(db, row, str(body.why).trim().slice(0, 240) || null);
          break;
        case 'suggest':
          suggestLesson(db, memory, row.id);
          break;
        case 'share':
          shareLesson(db, memory, row);
          break;
        case 'unshare':
          unshareLesson(db, row);
          break;
        default:
          throw new LongError('act: edit, pin, unpin, keep, suggest, share, unshare or drop');
      }
      return changed(c, who);
    }),
  );

  // The newest change no owner made; `at` is the one they saw.
  app.post(
    `${AT}/undo`,
    saying(async (c) => {
      const body = await bodyOf(c);
      if (typeof body.at !== 'number') throw new LongError('at: when the change was made');
      const who = whose(id(c));
      undoLast(db, known(who).id, body.at);
      return changed(c, who);
    }),
  );

  app.get(
    `${AT}/score`,
    reading((c) => {
      const memory = memoryFor(sessionOf(id(c)));
      const score = memory ? scoreOf(db, memory) : null;
      return c.json({ score } satisfies LongScoreResponse);
    }),
  );

  app.get(
    `${AT}/export`,
    reading((c) => {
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
