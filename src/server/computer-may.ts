// What a linked computer may ask of this one (docs/computers.md, "What it may do"): two tables that
// refuse by default. The gate asks them for every request that carries a link's key
// (src/server/gate.ts, check `computer`), with the level this computer keeps for the one calling. A
// route no row names is refused at every level, so a new one is, too; tests/gate.test.ts asks for
// each route the server registers, at each level, and fails for one no row answers for by the path
// it is registered under (`relayAnswer`).
//
//   look   titles, states, what waits, and that something changed: the wire's own routes alone
//   work   conversations, cards, files and usage; answering, prompting, a terminal, stopping,
//          waking, archiving, To do, the Inbox, drafts. A prompt makes Claude run things, so this
//          is close to a shell here
//   host   a session started here, with this computer's start options or tighter, and routines
//   never  whatever the level: the vault, logins and tokens, the store and its backup, remote
//          access, linking and levels, hooks, skills and plugins, the accept switch, deleting for
//          good, the slot's configuration, the Mac-only list; nothing that goes on to a third
//          computer; and what nobody has decided to give
import { LEVELS } from '../core/computers.ts';
import type { ComputerLevel } from '../shared/types.ts';
import { AT_PREFIX, LINK_PREFIX, relayTarget } from './link/paths.ts';
import { covers, macOnlyRoute, matches, pathForms, type RouteRule } from './mac-only.ts';

export { LINK_PAIR, LINK_PREFIX } from './link/paths.ts';

/** The wire's own: from which level on, and a route by its method and the path it is registered under. */
export const COMPUTER_MAY: readonly (readonly [ComputerLevel, ...RouteRule])[] = [
  ['look', 'GET', `${LINK_PREFIX}/board`],
  ['look', 'GET', `${LINK_PREFIX}/events`],
  // What waits for the person here: the numbers alone at `look` (link/mine.ts).
  ['look', 'GET', `${LINK_PREFIX}/mine`],
  // Whether the person is at this computer: here, near, away, nobody, or not known.
  ['look', 'GET', `${LINK_PREFIX}/presence`],
  // A new key in place of the one it calls with, each week.
  ['look', 'POST', `${LINK_PREFIX}/key`],
  // The person's arrangements, both ways (src/core/shared-rows.ts): never one that is the
  // computer's own.
  ['work', 'POST', `${LINK_PREFIX}/shared`],
  // Ending the link from the other side: only ever takes away.
  ['look', 'POST', `${LINK_PREFIX}/forget`],
  // A session moved here starts here, with this computer's start options or tighter (move/in.ts).
  // What the folder and the id would find here is said at the same level, to nobody below it.
  ['host', 'POST', `${LINK_PREFIX}/moves/facts`],
  ['host', 'POST', `${LINK_PREFIX}/moves`],
  ['host', 'GET', `${LINK_PREFIX}/moves/:id`],
  ['host', 'PUT', `${LINK_PREFIX}/moves/:id/parts/:name`],
  ['host', 'POST', `${LINK_PREFIX}/moves/:id/unpack`],
  ['host', 'POST', `${LINK_PREFIX}/moves/:id/start`],
  ['host', 'POST', `${LINK_PREFIX}/moves/:id/arrived`],
  ['host', 'POST', `${LINK_PREFIX}/moves/:id/cancel`],
];

/** From which level on a computer reaches a route here, or never. */
export type Reach = ComputerLevel | 'never';

export interface RelayRow {
  may: Reach;
  what: string;
  rules: readonly RouteRule[];
}

const HOSTED = '/api/hosted-sessions';
const ONE = `${HOSTED}/:id`;
const CARD = '/api/sessions/:id';

/**
 * The routes of this server a linked computer may have run for it (link/relay.ts), each by the path
 * it is registered under. What a level gives is named route by route; only `never` names areas.
 */
export const RELAY_MAY: readonly RelayRow[] = [
  // --------------------------------------------------------------------------------------- work
  {
    may: 'work',
    what: 'conversations, cards, files and usage',
    rules: [
      ['GET', '/files/*'],
      ['GET', '/api/events'],
      ['GET', '/api/sessions'],
      ['GET', CARD],
      ['GET', `${CARD}/icon.png`],
      ['GET', `${CARD}/work`],
      ['GET', `${CARD}/activity`],
      ['GET', `${CARD}/blocked`],
      ['GET', `${CARD}/plan`],
      ['GET', `${CARD}/decisions`],
      ['GET', `${CARD}/report`],
      ['GET', `${CARD}/usage`],
      ['GET', `${CARD}/spend`],
      ['GET', `${CARD}/diff`],
      ['GET', `${CARD}/diff/file`],
      ['GET', `${CARD}/suggestions`],
      ['GET', `${CARD}/conversation`],
      ['GET', `${CARD}/conversation/find`],
      ['GET', `${CARD}/conversation/image`],
      ['GET', `${CARD}/chat/events`],
      ['GET', `${CARD}/calls`],
      ['GET', `${CARD}/calls/:call/images/:n`],
      ['GET', '/api/calls/now'],
      ['GET', '/api/chat/attachments/:hosted/:name'],
      ['GET', '/api/records/:id/versions'],
      ['GET', '/api/search'],
      ['GET', '/api/usage'],
      ['GET', '/api/usage/history'],
      ['GET', '/api/days'],
      // What a card names: its project with its sections, its tickets, its pull requests.
      ['GET', '/api/projects'],
      ['GET', '/api/projects/:id'],
      ['GET', '/api/projects/:id/sections'],
      ['GET', '/api/work-items'],
      ['GET', '/api/work-items/:id'],
      ['GET', '/api/pull-requests'],
      ['GET', '/api/pull-requests/:id'],
      // A computer's settings are read from afar and changed on it.
      ['GET', '/api/settings'],
      // The sessions Vitrine runs, and what their pages show.
      ['GET', HOSTED],
      ['GET', `${HOSTED}/leftovers`],
      ['GET', `${HOSTED}/slot`],
      ['GET', `${ONE}/replies`],
      ['GET', `${ONE}/context`],
      ['GET', `${ONE}/sdk/files`],
      ['GET', `${ONE}/chat/screen`],
      ['GET', `${ONE}/chat/draft`],
      ['GET', `${ONE}/asks`],
    ],
  },
  {
    may: 'work',
    what: 'answering',
    rules: [
      ['GET', '/api/chat/requests'],
      ['POST', `${HOSTED}/chat/requests/:request`],
      ['POST', `${HOSTED}/chat/requests/:request/keep`],
      ['POST', `${HOSTED}/declined/:id/allow`],
      ['GET', '/api/blocked'],
      ['POST', `${HOSTED}/blockers/:id/answer`],
      ['POST', `${HOSTED}/blockers/:id/dismiss`],
      ['GET', `${HOSTED}/answers`],
      ['POST', `${HOSTED}/answers`],
      ['PATCH', `${HOSTED}/answers/:question`],
      ['DELETE', `${HOSTED}/answers/:question`],
      ['POST', `${HOSTED}/answers/:question/send`],
      ['GET', `${HOSTED}/answers/given`],
      ['POST', `${HOSTED}/answers/:question/change`],
      ['GET', `${HOSTED}/dialogs/:session`],
      ['POST', `${HOSTED}/dialogs/:session`],
    ],
  },
  {
    may: 'work',
    what: 'prompting, and a terminal',
    rules: [
      ['POST', `${ONE}/chat/prompt`],
      ['POST', `${ONE}/chat/stop`],
      ['DELETE', `${ONE}/chat/queued/:uuid`],
      ['POST', `${ONE}/chat/attachments`],
      ['DELETE', `${ONE}/chat/attachments/:name`],
      ['POST', `${ONE}/sdk/send`],
      // Toward asking more alone, as for a paired device (remoteModeRefusal).
      ['POST', `${ONE}/sdk/control`],
      ['POST', `${ONE}/ask`],
      ['POST', `${ONE}/ask/stop`],
      ['POST', `${ONE}/rewind`],
      ['POST', `${ONE}/restore-files`],
      ['POST', `${ONE}/sdk/files`],
      ['GET', `${ONE}/terminal`],
    ],
  },
  {
    may: 'work',
    what: 'stopping, waking, archiving, and a name',
    rules: [
      ['PATCH', ONE],
      ['POST', `${ONE}/stop`],
      ['POST', `${ONE}/wake`],
      ['POST', `${ONE}/open`],
      ['POST', `${ONE}/continue`],
      ['POST', `${ONE}/compact`],
      ['POST', `${ONE}/keep-awake`],
      ['POST', `${ONE}/carry-on-after-limit`],
      ['POST', `${HOSTED}/archive`],
      ['POST', `${HOSTED}/after-sleep/:id/carry-on`],
      ['POST', `${HOSTED}/self-control/:id/cancel`],
      ['POST', `${HOSTED}/wake-ups/:id/cancel`],
      ['POST', `${HOSTED}/wake-ups/:id/now`],
    ],
  },
  {
    may: 'work',
    what: 'a session’s card',
    rules: [
      ['PATCH', CARD],
      ['POST', `${CARD}/viewed`],
      ['PUT', `${CARD}/order`],
      ['PUT', `${CARD}/title`],
      ['PUT', `${CARD}/icon`],
      ['DELETE', `${CARD}/icon`],
      ['POST', `${CARD}/records`],
      ['PATCH', '/api/records/:id'],
      ['POST', '/api/records/:id/close'],
      ['PATCH', '/api/items/:id'],
      // To the trash, and back.
      ['DELETE', '/api/items/:id'],
      ['POST', '/api/items/:id/move'],
      ['POST', '/api/items/:id/restore'],
    ],
  },
  {
    may: 'work',
    what: 'To do, the Inbox and drafts',
    rules: [
      ['GET', '/api/todo'],
      ['POST', '/api/todo/close'],
      ['POST', '/api/todo/close-older'],
      ['POST', '/api/todo/reopen'],
      ['POST', '/api/todo/later'],
      ['POST', '/api/todo/back'],
      ['POST', '/api/todo/leave'],
      ['GET', '/api/reminders'],
      ['POST', '/api/reminders'],
      ['PATCH', '/api/reminders/:id'],
      ['POST', '/api/reminders/:id/done'],
      ['POST', '/api/reminders/:id/snooze'],
      ['POST', '/api/reminders/:id/cancel'],
      // The route leaves alone the kinds that warn of a device or a computer (OWNER_KINDS).
      ['GET', '/api/inbox'],
      ['POST', '/api/inbox/read'],
      ['POST', '/api/inbox/dismiss'],
      ['POST', '/api/inbox/restore'],
      ['GET', `${ONE}/chat/kept-draft`],
      ['PUT', `${ONE}/chat/kept-draft`],
      ['POST', `${HOSTED}/read-marks`],
    ],
  },
  // --------------------------------------------------------------------------------------- host
  {
    may: 'host',
    what: 'starting a session, with this computer’s start options or tighter',
    rules: [
      ['POST', HOSTED],
      ['POST', `${ONE}/branch`],
      ['POST', `${ONE}/fresh`],
      ['GET', `${HOSTED}/start-options`],
      ['GET', `${HOSTED}/start/:project`],
      ['GET', `${HOSTED}/start/:project/tickets`],
      ['GET', `${HOSTED}/start/:project/tickets/search`],
      ['GET', '/api/projects/:id/ticket-sources'],
      ['GET', `${HOSTED}/place`],
      ['GET', `${HOSTED}/base`],
      ['GET', `${HOSTED}/folders`],
      ['GET', `${HOSTED}/recent-folders`],
      ['GET', `${HOSTED}/resumable`],
      ['GET', `${HOSTED}/resumable/search`],
      ['POST', `${HOSTED}/worktrees`],
      ['GET', `${HOSTED}/github`],
      ['GET', `${HOSTED}/github/repositories`],
      ['GET', `${HOSTED}/github/repository`],
      ['GET', `${HOSTED}/clones/destination`],
      ['POST', `${HOSTED}/clones`],
      ['DELETE', `${HOSTED}/clones/:id`],
    ],
  },
  {
    may: 'work',
    what: 'the teams of the sessions here',
    rules: [
      ['GET', '/api/teams/:id'],
      ['POST', '/api/teams'],
      ['PATCH', '/api/teams/:id'],
      ['DELETE', '/api/teams/:id'],
      ['PUT', '/api/teams/:id/members'],
      ['POST', '/api/teams/:id/messages'],
      ['POST', '/api/teams/:id/pause'],
      ['POST', '/api/teams/:id/go-on'],
    ],
  },
  {
    may: 'never',
    what: 'what a team may spend and how many it runs',
    rules: [['PATCH', '/api/teams/:id/limits']],
  },
  {
    may: 'host',
    what: 'routines',
    rules: [
      ['GET', '/api/routines'],
      ['GET', '/api/routines/calendar'],
      ['GET', '/api/routines/:id'],
      ['POST', '/api/routines'],
      ['POST', '/api/routines/read-when'],
      ['PATCH', '/api/routines/:id'],
      ['DELETE', '/api/routines/:id'],
      ['POST', '/api/routines/:id/run'],
      ['POST', '/api/routines/:id/pause'],
      ['POST', '/api/routines/:id/resume'],
      ['POST', '/api/routines/:id/skip-next'],
      ['POST', '/api/routines/:id/unskip'],
      ['POST', '/api/routines/:id/restore'],
      ['POST', '/api/routines/:id/accept'],
      ['POST', '/api/routines/:id/dismiss'],
    ],
  },
  // -------------------------------------------------------------------------------------- never
  // It runs a command line as it was typed, at once, and keeps no trace of it.
  { may: 'never', what: 'trying a routine’s check', rules: [['POST', '/api/routines/try-check']] },
  // The Mac-only list (mac-only.ts) is never a computer's either: relayReach asks it first.
  {
    may: 'never',
    what: 'the vault, mailboxes, logins and tokens, Composio',
    rules: [
      ['all', '/api/vault'],
      ['all', '/api/vault/*'],
      ['all', '/api/mail/*'],
      ['all', '/api/access'],
      ['all', '/api/connections'],
      ['all', '/api/connections/*'],
      ['all', '/api/composio/*'],
      ['all', `${HOSTED}/token`],
      ['all', '/api/providers'],
      ['all', '/api/providers/*'],
      ['all', '/api/usage/limits'],
      ['all', '/api/usage/limits/*'],
    ],
  },
  {
    may: 'never',
    what: 'the store: its backup, the Data page and SQL, what it takes on the disk; the worktrees',
    rules: [
      ['all', '/api/backup'],
      ['all', '/api/data/*'],
      ['all', '/api/storage'],
      ['all', '/api/worktrees'],
      ['all', '/api/worktrees/*'],
    ],
  },
  {
    may: 'never',
    what: 'remote access, pairing, linking and levels; and going on to a third computer',
    rules: [
      ['all', '/api/remote'],
      ['all', '/api/remote/*'],
      ['all', '/api/computers'],
      ['all', '/api/computers/*'],
      ['all', LINK_PREFIX],
      ['all', `${LINK_PREFIX}/*`],
      ['all', AT_PREFIX],
      ['all', `${AT_PREFIX}/*`],
    ],
  },
  {
    may: 'never',
    what: 'the map: each computer has its own, with the computers linked to it on it',
    rules: [
      ['all', '/api/map'],
      ['all', '/api/map/*'],
    ],
  },
  {
    may: 'never',
    what: 'the comments on a session’s changes: written at its own computer, or by a device paired with it',
    rules: [
      ['all', `${CARD}/review`],
      ['all', `${CARD}/review/*`],
      ['all', `${ONE}/review/*`],
    ],
  },
  {
    may: 'never',
    what: 'a long-living session’s memory: seen and changed on its own computer',
    rules: [
      ['all', `${CARD}/long`],
      ['all', `${CARD}/long/*`],
    ],
  },
  {
    may: 'never',
    what: 'hooks, skills and plugins',
    rules: [
      ['all', '/api/hooks/*'],
      ['all', '/api/chat/hooks'],
      ['all', `${HOSTED}/chat/hooks/*`],
      ['all', '/api/skills'],
      ['all', '/api/skills/*'],
    ],
  },
  {
    may: 'never',
    what: 'the accept switch, and what a session runs in',
    rules: [
      ['all', `${ONE}/auto-accept`],
      ['all', `${ONE}/backing`],
    ],
  },
  {
    may: 'never',
    what: 'deleting for good',
    rules: [
      ['DELETE', ONE],
      ['all', `${HOSTED}/remove-preview`],
      ['all', `${HOSTED}/remove`],
      ['DELETE', '/api/work-items/:id'],
      ['all', '/api/trash'],
      ['all', '/api/trash/*'],
      ['DELETE', '/api/suggestions/:id'],
    ],
  },
  {
    may: 'never',
    what: 'the slot’s configuration, and taking it from its holder',
    rules: [
      ['all', '/api/slot/config'],
      ['writes', `${HOSTED}/slot/*`],
    ],
  },
  {
    may: 'never',
    what: 'restarting the session daemon here',
    rules: [
      ['GET', '/api/session-daemon'],
      ['writes', '/api/session-daemon/*'],
    ],
  },
  {
    may: 'never',
    what: 'this computer’s settings',
    rules: [
      ['writes', '/api/settings'],
      ['all', '/api/settings/*'],
      ['GET', '/api/never-run'],
      ['all', '/api/machine'],
      ['all', '/api/machine/*'],
      ['all', '/api/desktop/*'],
      // Shown on this computer's screen, by a page or the app on it.
      ['all', '/api/notices/*'],
      ['all', '/api/phone-notices/*'],
      ['all', '/api/gate'],
    ],
  },
  {
    may: 'never',
    what: 'what the desktop app opens and runs here, who may ask for it, and the saved actions',
    rules: [['all', '/api/system/*']],
  },
  {
    may: 'never',
    what: 'not given: the person’s agents and arrangements here, and what a page has of its own',
    rules: [
      ['all', '/api/master'],
      ['all', '/api/master/*'],
      ['all', '/api/master-talk/*'],
      ['all', '/api/helper'],
      ['all', '/api/helper/*'],
      ['all', '/api/improve/*'],
      ['GET', '/api/suggestions'],
      ['POST', '/api/suggestions/:id/withdraw'],
      ['POST', '/api/inbox'],
      // A session goes from the computer it is on to one that is linked with that one: a third.
      ['all', `${CARD}/move`],
      ['all', `${CARD}/move/*`],
      ['PUT', `${HOSTED}/order`],
      ['writes', `${HOSTED}/groups`],
      ['writes', `${HOSTED}/groups/*`],
      ['all', `${HOSTED}/chat/saved-prompts`],
      ['all', `${HOSTED}/chat/saved-prompts/*`],
      ['all', `${HOSTED}/herdr`],
      ['all', `${HOSTED}/herdr/*`],
      ['writes', '/api/projects/*'],
      ['all', '/api/icons'],
      ['all', '/api/icons/*'],
      ['all', '/api/guide'],
      ['all', '/api/guide/*'],
    ],
  },
];

const STRICTER: readonly Reach[] = [...LEVELS, 'never'];

/**
 * From which level on a route here is reached, by its method and its path, as registered or as
 * sent; null when no row names it. Where two rows do, the stricter one holds.
 */
export function relayReach(method: string, path: string): Reach | null {
  // The app's shell: a page has its own.
  if (!/^\/(api|files)\//.test(path)) return 'never';
  if (macOnlyRoute(method, path)) return 'never';
  let reach: Reach | null = null;
  for (const { may, rules } of RELAY_MAY) {
    if (reach !== null && STRICTER.indexOf(may) <= STRICTER.indexOf(reach)) continue;
    if (rules.some((rule) => matches(rule, method, path))) reach = may;
  }
  return reach;
}

/**
 * What the rows say of a route as registered: those for its own path, or for an area it is in, the
 * strictest of them; null when there is none. Asked by the test over every route: a row for `:id`
 * would give a later fixed path beside it as well (`/api/sessions/export`), and nobody would have
 * decided that (as routeAnswer in mac-only.ts).
 */
export function relayAnswer(method: string, path: string): Reach | null {
  if (!/^\/(api|files)\//.test(path) || macOnlyRoute(method, path)) return 'never';
  const found = RELAY_MAY.filter(({ rules }) => rules.some((rule) => covers(rule, method, path)));
  const at = Math.max(...found.map(({ may }) => STRICTER.indexOf(may)));
  return STRICTER[at] ?? null;
}

const reaches = (level: ComputerLevel, from: Reach | null): boolean =>
  from !== null && from !== 'never' && LEVELS.indexOf(from) <= LEVELS.indexOf(level);

/** Whether a route here is run for a computer at this level: in every form its path may be read in. */
export const relayMay = (level: ComputerLevel, method: string, path: string): boolean =>
  pathForms(path).every((form) => reaches(level, relayReach(method, form)));

/** Whether a computer let in at this level (null: one this build does not know) may ask for it. */
export function computerMay(level: ComputerLevel | null, method: string, path: string): boolean {
  if (level === null) return false;
  const target = relayTarget(path);
  if (target !== null) return relayMay(level, method, target);
  return COMPUTER_MAY.some(
    // In this one spelling: any other names none.
    ([from, how, what]) =>
      how === method && matches([how, what], method, path) && reaches(level, from),
  );
}
