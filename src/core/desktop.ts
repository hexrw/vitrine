// What the desktop app's menu bar item shows (GET /api/desktop/status): how much waits on the
// owner, which sessions ask now and what, and which are at work; and the shortcut the owner chose for
// the needs-you panel. The count is the pages' own
// (src/shared/needs-you.ts). Asked every few seconds all day, so it reads what the rule needs and
// builds no board card.
import { asc, inArray } from 'drizzle-orm';
import { askingCards, asksInShell, asksOnScreen, needsYou } from '../shared/needs-you.ts';
import { sessionTitle, titleGiven } from '../shared/session-title.ts';
import type {
  DesktopAsking,
  DesktopSession,
  DesktopStatusResponse,
  HostedSession,
} from '../shared/types.ts';
import { checkBriefs } from './checks.ts';
import type { Db } from './db.ts';
import { needsBriefs } from './decisions.ts';
import { givenTitles } from './given-titles.ts';
import { withBoardFacts } from './hosted-rows.ts';
import { openCounts, openQuestionCounts } from './records.ts';
import { clip } from './redact.ts';
import * as t from './schema.ts';
import { getSettings } from './settings.ts';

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

/** `hosted`: the sessions Vitrine runs, as the daemon lists them. */
export function desktopNow(
  db: Db,
  hosted: readonly HostedSession[],
): Required<Pick<DesktopStatusResponse, 'count' | 'asking' | 'working' | 'panelShortcut'>> {
  const rows: Row[] = db
    .select({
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
    })
    .from(t.sessions)
    .all();
  const questions = openQuestionCounts(db);
  const actions = openCounts(db, 'action');
  const checks = checkBriefs(db, null);
  // Each row with what the rule reads of a card.
  const cards = rows.map((row) => ({
    row,
    id: row.id,
    status: row.status === 'waiting' ? ('waiting' as const) : ('idle' as const),
    archived: row.archived !== 0,
    openQuestions: questions.get(row.id) ?? 0,
    openActions: actions.get(row.id) ?? 0,
    checks: checks.get(row.id) ?? null,
  }));
  const waiting = askingCards(cards).map((card) => card.row);
  const screens = asksOnScreen(hosted, new Set(waiting.map((r) => r.id)));
  const working = rows
    .filter((r) => r.status === 'busy' && r.archived === 0)
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  const named = working.slice(0, WORKING);
  const nameOf = namesOf(db, [...waiting, ...named]);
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
    // As the pages count it: they do not hand over the board's `todo` yet, and once they do, this
    // takes `todoCounts` (todo.ts) as well.
    count: needsYou(cards, hosted).count,
    asking: [
      ...waiting
        .map((row): DesktopAsking => {
          const asks = needs.get(row.id);
          return {
            ...nameOf(row),
            kind: asks?.kind ?? 'input',
            text: line(asks?.text ?? row.waitingFor ?? 'Waiting for your input'),
            since: asks?.since ?? row.statusAt,
          };
        })
        .sort((a, b) => (b.since ?? 0) - (a.since ?? 0)),
      // With their project and Claude's title, which the daemon does not know.
      ...(screens.length > 0 ? withBoardFacts(db, screens) : []).map(onScreen),
    ],
    working: { total: working.length, sessions: named.map(nameOf) },
    panelShortcut: getSettings(db).panelShortcut || null,
  };
}
