// What a session asks the desktop app to do on this computer (docs/desktop.md, "What a session may
// ask for"; src/core/system-requests.ts). Two sides that never meet:
//
//   /api/system/agent/*   `vitrine system`, a command on this machine. The server finds the session
//                         by the process that asks; no id it sends is believed, and a caller that is
//                         no session is told so. It asks, reads its own requests and takes one back;
//                         of the owner's saved actions it hears the names of those marked for it.
//   /api/system/*         the owner's pages: what waits, their answer, the allow list. No session
//                         (src/server/owner-table.ts), and a paired device only reads what waits
//                         (src/server/mac-only.ts): it is not at this computer.
//
// What is allowed is then the desktop app's to take and do (desktop-routes.ts). Nothing here, in the
// server or in the daemon, opens anything.
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { eq, inArray } from 'drizzle-orm';
import type { Context, Hono } from 'hono';
import type { Db } from '../core/db.ts';
import { sessionNames } from '../core/desktop.ts';
import { allowedNames, LOOPBACK_NAMES, serverNames } from '../core/host-names.ts';
import { computerChoice, machineState } from '../core/machine.ts';
import { MachineReader } from '../core/machine-reads.ts';
import { listenPort } from '../core/paths.ts';
import { offeredActions, offeredAs } from '../core/saved-actions.ts';
import * as t from '../core/schema.ts';
import { startOf } from '../core/session-starts.ts';
import { getSettings } from '../core/settings.ts';
import {
  ACTIONS,
  APP_CLOSED,
  answerRequest,
  askSystem,
  cancelRequest,
  latestRequests,
  listRules,
  type OwnAddress,
  requestById,
  revokeRule,
  settle,
  TOO_MANY,
  waitingRequests,
} from '../core/system-requests.ts';
import { type FindSession, sessionByProcess } from '../core/vault/caller.ts';
import { runsShell } from '../shared/saved-actions.ts';
import { askedProposal } from '../shared/system-words.ts';
import type {
  PresenceWord,
  SystemAgentListResponse,
  SystemAgentResponse,
  SystemAnswerResponse,
  SystemAsk,
  SystemReach,
  SystemRequest,
  SystemRequestsResponse,
  SystemRulesResponse,
} from '../shared/types.ts';
import { callerOf, peerAddressOf } from './gate.ts';
import { CALLER_GONE, CALLER_GONE_STATUS, NOT_TOLD, NOT_TOLD_STATUS } from './peers.ts';
import type { SavedRuns } from './saved-runs.ts';
import { fromCommand } from './vault-agent-routes.ts';

export const COMMAND_ONLY = 'These routes answer vitrine system on this computer only.';
export const NO_SESSION_HERE =
  'No Claude Code session asked for this. vitrine system is how a session asks; you open things yourself with Open elsewhere in a session’s menu, in the desktop app.';
const UNKNOWN = 'Vitrine does not know this session yet: try again in a moment.';
const NOT_WAITING = 'It no longer waits: it was decided, taken back or lapsed.';
const NOT_KEPT = 'There are as many saved actions as Vitrine keeps: remove one in Settings first.';
const NO_PROJECT = 'The session has no project: allow it once, or in this session.';

const RECORD = 100;
const OWN = 20;
/** The longest a command is kept waiting for news; the server lets a silent connection go after 10 s. */
const HOLD_S = 8;
const LOOK_MS = 400;

/** Whether the desktop app was installed here: its settings, as desktop/build writes them. */
export function appInstalled(home = homedir()): boolean {
  const config = process.env.XDG_CONFIG_HOME;
  const settings =
    process.platform === 'darwin'
      ? join(home, 'Library/Application Support')
      : config?.startsWith('/')
        ? config
        : join(home, '.config');
  return existsSync(join(settings, 'app.vitrine.desktop/install.json'));
}

/** The names this Vitrine was given beside the computer's own: behind a proxy they are it too. */
export function ownNames(): string[] {
  const { url, extra = [] } = serverNames();
  const names = [...allowedNames({ listen: '127.0.0.1', url, extra })];
  return names.filter((name) => !LOOPBACK_NAMES.has(name));
}

/** Whether the owner is at this computer, as the server reads it itself. */
export async function presenceNow(db: Db, machine: MachineReader): Promise<PresenceWord> {
  const { at, reads } = await machine.read();
  return machineState(computerChoice(getSettings(db)), reads, { keptAwake: null, at }).word;
}

export interface SystemRouteOptions {
  /** Finds the session behind a connection; tests hand their own. */
  findSession?: FindSession;
  machine?: MachineReader;
  /** Whether the desktop app runs now (desktop-lease.ts), and whether it is installed. */
  app: { open(): boolean; installed(): boolean };
  /** Where this Vitrine answers itself, which it opens for no session. */
  own?: () => OwnAddress;
  /** Tells open pages which sessions changed. */
  notify?: (sessions?: readonly string[]) => void;
  /** What a saved action answered, for the command that waits (saved-runs.ts). */
  runs?: SavedRuns;
}

export function systemRoutes(
  app: Hono,
  db: Db,
  {
    findSession = sessionByProcess,
    machine = new MachineReader(),
    app: desktop,
    own = () => ({ port: listenPort(), names: ownNames() }),
    notify,
    runs,
  }: SystemRouteOptions,
): void {
  // ------------------------------------------------------------ the session's side

  /** The session that asks, or the answer that ends the request. */
  const asker = async (c: Context) => {
    if (!fromCommand(c)) return c.json({ error: COMMAND_ONLY }, 403);
    const peer = peerAddressOf(c);
    let above: Awaited<ReturnType<FindSession>>;
    try {
      above = peer ? await findSession(peer) : 'gone';
    } catch {
      return c.json({ error: NOT_TOLD }, NOT_TOLD_STATUS);
    }
    if (above === 'gone') return c.json({ error: CALLER_GONE }, CALLER_GONE_STATUS);
    if (above === null) return c.json({ error: NO_SESSION_HERE, code: 'no-session' }, 403);
    const row = db
      .select({ id: t.sessions.id, cwd: t.sessions.cwd })
      .from(t.sessions)
      .where(eq(t.sessions.id, above.sessionId))
      .get();
    if (!row) return c.json({ error: UNKNOWN }, 409);
    return { id: row.id, cwd: above.cwd ?? row.cwd };
  };

  const noteOf = (request: SystemRequest): string | null =>
    !desktop.open() &&
    !request.outcome &&
    (request.state === 'waiting' || request.state === 'allowed')
      ? APP_CLOSED
      : null;
  const agentAnswer = (request: SystemRequest): SystemAgentResponse => ({
    request,
    note: noteOf(request),
    ...(request.outcome ? { output: runs?.outputOf(request.id) ?? null } : {}),
  });

  app.post('/api/system/agent/request', async (c) => {
    const from = await asker(c);
    if (from instanceof Response) return from;
    const said: Record<string, unknown> | null = await c.req.json().catch(() => null);
    const action = ACTIONS.find((one) => one === said?.action);
    if (!action) return c.json({ error: `A session may ask for: ${ACTIONS.join(', ')}.` }, 400);
    const word = await presenceNow(db, machine);
    settle(db);
    const { folder, root, projectId } = startOf(db, from.id, from.cwd);
    const request = askSystem(
      db,
      { sessionId: from.id, projectId, root },
      {
        action,
        place: said?.place,
        target: said?.target,
        values: said?.values,
        kind: said?.kind,
        text: said?.text,
        args: said?.args,
        why: said?.why,
      },
      {
        word,
        installed: desktop.open() || desktop.installed(),
        own: own(),
        folder,
      },
    );
    if (!request) return c.json({ error: TOO_MANY }, 429);
    notify?.([from.id]);
    return c.json(agentAnswer(request));
  });

  app.get('/api/system/agent/requests', async (c) => {
    const from = await asker(c);
    if (from instanceof Response) return from;
    return c.json({
      requests: latestRequests(db, { session: from.id, limit: OWN }),
      actions: offeredActions(db),
    } satisfies SystemAgentListResponse);
  });

  /** A session's own; another's is not there for it. */
  const its = (id: string, sessionId: string): SystemRequest | null => {
    const request = requestById(db, id);
    return request?.sessionId === sessionId ? request : null;
  };
  const isOver = (r: SystemRequest) =>
    r.outcome !== null || !(r.state === 'waiting' || r.state === 'allowed');

  // `?wait=<seconds>` keeps the answer until there is news, a few seconds at most.
  app.get('/api/system/agent/requests/:id', async (c) => {
    const from = await asker(c);
    if (from instanceof Response) return from;
    let request = its(c.req.param('id'), from.id);
    if (!request) return c.json({ error: 'No such request of this session.' }, 404);
    const seconds = Math.min(Number(c.req.query('wait')) || 0, HOLD_S);
    const until = Date.now() + seconds * 1000;
    const { state } = request;
    while (!isOver(request) && request.state === state && Date.now() < until) {
      if (c.req.raw.signal.aborted) break;
      await Bun.sleep(LOOK_MS);
      request = its(request.id, from.id) ?? request;
    }
    return c.json(agentAnswer(request));
  });

  app.post('/api/system/agent/requests/:id/cancel', async (c) => {
    const from = await asker(c);
    if (from instanceof Response) return from;
    const request = cancelRequest(db, c.req.param('id'), from.id);
    if (!request) return c.json({ error: NOT_WAITING }, 409);
    notify?.([from.id]);
    return c.json(agentAnswer(request));
  });

  // -------------------------------------------------------------- the owner's side

  /** These projects' names, by id. */
  const projectNames = (ids: readonly (string | null)[]) => {
    const names = new Map(
      db
        .select({ id: t.projects.id, name: t.projects.name })
        .from(t.projects)
        .where(
          inArray(
            t.projects.id,
            ids.filter((id) => id !== null),
          ),
        )
        .all()
        .map((p) => [p.id, p.name]),
    );
    return (id: string | null) => names.get(id ?? '') ?? null;
  };

  const named = (requests: readonly SystemRequest[]): SystemAsk[] => {
    const nameOf = sessionNames(
      db,
      requests.map((r) => r.sessionId),
    );
    // With the project a yes would reach, whatever name the session goes by now.
    const projectOf = projectNames(requests.map((r) => r.projectId));
    return requests.map((r) => ({
      ...r,
      session: { ...nameOf(r.sessionId), project: projectOf(r.projectId) },
    }));
  };

  app.get('/api/system/requests', (c) => {
    const session = c.req.query('session') || undefined;
    const waiting = waitingRequests(db).filter((r) => !session || r.sessionId === session);
    return c.json({
      waiting: named(waiting).map((ask) => ({
        ...ask,
        shell: runsShell(
          (ask.action === 'run'
            ? offeredAs(db, ask.fixed)?.text
            : ask.action === 'propose' && askedProposal(ask.target)?.text) || '',
        ),
      })),
      record: named(latestRequests(db, { session, over: true, limit: RECORD })),
      appOpen: desktop.open(),
    } satisfies SystemRequestsResponse);
  });

  /** The owner at this computer: the tables say so too, and this holds without them. */
  const here = (c: Context): boolean => callerOf(c).kind === 'local';
  const ELSEWHERE = { error: 'Only at this computer: it opens something on its screen.' };

  app.post('/api/system/requests/:id/answer', async (c) => {
    if (!here(c)) return c.json(ELSEWHERE, 403);
    const said: { allow?: unknown; remember?: unknown } | null = await c.req
      .json()
      .catch(() => null);
    const reaches: readonly SystemReach[] = ['once', 'session', 'project'];
    const remember = reaches.find((one) => one === (said?.remember ?? 'once'));
    if (typeof said?.allow !== 'boolean' || !remember) {
      return c.json({ error: 'expected { allow, remember: once, session or project }' }, 400);
    }
    const request = answerRequest(db, c.req.param('id'), { allow: said.allow, remember });
    if (request === 'gone') return c.json({ error: NOT_WAITING }, 409);
    if (request === 'no-project') return c.json({ error: NO_PROJECT }, 400);
    if (request === 'full') return c.json({ error: NOT_KEPT }, 409);
    notify?.([request.sessionId]);
    return c.json({ request } satisfies SystemAnswerResponse);
  });

  app.get('/api/system/rules', (c) => {
    if (!here(c)) return c.json(ELSEWHERE, 403);
    const rows = db
      .select({ session: t.systemRules.sessionId, project: t.systemRules.projectId })
      .from(t.systemRules)
      .all();
    const sessions = rows.flatMap((r) => r.session ?? []);
    const nameOf = sessionNames(db, sessions);
    const known = new Set(
      db
        .select({ id: t.sessions.id })
        .from(t.sessions)
        .where(inArray(t.sessions.id, sessions))
        .all()
        .map((s) => s.id),
    );
    const projectOf = projectNames(rows.map((r) => r.project));
    return c.json({
      rules: listRules(db, ({ sessionId, projectId }) =>
        sessionId ? (known.has(sessionId) ? nameOf(sessionId).title : null) : projectOf(projectId),
      ),
    } satisfies SystemRulesResponse);
  });

  app.delete('/api/system/rules/:id', (c) => {
    if (!here(c)) return c.json(ELSEWHERE, 403);
    if (!revokeRule(db, c.req.param('id'))) return c.json({ error: 'No such rule.' }, 404);
    notify?.();
    return c.body(null, 204);
  });
}
