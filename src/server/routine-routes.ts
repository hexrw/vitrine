// Routines from the Routines page (docs/scheduling.md, "Routines"), on the terminals bridge's app so
// every one gets its checks, as the routes that start sessions do: the list with today's use of the
// caps, one routine with its runs, the Calendar's layer, making and editing one, Run now, pause,
// resume, skipping its next time and putting that back, delete, accepting or dismissing a session's
// proposal, taking a delete or a dismissal back, and running a check alone (Try it now).
//
// Making, changing, resuming, skipping, accepting and trying a check are the owner's only: they answer a browser page's
// request (Sec-Fetch-Site: same-origin, which every browser sends and a command does not), and are
// refused otherwise, so a command a session runs can only propose (`vitrine routine propose`). It
// is no sandbox: a session has the owner's rights on the Mac; the honest path is the only easy one.
// Reading the When box's words with the small model (routine-when.ts) is the owner's only too.
import type { Context, Hono } from 'hono';
import type { Db } from '../core/db.ts';
import { projectHolding } from '../core/hosted-rows.ts';
import { timePrefs } from '../core/reminders.ts';
import { checkProblem } from '../core/routine-check.ts';
import {
  acceptProposal,
  archivedAmong,
  createRoutine,
  dayStart,
  deleteRoutine,
  dismissProposal,
  editRoutine,
  getRoutine,
  listRoutines,
  type NewRoutine,
  NOTIFY,
  nextTimes,
  pauseRoutine,
  type RoutineResult,
  type RoutineRow,
  restoreRoutine,
  resumeRoutine,
  routineCalendar,
  routineLimits,
  routineProblem,
  routineView,
  runsOf,
  runsStartedSince,
  runView,
  skipNext,
  unskip,
} from '../core/routines.ts';
import { getSettings } from '../core/settings.ts';
import { folderProblem } from '../core/start.ts';
import { CHECK_SECONDS } from '../shared/routine-check.ts';
import { CLAUDE_DEFAULT } from '../shared/start-options.ts';
import type {
  RoutineCalendarResponse,
  RoutineCheck,
  RoutineCheckTried,
  RoutineCreate,
  RoutinePermissionMode,
  RoutineResponse,
  RoutineRunStarted,
  RoutineSaved,
  RoutinesResponse,
  RoutineWhen,
  RoutineWhenRead,
  StartEffort,
} from '../shared/types.ts';
import { WHEN_TEXT_MAX, type WhenReader, zoneKnown } from './routine-when.ts';
import type { Scheduler } from './scheduler.ts';

export const ROUTINES_PREFIX = '/api/routines';
/** The form's Try it now: it may take a check's five minutes. */
export const TRY_CHECK_PATH = `${ROUTINES_PREFIX}/try-check`;

export const OWNER_ONLY =
  'Routines are made, changed and resumed on the Routines page or with vitrine routine in your own terminal; a session may only propose one (vitrine routine propose).';

/** A browser page of this board sent it (the bridge already refused other sites). */
const fromPage = (c: Context) => c.req.header('sec-fetch-site') === 'same-origin';

async function body(c: Context): Promise<Record<string, unknown> | null> {
  try {
    const value = (await c.req.json()) as unknown;
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const numOrNull = (v: unknown) => (v === null ? null : num(v));

/** The `when` of a request, or undefined when absent or not one. */
function whenOf(v: unknown): RoutineWhen | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const w = v as Record<string, unknown>;
  if (w.kind === 'demand') return { kind: 'demand' };
  if (w.kind === 'once' && num(w.at) !== undefined) return { kind: 'once', at: w.at as number };
  if (
    w.kind === 'repeat' &&
    num(w.first) !== undefined &&
    w.repeat &&
    typeof w.repeat === 'object'
  ) {
    const r = w.repeat as Record<string, unknown>;
    const unit = (['day', 'week', 'month', 'year'] as const).find((u) => u === r.unit);
    if (!unit || num(r.n) === undefined) return undefined;
    const days = Array.isArray(r.days)
      ? r.days.filter((d): d is number => typeof d === 'number')
      : undefined;
    return {
      kind: 'repeat',
      first: w.first as number,
      repeat: { unit, n: r.n as number, ...(days ? { days } : {}) },
      tz: str(w.tz) ?? null,
    };
  }
  return undefined;
}

/** A start option as named: null, or Claude Code's own default, for none; checked by routineProblem. */
const named = <V extends string>(v: unknown): V | null | undefined =>
  v === undefined ? undefined : v === null || v === CLAUDE_DEFAULT ? null : (String(v) as V);

/**
 * A check as given: null for none, undefined when absent; a field of the wrong kind is one checkProblem
 * refuses, never one that is dropped.
 */
function checkGiven(v: unknown): RoutineCheck | null | undefined {
  if (v === undefined || v === null) return v;
  const c = (typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const whole = (n: unknown) => (n === undefined || n === null ? null : Number(n));
  return {
    command: str(c.command) ?? '',
    seconds: whole(c.seconds),
    nothingExit: whole(c.nothingExit),
  };
}

/** A number of its end as given; one of the wrong kind is refused with it, never dropped. */
const endGiven = (v: unknown): number | null | undefined =>
  v === undefined || v === null ? v : typeof v === 'number' ? v : Number.NaN;

/** The fields a create or an edit gives; undefined where absent. */
function fieldsOf(b: Record<string, unknown>): Partial<RoutineCreate> {
  const action = b.action === 'start' || b.action === 'run' ? b.action : undefined;
  const sessionMode =
    b.sessionMode === 'fresh' || b.sessionMode === 'continued' ? b.sessionMode : undefined;
  const missed = (['late-once', 'skip', 'ask'] as const).find((m) => m === b.missed);
  const notify = NOTIFY.find((n) => n === b.notify);
  return {
    name: str(b.name),
    action,
    prompt: b.prompt === null ? null : str(b.prompt),
    command: b.command === null ? null : str(b.command),
    cwd: str(b.cwd)?.trim(),
    model: b.model === null ? null : str(b.model)?.trim().slice(0, 100),
    permissionMode: named<RoutinePermissionMode>(b.permissionMode),
    effort: named<StartEffort>(b.effort),
    sessionMode,
    when: whenOf(b.when),
    missed,
    maxWorkMinutes: numOrNull(b.maxWorkMinutes),
    maxSpendUsd: numOrNull(b.maxSpendUsd),
    maxRunsPerDay: numOrNull(b.maxRunsPerDay),
    timeoutMinutes: numOrNull(b.timeoutMinutes),
    notify,
    keepRuns: num(b.keepRuns),
    check: checkGiven(b.check),
    until: endGiven(b.until),
    maxRuns: endGiven(b.maxRuns),
    long: typeof b.long === 'boolean' ? b.long : undefined,
  };
}

/**
 * POST /api/routines/read-when { text, tz }: words the form's reader refused, read by the small
 * model (routine-when.ts). The owner's only; text of 1 to 200 characters; the zone Intl knows, the
 * server's when absent. No reader (tests that leave it out): unavailable.
 */
export function whenReadRoute(app: Hono, reader: WhenReader | null): void {
  app.post(`${ROUTINES_PREFIX}/read-when`, async (c) => {
    if (!fromPage(c)) return c.json({ error: OWNER_ONLY }, 403);
    const b = await body(c);
    const text = str(b?.text)?.trim() ?? '';
    if (!text || text.length > WHEN_TEXT_MAX)
      return c.json(
        { error: `expected { text, tz }: text of 1 to ${WHEN_TEXT_MAX} characters` },
        400,
      );
    const tz = str(b?.tz) || Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!zoneKnown(tz)) return c.json({ error: `not a time zone: ${tz.slice(0, 60)}` }, 400);
    const read: RoutineWhenRead = reader ? await reader.read(text, tz) : { unavailable: true };
    return c.json(read);
  });
}

export function routineRoutes(
  app: Hono,
  db: Db,
  scheduler: Scheduler,
  notify: () => void,
  now: () => number,
  reader: WhenReader | null = null,
): void {
  whenReadRoute(app, reader);
  const prefs = () => timePrefs(getSettings(db));
  const viewOf = (r: RoutineRow, at: number) =>
    routineView(db, r, getSettings(db), at, prefs(), scheduler.routines.heldNow(at));
  const view = (id: string) => {
    const r = getRoutine(db, id);
    return r ? viewOf(r, now()) : null;
  };
  const answer = (c: Context, result: RoutineResult, status: 200 | 201 = 200) => {
    if ('error' in result) return c.json({ error: result.error }, result.status);
    notify();
    const v = view(result.routine.id);
    return v
      ? c.json({ routine: v } satisfies RoutineSaved, status)
      : c.json({ error: 'No such routine.' }, 404);
  };

  app.get(ROUTINES_PREFIX, (c) => {
    const settings = getSettings(db);
    const at = now();
    const limits = routineLimits(settings);
    return c.json({
      routines: listRoutines(db).map((r) => viewOf(r, at)),
      today: {
        runs: runsStartedSince(db, dayStart(at)).length,
        runsMax: limits.runsPerDay,
        spendUsd: Math.round(scheduler.scheduledSpentToday(at) * 100) / 100,
        spendMaxUsd: limits.daySpendUsd,
        on: limits.on,
      },
    } satisfies RoutinesResponse);
  });

  app.get(`${ROUTINES_PREFIX}/calendar`, (c) => {
    const from = Number(c.req.query('from'));
    const to = Number(c.req.query('to'));
    if (
      !Number.isFinite(from) ||
      !Number.isFinite(to) ||
      to <= from ||
      to - from > 100 * 86_400_000
    )
      return c.json({ error: 'expected from and to, epoch ms, at most 100 days apart' }, 400);
    return c.json({
      items: routineCalendar(db, from, to, now()),
    } satisfies RoutineCalendarResponse);
  });

  app.get(`${ROUTINES_PREFIX}/:id`, (c) => {
    const r = getRoutine(db, c.req.param('id'));
    if (!r || r.state === 'deleted') return c.json({ error: 'No such routine.' }, 404);
    const runs = runsOf(db, r.id);
    const archived = archivedAmong(db, runs);
    return c.json({
      routine: {
        ...viewOf(r, now()),
        nextTimes: nextTimes(db, r, now()),
      },
      runs: runs.map((run) => runView(run, scheduler.routines.spendNow(run), archived)),
    } satisfies RoutineResponse);
  });

  app.post(ROUTINES_PREFIX, async (c) => {
    if (!fromPage(c)) return c.json({ error: OWNER_ONLY }, 403);
    const b = await body(c);
    if (!b) return c.json({ error: 'expected a JSON object' }, 400);
    const f = fieldsOf(b);
    if (!f.when) return c.json({ error: 'Say when it runs: on demand, once, or a repeat.' }, 400);
    const at = now();
    const cwd = f.cwd ?? '';
    const input: NewRoutine = {
      name: f.name ?? '',
      action: f.action ?? 'start',
      prompt: f.prompt,
      command: f.command,
      cwd,
      projectId: cwd ? (projectHolding(db, cwd, at)?.id ?? null) : null,
      model: f.model,
      permissionMode: f.permissionMode,
      effort: f.effort,
      sessionMode: f.sessionMode,
      when: f.when,
      missed: f.missed,
      maxWorkMinutes: f.maxWorkMinutes,
      maxSpendUsd: f.maxSpendUsd,
      maxRunsPerDay: f.maxRunsPerDay,
      timeoutMinutes: f.timeoutMinutes,
      notify: f.notify,
      keepRuns: f.keepRuns,
      check: f.check,
      until: f.until,
      maxRuns: f.maxRuns,
      long: f.long,
      createdBy: 'owner',
      createdVia: 'page',
    };
    const problem = routineProblem(input, at, getSettings(db).autoAcceptNever);
    if (problem) return c.json({ error: problem }, 400);
    return answer(c, { routine: createRoutine(db, input, at) }, 201);
  });

  // The form's Try it now: the check alone, with nothing kept and nothing started. It runs a command
  // line as it was typed, so it is the owner's as making a routine that runs one is.
  app.post(TRY_CHECK_PATH, async (c) => {
    if (!fromPage(c)) return c.json({ error: OWNER_ONLY }, 403);
    const b = await body(c);
    const check = checkGiven(b?.check);
    if (!b || !check) return c.json({ error: 'expected { check: { command }, cwd }' }, 400);
    const cwd = str(b.cwd)?.trim() ?? '';
    const never = getSettings(db).autoAcceptNever;
    const problem = checkProblem(check, cwd || null, never) ?? folderProblem(cwd);
    if (problem) return c.json({ error: problem }, 400);
    const tried = await scheduler.routines.tryCheck(
      { ...check, seconds: check.seconds ?? CHECK_SECONDS },
      cwd,
      c.req.raw.signal,
    );
    return tried
      ? c.json(tried satisfies RoutineCheckTried)
      : c.json({ error: 'A check is being tried already: wait for it to end.' }, 409);
  });

  app.patch(`${ROUTINES_PREFIX}/:id`, async (c) => {
    if (!fromPage(c)) return c.json({ error: OWNER_ONLY }, 403);
    const b = await body(c);
    if (!b) return c.json({ error: 'expected a JSON object' }, 400);
    const { when, ...rest } = fieldsOf(b);
    if (b.when !== undefined && !when)
      return c.json({ error: 'Say when it runs: on demand, once, or a repeat.' }, 400);
    const patch: Parameters<typeof editRoutine>[2] = { ...rest, ...(when ? { when } : {}) };
    if (patch.cwd) patch.projectId = projectHolding(db, patch.cwd, now())?.id ?? null;
    return answer(c, editRoutine(db, c.req.param('id'), patch, now()));
  });

  app.post(`${ROUTINES_PREFIX}/:id/run`, async (c) => {
    const started = await scheduler.routines.runNow(c.req.param('id'));
    if ('refused' in started) return c.json({ error: started.refused }, started.status);
    notify();
    return c.json({ run: runView(started.run) } satisfies RoutineRunStarted, 201);
  });

  app.post(`${ROUTINES_PREFIX}/:id/pause`, (c) =>
    answer(c, pauseRoutine(db, c.req.param('id'), 'owner', now())),
  );

  app.post(`${ROUTINES_PREFIX}/:id/resume`, (c) =>
    fromPage(c)
      ? answer(c, resumeRoutine(db, c.req.param('id'), now()))
      : c.json({ error: OWNER_ONLY }, 403),
  );

  app.post(`${ROUTINES_PREFIX}/:id/skip-next`, (c) =>
    fromPage(c)
      ? answer(c, skipNext(db, c.req.param('id'), now()))
      : c.json({ error: OWNER_ONLY }, 403),
  );

  app.post(`${ROUTINES_PREFIX}/:id/unskip`, async (c) => {
    if (!fromPage(c)) return c.json({ error: OWNER_ONLY }, 403);
    const dueAt = num((await body(c))?.dueAt);
    if (dueAt === undefined) return c.json({ error: 'expected { dueAt }, epoch ms' }, 400);
    return answer(c, unskip(db, c.req.param('id'), dueAt, now()));
  });

  app.post(`${ROUTINES_PREFIX}/:id/accept`, async (c) => {
    if (!fromPage(c)) return c.json({ error: OWNER_ONLY }, 403);
    const read = str((await body(c))?.check) ?? null;
    return answer(c, acceptProposal(db, c.req.param('id'), now(), read));
  });

  app.post(`${ROUTINES_PREFIX}/:id/dismiss`, (c) =>
    answer(c, dismissProposal(db, c.req.param('id'), now())),
  );

  app.post(`${ROUTINES_PREFIX}/:id/restore`, (c) =>
    fromPage(c)
      ? answer(c, restoreRoutine(db, c.req.param('id'), now()))
      : c.json({ error: OWNER_ONLY }, 403),
  );

  app.delete(`${ROUTINES_PREFIX}/:id`, (c) => {
    const result = deleteRoutine(db, c.req.param('id'), now());
    if ('error' in result) return c.json({ error: result.error }, result.status);
    notify();
    return c.json({ ok: true });
  });
}
