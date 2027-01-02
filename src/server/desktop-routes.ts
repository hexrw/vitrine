// What the desktop app asks (docs/desktop.md): before it opens its window, whether a Vitrine is
// here, which one, and whether its session daemon answers; then every few seconds, for its menu bar
// item and its notifications, what waits on the owner and what is at work (src/core/desktop.ts). The
// app waits two seconds in all, so a daemon that does not answer in one counts as down. The four
// things it says: whether it sends the system notifications (desktop-lease.ts), the button pressed on
// one, that it takes a piece of work a session asked for (src/core/system-requests.ts), and what came
// of it. A fifth is the owner's click on a saved action in its menu (saved-actions.ts). And what it acts on, with a proof that this server said it (desktop-key.ts): a session's
// folder, to open it for the person, that work, and whether to start at login.
//
// Who may: any process of the owner's on this computer, a session's too, as the session list
// (`GET /api/sessions`) says the same of each session. What is asked, whole, and the request it is
// answered by are for the app alone, which proves itself. A paired device has no use for it
// (src/server/mac-only.ts). A caller from outside, another account of this computer among them,
// hears the version and the daemon only: part of the rest is the daemon's list, which such a caller
// does not get without the board access token either (src/server/terminals.ts). What the app says is
// the owner's at this computer alone: no session (src/server/owner-table.ts), no paired device, and
// from outside not with the board access token either; and it carries the app's proof, as a program
// below no session could say it too. So is what it acts on.
import { eq } from 'drizzle-orm';
import type { Hono } from 'hono';
import packageJson from '../../package.json' with { type: 'json' };
import type { Db } from '../core/db.ts';
import { desktopNow, requestOf, wholeOf, wholeOfSystem } from '../core/desktop.ts';
import { getHosted, listHosted, toHosted, withSdkStatus } from '../core/hosted.ts';
import { MachineReader } from '../core/machine-reads.ts';
import { menuActions, ranSaved, savedById, workFor } from '../core/saved-actions.ts';
import * as t from '../core/schema.ts';
import { noteWord } from '../core/sent-from.ts';
import { getSettings } from '../core/settings.ts';
import { answerRequest, claimWork, endWork, requestById, settle } from '../core/system-requests.ts';
import { withLifecycle } from '../daemon/archive.ts';
import { call } from '../daemon/client.ts';
import { FIRST_FOUND } from '../shared/desktop-programs.ts';
import type {
  ChatAnswerResponse,
  DesktopActionsResponse,
  DesktopFolderResponse,
  DesktopLoginResponse,
  DesktopStatusResponse,
  DesktopWorkResponse,
  HostedSession,
  SavedRunResponse,
  SystemOutcome,
} from '../shared/types.ts';
import { ChatAnswerError, type ChatLive } from './chat-live.ts';
import { byApp, desktopKey, proven } from './desktop-key.ts';
import type { DesktopLease } from './desktop-lease.ts';
import { callerOf } from './gate.ts';
import type { SystemNotices } from './notices.ts';
import { SavedRuns } from './saved-runs.ts';
import { presenceNow } from './system-routes.ts';

const DAEMON_MS = 1000;

/**
 * The sessions Vitrine runs, asked of the daemon: its answer is also how it is known to be up.
 * Without one, the records alone, on which nothing asks.
 */
async function askDaemon(
  db: Db,
  socket?: string,
): Promise<{ daemon: boolean; hosted: HostedSession[] }> {
  const list = await call('list', {}, { socket, timeoutMs: DAEMON_MS }).catch(() => null);
  return list
    ? { daemon: true, hosted: withLifecycle(db, list).map(withSdkStatus) }
    : { daemon: false, hosted: listHosted(db).map((row) => toHosted(row)) };
}

/** The folder of a session, by its id on the Sessions page or its Claude session's. */
const folderOf = (db: Db, id: string): string | null =>
  getHosted(db, id)?.cwd ??
  db.select({ cwd: t.sessions.cwd }).from(t.sessions).where(eq(t.sessions.id, id)).get()?.cwd ??
  null;

const OUTCOMES: readonly SystemOutcome[] = ['done', 'failed', 'not-here'];
const NOT_THE_APP = 'Only the desktop app says this, with its proof.';
const CHANGED = 'That is no longer what is asked: answer it on its page.';

export interface DesktopRouteOptions {
  /** The requests held for an answer (chat-live.ts), and the way an answer takes. */
  live: Pick<ChatLive, 'requests' | 'respond'>;
  lease: Pick<DesktopLease, 'take' | 'closed'>;
  /** Reads whether the owner is at this computer, as work is handed out. */
  machine?: MachineReader;
  /** The runs of saved actions the owner started (saved-runs.ts). */
  runs?: SavedRuns;
  /** The system notifications this server makes (notices.ts): what the app shows, and a press. */
  notices?: Pick<SystemNotices, 'forApp' | 'press'>;
  /** Tells open pages which sessions changed. */
  notify?: (sessions?: readonly string[]) => void;
  /** The session daemon's, this install's when not given. */
  socket?: string;
}

export function desktopRoutes(
  app: Hono,
  db: Db,
  {
    live,
    lease,
    machine = new MachineReader(),
    runs = new SavedRuns(),
    notices,
    notify,
    socket,
  }: DesktopRouteOptions,
): void {
  const FOLDER = '/api/desktop/sessions/:id/folder';
  const PRESS = '/api/desktop/notices/:id/press';
  const LOGIN = '/api/desktop/login';
  const OUTCOME = '/api/desktop/work/:id/outcome';
  const ACTIONS = '/api/desktop/actions';
  const RUN = '/api/desktop/actions/:id/run';
  for (const path of [
    '/api/desktop/lease',
    '/api/desktop/answer',
    PRESS,
    FOLDER,
    LOGIN,
    '/api/desktop/work/claim',
    OUTCOME,
    ACTIONS,
    RUN,
  ]) {
    app.use(path, async (c, next) => {
      if (callerOf(c).kind !== 'local') {
        return c.json({ error: 'Only the desktop app on this computer asks this.' }, 403);
      }
      if (c.req.method === 'POST' && !(await byApp(c))) {
        // Made now when there is none yet, for the app's next try.
        desktopKey();
        return c.json({ error: NOT_THE_APP }, 403);
      }
      await next();
    });
  }

  app.post('/api/desktop/lease', async (c) => {
    const said: { notifying?: unknown; notices?: unknown; closing?: unknown } | null = await c.req
      .json()
      .catch(() => null);
    if (typeof said?.notifying !== 'boolean') {
      return c.json({ error: 'expected { notifying: boolean }' }, 400);
    }
    // `notices`: it shows those this server makes. An older app makes its own.
    lease.take(said.notifying, said.notices === true);
    if (said.closing === true) lease.closed();
    return c.body(null, 204);
  });

  // The owner's answer, by the same path as one given on the card. What the notification showed has
  // to be what is asked now, whole, and still such that a notification may answer it.
  app.post('/api/desktop/answer', async (c) => {
    const said: { request?: unknown; answer?: unknown; whole?: unknown } | null = await c.req
      .json()
      .catch(() => null);
    const { request, answer, whole } = said ?? {};
    if (
      typeof request !== 'string' ||
      (answer !== 'allow' && answer !== 'deny') ||
      typeof whole !== 'string'
    ) {
      return c.json({ error: 'expected { request, answer: allow or deny, whole }' }, 400);
    }
    // What a session asks this app to do: once, never remembered from here.
    const system = requestById(db, request);
    if (system) {
      if (wholeOfSystem(system, getSettings(db)) !== whole) return c.json({ error: CHANGED }, 409);
      const done = answerRequest(db, request, { allow: answer === 'allow' });
      if (typeof done === 'string') return c.json({ error: CHANGED }, 409);
      notify?.([done.sessionId]);
      return c.json({ outcome: 'answered', ended: null } satisfies ChatAnswerResponse);
    }
    const asked = live.requests().find((r) => r.id === requestOf(request));
    if (!asked || wholeOf(asked, getSettings(db)) !== whole) return c.json({ error: CHANGED }, 409);
    try {
      const result = await live.respond(asked.id, { kind: answer });
      // Pressed on a notification of the app's, which proved that it asks.
      if (result.outcome === 'answered') noteWord(db, asked.sessionId, { kind: 'desktop' });
      if (result.outcome === 'gone') return c.json({ error: CHANGED }, 409);
      return c.json(result satisfies ChatAnswerResponse);
    } catch (error) {
      if (error instanceof ChatAnswerError) return c.json({ error: error.message }, error.status);
      throw error;
    }
  });

  // A button on a notification this server made. What may be answered, and with what, was decided as
  // it was made, and is looked at again now (SystemNotices.press).
  app.post(PRESS, async (c) => {
    const said: { action?: unknown; text?: unknown; shows?: unknown } | null = await c.req
      .json()
      .catch(() => null);
    if (typeof said?.action !== 'string') {
      const expected = 'expected { action, text: what was typed, if anything, shows: as it came }';
      return c.json({ error: expected }, 400);
    }
    const text = typeof said.text === 'string' ? said.text : null;
    // Left out by an app from before it said this; one that says it says it of every notification.
    const shows = typeof said.shows === 'string' ? said.shows : null;
    try {
      const done = await notices?.press(
        c.req.param('id'),
        said.action,
        text,
        'shows' in said ? shows : undefined,
      );
      return done === 'done' ? c.body(null, 204) : c.json({ error: CHANGED }, 409);
    } catch (error) {
      if (error instanceof ChatAnswerError) return c.json({ error: error.message }, error.status);
      throw error;
    }
  });

  // Asked at the person's press of Open in …, never by the page: the app takes a session from that,
  // and the folder and the programs from here.
  app.get(FOLDER, (c) => {
    const folder = folderOf(db, c.req.param('id'));
    if (!folder) return c.json({ error: 'No such session, or none with a folder.' }, 404);
    const { editorProgram, terminalProgram } = getSettings(db);
    return proven(c, {
      folder,
      editor: editorProgram ?? FIRST_FOUND,
      terminal: terminalProgram ?? FIRST_FOUND,
    } satisfies DesktopFolderResponse);
  });

  app.get(LOGIN, (c) =>
    proven(c, { open: getSettings(db).openAtLogin === true } satisfies DesktopLoginResponse),
  );

  // The owner's saved actions in the app's menu: their names alone, and only with a proof, as a click
  // on one runs it.
  app.get(ACTIONS, (c) => proven(c, { actions: menuActions(db) } satisfies DesktopActionsResponse));

  // That click. One with inputs is asked for them on a page (saved-routes.ts), so never from here.
  app.post(RUN, (c) => {
    const action = savedById(db, c.req.param('id'));
    if (!action) return c.json({ error: 'That saved action is gone.' }, 404);
    if (action.args.length > 0) return c.json({ error: 'It has inputs: run it on a page.' }, 409);
    const run = runs.start(workFor(action, [], false), action.id);
    return run
      ? c.json({ run } satisfies SavedRunResponse, 202)
      : c.json({ error: 'A few wait already.' }, 429);
  });

  // A saved action the owner just started, or an allowed request of a session, handed out once:
  // whether that may be done is decided here, as it is taken, and what it comes to is the app's to
  // say.
  app.post('/api/desktop/work/claim', async (c) => {
    const own = runs.claim();
    if (own) return proven(c, { work: own } satisfies DesktopWorkResponse);
    const word = await presenceNow(db, machine);
    // An app that waited no longer would not hear what it took.
    if (c.req.raw.signal.aborted) return c.json({ work: null } satisfies DesktopWorkResponse);
    settle(db);
    const { editorProgram, terminalProgram } = getSettings(db);
    const work = claimWork(db, word, {
      editor: editorProgram ?? FIRST_FOUND,
      terminal: terminalProgram ?? FIRST_FOUND,
    });
    notify?.();
    return proven(c, { work } satisfies DesktopWorkResponse);
  });

  app.post(OUTCOME, async (c) => {
    const said: { outcome?: unknown; say?: unknown; output?: unknown } | null = await c.req
      .json()
      .catch(() => null);
    const outcome = OUTCOMES.find((one) => one === said?.outcome);
    if (!outcome) return c.json({ error: `expected { outcome: ${OUTCOMES.join(', ')} }` }, 400);
    const say = typeof said?.say === 'string' ? said.say : null;
    const output = typeof said?.output === 'string' ? said.output : null;
    const id = c.req.param('id');
    const own = runs.end(id, { outcome, say, output });
    if (own) {
      if (own.actionId) ranSaved(db, own.actionId, { outcome, say });
    } else if (endWork(db, id, { outcome, say, output })) {
      runs.keep(id, output);
    } else {
      return c.json({ error: 'That is no work the app took, or it was said already.' }, 409);
    }
    notify?.();
    return c.body(null, 204);
  });

  app.get('/api/desktop/status', async (c) => {
    const { daemon, hosted } = await askDaemon(db, socket);
    const about = { version: packageJson.version, daemon };
    if (callerOf(c).kind !== 'local') return c.json(about satisfies DesktopStatusResponse);
    const app = await byApp(c);
    const now = desktopNow(db, hosted, live.requests(), { app });
    return c.json({
      ...about,
      ...now,
      // What they say is for the app alone, as what a session asks it is.
      ...(app && notices ? { notices: notices.forApp() } : {}),
      work: now.work + runs.waiting(),
    } satisfies DesktopStatusResponse);
  });
}
