// The owner's saved actions (docs/desktop.md, "Saved actions"; src/core/saved-actions.ts), for their
// pages at this computer alone: no session (src/server/owner-table.ts), no paired device and no
// linked computer (src/server/mac-only.ts). They list, write, try and run them; the desktop app does
// the running (desktop-routes.ts), and the pages wait for what came of it. What a session may ask
// for goes another way (system-routes.ts).
import type { Context, Hono } from 'hono';
import type { Db } from '../core/db.ts';
import type { MachineReader } from '../core/machine-reads.ts';
import {
  addSaved,
  changeSaved,
  checkDraft,
  kindsOn,
  listSaved,
  NAME_TAKEN,
  readValues,
  removeSaved,
  savedById,
  testWork,
  workFor,
} from '../core/saved-actions.ts';
import { APP_CLOSED } from '../core/system-requests.ts';
import { SAVED_KINDS } from '../shared/saved-actions.ts';
import type {
  SavedActionResponse,
  SavedActionsResponse,
  SavedRunResponse,
  SavedWork,
} from '../shared/types.ts';
import { callerOf } from './gate.ts';
import type { SavedRuns } from './saved-runs.ts';
import { presenceNow } from './system-routes.ts';

export const SERVER_RUNS_NONE =
  'This computer is a server: saved actions run in the desktop app, on a computer with a screen.';
export const NO_APP_RUNS_NONE =
  'The Vitrine desktop app is not installed on this computer, and saved actions run in it.';
const GONE = 'That saved action is gone.';
const MANY = 'A few wait for the desktop app already: try again when they are done.';

/** The longest a page is kept waiting for a run's end. */
const HOLD_S = 8;
const LOOK_MS = 200;

export interface SavedRouteOptions {
  machine: MachineReader;
  app: { open(): boolean; installed(): boolean };
  runs: SavedRuns;
  notify?: (sessions?: readonly string[]) => void;
  platform?: NodeJS.Platform;
}

export function savedRoutes(
  app: Hono,
  db: Db,
  { machine, app: desktop, runs, notify, platform = process.platform }: SavedRouteOptions,
): void {
  // The tables say so too, and this holds without them.
  for (const path of ['/api/system/actions', '/api/system/actions/*', '/api/system/runs/*']) {
    app.use(path, async (c, next) => {
      if (callerOf(c).kind !== 'local') {
        return c.json({ error: 'Only at this computer: it runs something on it.' }, 403);
      }
      await next();
    });
  }

  /** Why nothing can be run now, in a sentence. */
  const cannot = async (): Promise<string | null> => {
    if ((await presenceNow(db, machine)) === 'nobody') return SERVER_RUNS_NONE;
    if (desktop.open()) return null;
    return desktop.installed() ? APP_CLOSED : NO_APP_RUNS_NONE;
  };

  app.get('/api/system/actions', async (c) =>
    c.json({
      actions: listSaved(db),
      kinds: kindsOn(platform),
      note: await cannot(),
    } satisfies SavedActionsResponse),
  );

  app.post('/api/system/actions', async (c) => {
    const draft = checkDraft(await c.req.json().catch(() => null));
    if (typeof draft === 'string') return c.json({ error: draft }, 400);
    const action = addSaved(db, draft);
    if (typeof action === 'string') {
      return c.json({ error: action }, action === NAME_TAKEN ? 409 : 400);
    }
    notify?.();
    return c.json({ action } satisfies SavedActionResponse, 201);
  });

  app.put('/api/system/actions/:id', async (c) => {
    const draft = checkDraft(await c.req.json().catch(() => null));
    if (typeof draft === 'string') return c.json({ error: draft }, 400);
    const action = changeSaved(db, c.req.param('id'), draft);
    if (action === null) return c.json({ error: GONE }, 404);
    if (typeof action === 'string') return c.json({ error: action }, 409);
    notify?.();
    return c.json({ action } satisfies SavedActionResponse);
  });

  app.delete('/api/system/actions/:id', (c) => {
    if (!removeSaved(db, c.req.param('id'))) return c.json({ error: GONE }, 404);
    notify?.();
    return c.body(null, 204);
  });

  /** Puts it up for the app, or says why it cannot be run here now. */
  const start = async (c: Context, work: SavedWork, actionId: string | null) => {
    if (!kindsOn(platform).includes(work.kind)) {
      const { name, on } = SAVED_KINDS[work.kind];
      return c.json(
        { error: `${name} runs on ${on.includes('mac') ? 'a Mac' : 'Linux'} only.` },
        409,
      );
    }
    const why = await cannot();
    if (why) return c.json({ error: why }, 409);
    const run = runs.start(work, actionId);
    return run ? c.json({ run } satisfies SavedRunResponse, 202) : c.json({ error: MANY }, 429);
  };

  // Before /:id/run, whose id could be this word.
  app.post('/api/system/actions/test', async (c) => {
    const work = testWork(await c.req.json().catch(() => null));
    if (typeof work === 'string') return c.json({ error: work }, 400);
    return start(c, work, null);
  });

  app.post('/api/system/actions/:id/run', async (c) => {
    const action = savedById(db, c.req.param('id'));
    if (!action) return c.json({ error: GONE }, 404);
    const said: { values?: unknown } | null = await c.req.json().catch(() => null);
    const values = readValues(action, said?.values);
    if (typeof values === 'string') return c.json({ error: values }, 400);
    return start(c, workFor(action, values, false), action.id);
  });

  // `?wait=<seconds>` keeps the answer until it is over, a few seconds at most.
  app.get('/api/system/runs/:id', async (c) => {
    const id = c.req.param('id');
    const until = Date.now() + Math.min(Number(c.req.query('wait')) || 0, HOLD_S) * 1000;
    let run = runs.get(id);
    while (run && !run.outcome && Date.now() < until && !c.req.raw.signal.aborted) {
      await Bun.sleep(LOOK_MS);
      run = runs.get(id);
    }
    if (!run) return c.json({ error: 'That run is no longer known here.' }, 404);
    return c.json({ run } satisfies SavedRunResponse);
  });
}
