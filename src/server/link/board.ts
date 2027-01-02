// GET /api/link/board: this computer's sessions as a linked computer shows them beside its own
// (docs/computers.md, "What crosses the link"): a name, a place, a state and what waits, from the
// same rows the pages here are drawn from (GET /api/hosted-sessions, and the board's cards). No
// conversation, the first prompt that names a session here until it has a title included; no path, no
// file. Every session Vitrine runs that is not archived; of the others
// those that run, need the person, or did something in the last RECENT_DAYS; the latest first, at
// most ROWS_MAX. Held by KeptAnswer: while nothing here changed, a look costs a 304.
import type { Context } from 'hono';
import { type Db, storeVersion } from '../../core/db.ts';
import { listHosted, toHosted } from '../../core/hosted.ts';
import { boardFactsFiles, withBoardFacts } from '../../core/hosted-rows.ts';
import { allProjectRefs } from '../../core/refs.ts';
import { liveSignature } from '../../core/sessions.ts';
import * as store from '../../core/store.ts';
import { inParts, part } from '../../core/timed.ts';
import { whereVersion } from '../../core/where-running.ts';
import { withLifecycle } from '../../daemon/archive.ts';
import { call, DaemonUnavailable } from '../../daemon/client.ts';
import { asksInShell, asksTrust } from '../../shared/needs-you.ts';
import { folderOf, sessionTitle, titleGiven } from '../../shared/session-title.ts';
import type {
  HostedSession,
  LinkBoard as LinkBoardAnswer,
  LinkedSession,
  ProjectRef,
  SessionCard,
} from '../../shared/types.ts';
import { KeptAnswer } from '../kept-answer.ts';
import type { Self } from './self.ts';

export const RECENT_DAYS = 14;
export const ROWS_MAX = 500;
const DAY = 86_400_000;
/** The most of a name that is sent; the reader clips what it shows by itself. */
const TITLE_MAX = 200;

const remoteOf = (p: ProjectRef | null | undefined): string | null =>
  p?.forgeHost && p.repoPath ? `${p.forgeHost}/${p.repoPath}` : null;

/** Whether something of a session waits for the person, as the rule of "Needs you" has it. */
const cardNeeds = (card: SessionCard | undefined): boolean =>
  card !== undefined &&
  !card.archived &&
  (card.status === 'waiting' ||
    (card.openQuestions ?? 0) + (card.openActions ?? 0) > 0 ||
    card.checks?.waiting === true);

/** The rows, from what the pages of this computer are answered. */
export function linkedSessions(
  hosted: readonly HostedSession[],
  cards: readonly SessionCard[],
  projects: readonly ProjectRef[],
  now = Date.now(),
): LinkedSession[] {
  const cardOf = new Map(cards.map((card) => [card.id, card]));
  const projectOf = new Map(projects.map((p) => [p.id, p]));
  const run = hosted.filter((s) => s.archivedAt == null);
  const shown = new Set(hosted.map((s) => s.claudeSessionId).filter((id) => id !== null));
  const rows = run.map((s): LinkedSession => {
    const card = s.claudeSessionId === null ? undefined : cardOf.get(s.claudeSessionId);
    const elsewhere = s.state !== 'running' && s.liveElsewhere === true;
    const status = s.status ?? (elsewhere ? (card?.status ?? null) : null);
    const given = titleGiven(s, s.boardTitle, s.claudeTitle);
    const title = given ?? s.claudeTitle ?? (folderOf(s.cwd) || s.id.slice(0, 8));
    return {
      key: `h:${s.id}`,
      hostedId: s.id,
      sessionId: s.claudeSessionId,
      title: title.slice(0, TITLE_MAX),
      project: s.project?.name ?? null,
      remote: remoteOf(s.project),
      branch: card?.branch ?? null,
      ticket: s.tickets?.[0] ?? card?.ticket ?? null,
      state: elsewhere ? 'elsewhere' : s.state,
      status,
      waitingFor: s.waitingFor ?? (elsewhere ? (card?.waitingFor ?? null) : null),
      needsYou:
        !!s.blocker || status === 'waiting' || asksTrust(s) || asksInShell(s) || cardNeeds(card),
      statusAt: s.statusAt ?? card?.statusAt ?? null,
      updatedAt: s.activeAt ?? s.updatedAt,
      cacheUntil: s.cache?.expiresAt ?? null,
      ...(s.long ? { long: true as const } : {}),
      path: `/sessions/${s.id}`,
    };
  });
  for (const card of cards) {
    if (card.archived || shown.has(card.id)) continue;
    const needsYou = cardNeeds(card);
    const updatedAt = card.updatedAt ?? card.startedAt ?? 0;
    if (card.status === 'ended' && !needsYou && updatedAt < now - RECENT_DAYS * DAY) continue;
    const project = card.projectId ? projectOf.get(card.projectId) : undefined;
    rows.push({
      key: `s:${card.id}`,
      hostedId: null,
      sessionId: card.id,
      title: sessionTitle(card).slice(0, TITLE_MAX),
      project: project?.name ?? card.project,
      remote: remoteOf(project),
      branch: card.branch,
      ticket: card.ticket,
      state: card.status === 'ended' ? 'ended' : 'elsewhere',
      status: card.status,
      waitingFor: card.waitingFor,
      needsYou,
      statusAt: card.statusAt ?? null,
      updatedAt,
      cacheUntil: card.cache?.expiresAt ?? null,
      ...(card.long ? { long: true as const } : {}),
      path: `/s/${card.id}`,
    });
  }
  // What needs the person is never what the limit leaves out.
  return rows
    .sort((a, b) => Number(b.needsYou) - Number(a.needsYou) || b.updatedAt - a.updatedAt)
    .slice(0, ROWS_MAX)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export interface LinkBoardOptions {
  db: Db;
  self: Self;
  /** The session daemon's list; tests hand their own. Null: it is not running. */
  list?: () => Promise<HostedSession[] | null>;
}

export const daemonList = async (): Promise<HostedSession[] | null> => {
  try {
    return await call('list', {}, { timeoutMs: 5000 });
  } catch (error) {
    if (error instanceof DaemonUnavailable) return null;
    throw error;
  }
};

export class LinkBoard {
  readonly #options: LinkBoardOptions;
  readonly #kept = new KeptAnswer();

  constructor(options: LinkBoardOptions) {
    this.#options = options;
  }

  async respond(c: Context): Promise<Response> {
    const { db, self, list = daemonList } = this.#options;
    const [computer, given] = await Promise.all([self.computer(), list()]);
    const hosted = () =>
      given ? withLifecycle(db, given) : listHosted(db).map((row) => toHosted(row));
    return inParts('link board', () =>
      this.#kept.respond(c, {
        // What both lists' own answers are kept by (terminals.ts, app.ts), and who this is.
        key: [
          storeVersion(db),
          whereVersion(),
          part('live files looked at', liveSignature),
          given ? JSON.stringify(given) : 'no daemon',
          JSON.stringify(computer),
        ].join('\n'),
        files: () => [...store.listSessionsFiles(db), ...boardFactsFiles(db, hosted())],
        clock: true,
        build: () => ({
          answer: {
            computer,
            daemon: given !== null,
            sessions: linkedSessions(
              part('rows', () => withBoardFacts(db, hosted())),
              store.listSessions(db),
              part('projects', () => allProjectRefs(db)),
            ),
          } satisfies Omit<LinkBoardAnswer, 'now'>,
        }),
      }),
    );
  }

  /** For a computer whose key is only being tried: who this is, and no session. */
  async empty(c: Context): Promise<Response> {
    const answer: LinkBoardAnswer = {
      computer: await this.#options.self.computer(),
      now: Date.now(),
      daemon: false,
      sessions: [],
    };
    return c.json(answer);
  }
}
