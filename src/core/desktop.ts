// What the desktop app's menu bar item shows (GET /api/desktop/status): how much waits on the
// owner, which sessions ask now and what, and which are at work; the shortcut the owner chose for
// the needs-you panel; and what its notifications need (docs/desktop.md, "Notifications"): the
// request each session's prompt can be answered by, and who rests. The count is the pages' own
// (src/shared/needs-you.ts). Asked every few seconds all day, so it reads what the rule needs and
// builds no board card.
import { asc, inArray } from 'drizzle-orm';
import { askingCards, asksInShell, asksOnScreen, needsYou } from '../shared/needs-you.ts';
import { sessionTitle, titleGiven } from '../shared/session-title.ts';
import { CAPTURE_SHORTCUT } from '../shared/shortcut.ts';
import { systemAct, systemTarget } from '../shared/system-words.ts';
import type {
  AppSettings,
  ChatRequest,
  DesktopAsking,
  DesktopNotify,
  DesktopRequest,
  DesktopSession,
  DesktopStatusResponse,
  HostedSession,
  SystemRequest,
} from '../shared/types.ts';
import { neverOf } from './auto-accept.ts';
import { checkBriefs } from './checks.ts';
import type { Db } from './db.ts';
import { needsBriefs } from './decisions.ts';
import { givenTitles } from './given-titles.ts';
import { withBoardFacts } from './hosted-rows.ts';
import { notShown } from './moves.ts';
import { openCounts, openQuestionCounts } from './records.ts';
import { clip, isWhole, oneLine } from './redact.ts';
import { menuMark } from './saved-actions.ts';
import * as t from './schema.ts';
import { getSettings } from './settings.ts';
import { waitingRequests, workCount } from './system-requests.ts';
import { todoCounts } from './todo.ts';
import { tellings } from './unanswered.ts';

/** The longest line of what a session asks. */
const LINE = 80;
/** How many sessions at work are named. */
const WORKING = 10;

type Row = Pick<
  typeof t.sessions.$inferSelect,
  | 'id'
  | 'name'
  | 'cwd'
  | 'project'
  | 'projectId'
  | 'status'
  | 'waitingFor'
  | 'statusAt'
  | 'updatedAt'
  | 'archived'
>;

const ROW = {
  id: t.sessions.id,
  name: t.sessions.name,
  cwd: t.sessions.cwd,
  project: t.sessions.project,
  projectId: t.sessions.projectId,
  status: t.sessions.status,
  waitingFor: t.sessions.waitingFor,
  statusAt: t.sessions.statusAt,
  updatedAt: t.sessions.updatedAt,
  archived: t.sessions.archived,
};

/** One line, cut. */
const line = (text: string): string => clip(text.replace(/\s+/g, ' ').trim(), LINE);

/** The names of these sessions, as every page names them, and the hosted session that runs each. */
function namesOf(db: Db, rows: readonly Row[]): (row: Row) => DesktopSession {
  const ids = rows.map((r) => r.id);
  const projectIds = rows.flatMap((r) => (r.projectId ? [r.projectId] : []));
  const given = givenTitles(db, ids);
  const projects = new Map(
    (projectIds.length === 0
      ? []
      : db
          .select({ id: t.projects.id, name: t.projects.name })
          .from(t.projects)
          .where(inArray(t.projects.id, projectIds))
          .all()
    ).map((p) => [p.id, p.name]),
  );
  // The newest record of a Claude session wins.
  const hosted = new Map(
    (ids.length === 0
      ? []
      : db
          .select({ id: t.hostedSessions.id, claude: t.hostedSessions.claudeSessionId })
          .from(t.hostedSessions)
          .where(inArray(t.hostedSessions.claudeSessionId, ids))
          .orderBy(asc(t.hostedSessions.updatedAt))
          .all()
    ).map((h) => [h.claude, h.id]),
  );
  return (row) => ({
    id: row.id,
    hostedId: hosted.get(row.id) ?? null,
    project: (row.projectId && projects.get(row.projectId)) || row.project,
    title: sessionTitle({ ...row, givenTitle: given.get(row.id) ?? null }),
  });
}

/** How every page names these sessions, by id; one Vitrine does not have goes by its id alone. */
export function sessionNames(db: Db, ids: readonly string[]): (id: string) => DesktopSession {
  const rows: Row[] =
    ids.length === 0
      ? []
      : db
          .select(ROW)
          .from(t.sessions)
          .where(inArray(t.sessions.id, [...new Set(ids)]))
          .all();
  const nameOf = namesOf(db, rows);
  const named = new Map(rows.map((row) => [row.id, nameOf(row)]));
  return (id) => named.get(id) ?? { id, hostedId: null, project: null, title: id };
}

/**
 * A held request's name for the app. Told again (unanswered.ts), it has another: the app shows a
 * notification for a request it has not seen, and takes the older one back, whatever its build.
 */
const requestName = (id: string, told: number): string => (told > 1 ? `${id}~${told}` : id);
/** The request such a name stands for. */
export const requestOf = (name: string): string => name.replace(/~\d+$/, '');

/** What a session that asks on its own screen says, in the words the pages use for it. */
const onScreen = (s: HostedSession): DesktopAsking => ({
  id: s.claudeSessionId ?? s.id,
  hostedId: s.id,
  project: s.project?.name ?? null,
  title: sessionTitle({
    id: s.id,
    givenTitle: titleGiven(s, s.boardTitle, s.claudeTitle),
    name: s.claudeTitle ?? null,
    cwd: s.cwd,
  }),
  kind: 'dialog',
  text: asksInShell(s) ? 'Waiting in the shell before Claude starts' : 'Asks to trust this folder',
  since: s.startedAt,
});

/** The most of a command, an address or a file's path that a notification shows whole. */
const WHOLE = 120;
/**
 * What a request's target is, for the tools whose target is all there is to allow. None that edits
 * or writes a file, whose change the line would not show, and none not known here.
 */
const WHOLE_INPUT: Readonly<Record<string, string>> = {
  Bash: 'command',
  WebFetch: 'url',
  Read: 'file_path',
};
/** The owner's settings behind the app's notifications. */
const notifyOf = (s: AppSettings): DesktopNotify => ({
  on: s.systemNotifications !== false && s.desktopNotifications !== false,
  answers: s.notificationAnswers !== false,
  hide: s.notificationsHide === true,
});

/**
 * The command, address or file to read a permission asks for, when that is all there is to allow: it
 * is there in full on one line, with nothing unseen in it and no option beside it that changes what
 * allowing means. Else null: the request is read on its card.
 */
export function wholeTarget(request: ChatRequest): string | null {
  const { kind, tool, target, cut, shell, defaultToNo, blockedPath } = request;
  if (kind !== 'permission' || !WHOLE_INPUT[tool] || !target) return null;
  if (cut || shell?.unsandboxed || shell?.background || defaultToNo) return null;
  // Asked for a path the line does not name: the card says which.
  if (blockedPath && !target.includes(blockedPath)) return null;
  return isWhole(target, oneLine(target)) ? target : null;
}

/**
 * All that a request asks, when a notification may offer Allow and Deny for it, else null: one short
 * line that says everything (wholeTarget), for a command without any option of its own. Never what
 * the setting for accepting prompts keeps for a person, whether that setting is on or off: what
 * cannot be taken back is read on its card.
 */
export function wholeOf(request: ChatRequest, settings: AppSettings): string | null {
  const { on, answers, hide } = notifyOf(settings);
  if (!on || !answers || hide) return null;
  const { tool, shell, autoNever } = request;
  const target = wholeTarget(request);
  const input = WHOLE_INPUT[tool];
  if (!target || !input || target.length > WHOLE || shell || autoNever) return null;
  const call = { tool, input: { [input]: target }, cwd: null };
  return neverOf(call, settings.autoAcceptNever ?? []) === null ? target : null;
}

/**
 * The same for what a session asks this app to do: the whole address, folder or file. Allow on a
 * notification is for this once; what is remembered is chosen on a page.
 */
export function wholeOfSystem(request: SystemRequest, settings: AppSettings): string | null {
  const { on, answers, hide } = notifyOf(settings);
  // An action is read whole on a page before it is saved, never here.
  if (request.action === 'propose') return null;
  const target = systemTarget(request);
  if (!on || !answers || hide || request.state !== 'waiting') return null;
  return target && target.length <= WHOLE && isWhole(target, oneLine(target)) ? target : null;
}

/**
 * `hosted`: the sessions Vitrine runs, as the daemon lists them. `requests`: those held now for an
 * answer, the oldest first. `app`: the app itself asks; any other caller, every session among them,
 * hears that a session asks this app for something, and neither for what nor the request. `anew`:
 * what is told again goes by another name, for an app that works out its notifications by itself.
 */
export function desktopNow(
  db: Db,
  hosted: readonly HostedSession[],
  requests: readonly ChatRequest[] = [],
  { app = true, anew = true }: { app?: boolean; anew?: boolean } = {},
): Required<Omit<DesktopStatusResponse, 'version' | 'daemon' | 'notices'>> {
  const settings = getSettings(db);
  const held = new Map<string, DesktopRequest>();
  for (const request of requests) {
    if (held.has(request.sessionId)) continue;
    const { id, kind, tool } = request;
    held.set(request.sessionId, { id, kind, tool, whole: wholeOf(request, settings) });
  }
  // One that has moved to another computer waits there, as on the board (listSessions).
  const elsewhere = notShown(db);
  const rows: Row[] = db
    .select(ROW)
    .from(t.sessions)
    .all()
    .filter((row) => !elsewhere.has(row.id));
  const questions = openQuestionCounts(db);
  const actions = openCounts(db, 'action');
  const checks = checkBriefs(db, null);
  // What sessions ask this app to do; the oldest of each, as a session has one row and one notice.
  const system = waitingRequests(db);
  const wants = new Map(system.toReversed().map((r) => [r.sessionId, r]));
  // Each row with what the rule reads of a card.
  const cards = rows.map((row) => ({
    row,
    id: row.id,
    status: row.status === 'waiting' ? ('waiting' as const) : ('idle' as const),
    archived: row.archived !== 0,
    openQuestions: questions.get(row.id) ?? 0,
    openActions: actions.get(row.id) ?? 0,
    systemAsks: system.filter((r) => r.sessionId === row.id).length,
    checks: checks.get(row.id) ?? null,
  }));
  const waiting = askingCards(cards).map((card) => card.row);
  const screens = asksOnScreen(hosted, new Set(waiting.map((r) => r.id)));
  const dialogs = new Set([...waiting.map((r) => r.id), ...screens.map((s) => s.claudeSessionId)]);
  const askers = rows.filter((r) => wants.has(r.id) && !dialogs.has(r.id));
  const working = rows
    .filter((r) => r.status === 'busy' && r.archived === 0)
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  const named = working.slice(0, WORKING);
  const nameOf = namesOf(db, [...waiting, ...askers, ...named]);
  const again: ReadonlyMap<string, number> = anew ? tellings(db) : new Map();
  const needs = needsBriefs(
    db,
    waiting.map((r) => ({
      id: r.id,
      status: 'waiting',
      waitingFor: r.waitingFor,
      statusAt: r.statusAt,
    })),
  );
  return {
    count: needsYou(cards, hosted, todoCounts(db)).count,
    asking: [
      ...waiting
        .map((row): DesktopAsking => {
          const asks = needs.get(row.id);
          const request = held.get(row.id);
          const told = again.get(`d:${row.id}:${row.statusAt}`) ?? 1;
          const since = asks?.since ?? row.statusAt;
          return {
            ...nameOf(row),
            kind: asks?.kind ?? 'input',
            text: line(asks?.text ?? row.waitingFor ?? 'Waiting for your input'),
            // With no request to name anew, a millisecond per telling makes it a new one to the app.
            since: since === null ? null : since + told - 1,
            ...(request && app
              ? { request: { ...request, id: requestName(request.id, told) } }
              : {}),
          };
        })
        .sort((a, b) => (b.since ?? 0) - (a.since ?? 0)),
      ...askers
        .flatMap((row): DesktopAsking[] => {
          const wanted = wants.get(row.id);
          if (!wanted) return [];
          const act = systemAct(wanted);
          const whole = wholeOfSystem(wanted, settings);
          return [
            {
              ...nameOf(row),
              kind: 'permission',
              text: app ? line(`${act}: ${systemTarget(wanted)}`) : act,
              since: wanted.createdAt,
              ...(app ? { request: { id: wanted.id, kind: 'permission', tool: act, whole } } : {}),
            },
          ];
        })
        .sort((a, b) => (b.since ?? 0) - (a.since ?? 0)),
      // With their project and Claude's title, which the daemon does not know.
      ...(screens.length > 0 ? withBoardFacts(db, screens) : []).map(onScreen),
    ],
    working: {
      total: working.length,
      sessions: named.map((row) => ({ ...nameOf(row), since: row.statusAt })),
    },
    resting: hosted.flatMap((s) =>
      s.state === 'running' && s.status === 'idle' && s.claudeSessionId ? [s.claudeSessionId] : [],
    ),
    panelShortcut: settings.panelShortcut || null,
    captureShortcut: settings.captureShortcut || CAPTURE_SHORTCUT,
    openAtLogin: settings.openAtLogin === true,
    notify: notifyOf(settings),
    work: workCount(db),
    saved: menuMark(db),
  };
}
