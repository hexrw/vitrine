// What a Claude Code session may do by the server's routes, one answer for each (docs/sessions.md,
// "What a session is refused"). Everything that changes something is the owner's unless a row says
// otherwise: `owner-only.ts` refuses a session's request to an `owner` route in the row's words,
// and to a route no row names in general ones. tests/gate.test.ts fails for a route that is no read
// and has no answer here, so a new one needs a decision:
//
//   owner     the owner's, on the page. When in doubt, this.
//   session   the `vitrine` command calls it for the session that runs it. Most commands write the
//             store or ask the daemon themselves and need no route.
//   secret    the route has a proof of its own: a hook's secret, a pairing code, a device's cookie.
//
// A read is open unless a row refuses it, as one does the terminal's WebSocket. A rule is a method and a path as Hono registers it, as in
// mac-only.ts. A row for the path itself wins over one for an area (`/*`), a longer area over a
// shorter one. `session` and `secret` rows name one route each, never an area, but a linked
// computer's relay.
import { covers, type RouteRule, reachesOne } from './mac-only.ts';

const refusal = (what: string, instead: string) =>
  `A Claude Code session asked for this. Only the owner ${what}: ${instead}.`;

/**
 * After any of these on an answer a page shows (owner-only.ts adds it to a request with a page's
 * headers): the click was maybe the owner's own, on a page served by a dev server a session
 * started, or in a browser one opened. A command is told the refusal alone.
 */
const CLICKED_YOURSELF =
  'If you clicked this yourself: this page or its server was started by a session; open Vitrine from your own browser or terminal.';
export const toPage = (why: string): string => `${why} ${CLICKED_YOURSELF}`;

export const NO_SESSION_ASKS = refusal(
  'asks a session this way, stops it or reads what was asked',
  'ask them to, with Ask in its menu, or with vitrine session ask in their own terminal',
);
export const NO_SESSION_BRANCHES = refusal(
  'branches a session',
  'ask them to, with Branch in its menu, or with vitrine session branch in their own terminal',
);
export const NO_SESSION_STARTS_FRESH = refusal(
  'starts a session fresh from another’s handoff',
  'ask them to, on the session’s page, or run vitrine wake --as fresh for this session',
);
export const NO_SESSION_REWINDS = refusal(
  'takes a session back or opens its Restore files',
  'ask them to, on the session’s page',
);
export const NO_SESSION_CONTROLS = refusal(
  'changes a running session’s permission mode or model',
  'ask them to, on the session’s page',
);
export const NO_SESSION_DRAFTS = refusal(
  'reads or changes what they write in a chat before it is sent',
  'to send that session something, use vitrine session prompt',
);

export const NO_SESSION_ANSWERS = refusal(
  'answers a permission prompt, a question or a plan here',
  'it waits for them in the chat and in To do; what they told you in the chat is recorded with vitrine human "<their words>" --asked --re q1',
);
export const NO_SESSION_UNBLOCKS = refusal(
  'answers or dismisses a blocker, and reads what was refused across sessions',
  'vitrine blocked --list shows this session’s own, and vitrine blocked --clear takes back one it recorded itself',
);
export const NO_SESSION_ACCEPTS = refusal(
  'switches accepting a session’s prompts by itself',
  'ask them to, in the session’s menu',
);

export const NO_SESSION_CHATS = refusal(
  'writes to the master and the helper, or changes their chats and memory',
  'what you publish and record is read there as yours; tell them in your own chat, or with vitrine notify',
);
export const NO_SESSION_SWITCHES = refusal(
  'moves a session between a terminal and the Agent SDK',
  'ask them to, on the session’s page',
);
export const NO_SESSION_MOVES = refusal(
  'moves a session to another computer',
  'ask them to, with vitrine session move in their own terminal',
);
/** These a session does with the command, which records who did it and tells the owner. */
export const NO_SESSION_SENDS = refusal(
  'does this here, as themselves',
  'use vitrine session new, prompt, stop or archive, which say which session did it',
);
export const NO_SESSION_TERMINALS = refusal(
  'opens a terminal here, and types there as themselves',
  'use vitrine session prompt or keys, which say which session sent it',
);
export const NO_SESSION_TEAMS = refusal(
  'changes a team here',
  'vitrine team does it for your own team and for the sessions you started',
);
export const NO_SESSION_READS_TEAMS = refusal(
  'opens a team here, with what was written to its sessions',
  'vitrine team shows your own team, and vitrine team list names them all',
);
export const NO_SESSION_RESTARTS = refusal(
  'asks for a restart of the session daemon here, or calls it off',
  'ask in your own name with vitrine daemon restart --when-idle; they see who asked, and can call it off',
);
export const NO_SESSION_ROUTINES = refusal(
  'adds, accepts, runs or changes a routine',
  'propose one with vitrine routine propose; they accept it on the Routines page',
);
export const NO_SESSION_IMPROVES = refusal(
  'decides on improvements, applies them or starts their reviewer',
  'suggest one with vitrine suggest; they decide on the Improvements page',
);
export const NO_SESSION_RECORDS = refusal(
  'writes a session’s records here, signed as themselves',
  'record it with vitrine card’s commands, which say a session wrote it',
);

export const NO_SESSION_READS = refusal(
  'reads their conversations with the master and the helper',
  'ask them, in your own chat, for what you need to know from there',
);
export const NO_SESSION_DELETES = refusal(
  'deletes a suggestion, or withdraws one here',
  'they do it on the Improvements page; take your own back with vitrine suggest withdraw',
);

export const NO_SESSION_SETS = refusal(
  'changes settings here',
  'use vitrine settings set, which changes those a session may and names those it may not',
);
export const NO_SESSION_REMOTE = refusal(
  'turns remote access on or off, makes a pairing code or revokes a device',
  'ask them to, in Settings, Remote access, on this Mac',
);
export const NO_SESSION_LINKS = refusal(
  'links computers, ends a link or sees and uses the sessions of a linked one',
  'ask them to, in Settings, Computers',
);
export const NO_SESSION_MAP = refusal(
  'sees the map, which has the sessions of linked computers on it',
  'vitrine session list shows those of this computer',
);
export const NO_SESSION_LOGINS = refusal(
  'opens or changes the vault, and changes logins and connected apps',
  'ask them to, on the Vault page or in Settings, Connections; vitrine access says what a session may use',
);
export const NO_SESSION_SKILLS = refusal(
  'changes the skills and plugins of this machine’s sessions',
  'ask them to, on the Skills page',
);
export const NO_SESSION_REMOVES = refusal(
  'removes something for good',
  'ask them to, on the page; vitrine session archive and vitrine rm put a session or an item away',
);
export const NO_SESSION_MARKS = refusal(
  'marks, clears or puts back the notifications in their Inbox',
  'tell them something new with vitrine notify',
);
export const NO_SESSION_NOTIFIES = refusal(
  'sends a notification here',
  'use vitrine notify, which says which session sent it',
);
export const NO_SESSION_LEASES = refusal(
  'says who sends this computer’s notifications',
  'their desktop app does; use vitrine notify to tell them something',
);
export const NO_SESSION_OPENS = refusal(
  'asks for what their desktop app opens and starts',
  'their desktop app does; vitrine session list names each session’s folder',
);
export const NO_SESSION_ALLOWS = refusal(
  'allows what a session asks this computer to do, reads or changes the list of what is allowed, and writes, reads or runs their saved actions',
  'it waits for them in To do; vitrine system list shows what this session asked for and which saved actions it may ask for',
);
export const NO_SESSION_QUERIES = refusal(
  'asks the store here',
  'use vitrine sql, which reads the same store but for their own conversations',
);
/** The rest, and a route no row names. */
export const NO_SESSION_LONG = refusal(
  'makes a session long-living, changes its charter, its playbook and its bounds, and pauses it here',
  'propose a change with vitrine charter propose, and keep your own notes with vitrine lesson and your own steps with vitrine next',
);
export const NO_SESSION_REVIEWS = refusal(
  'reads and writes the comments on a session’s changes, and sends them',
  'to review another session’s work in your own name, use vitrine session review',
);
export const NO_SESSION_WORKTREES = refusal(
  'removes a worktree, makes one again or sets a project’s setup command',
  'ask them to, on the project’s page; vitrine worktrees shows which can go',
);
export const NO_SESSION_ASKS_MERGED = refusal(
  'has GitHub asked here which branches were merged',
  'vitrine worktrees shows what git knows of them, and your own tools can ask GitHub',
);
export const NO_SESSION_ASKS_TRACKERS = refusal(
  'has GitHub and Jira asked for tickets here',
  'what was last read of them is open to you (GET /api/projects/:id/tickets), and your own tools read a ticket at its tracker',
);
export const NO_SESSION_ACTS = refusal(
  'does this here, on the page',
  'ask them to, or use the vitrine command where it has one for it (vitrine --help), which records it as yours',
);

export interface SessionRow {
  rule: RouteRule;
  who: 'owner' | 'session' | 'secret';
  /** What a session is told (`owner`); else why the route is not the owner's alone. */
  why: string;
}

const rows =
  (who: SessionRow['who']) =>
  (why: string, ...rules: readonly RouteRule[]): SessionRow[] =>
    rules.map((rule): SessionRow => ({ rule, who, why }));
const owner = rows('owner');
const session = rows('session');
const secret = rows('secret');

const HOSTED = '/api/hosted-sessions';
const ONE = `${HOSTED}/:id`;
/** A terminal's WebSocket, which no route answers: its upgrade asks the guard itself (terminals.ts). */
export const TERMINAL_PATH = `${ONE}/terminal`;

export const SESSION_TABLE: readonly SessionRow[] = [
  // ---------------------------------------------------- what the command calls, and other proofs
  ...session(
    'vitrine vault code, get, run and add: the route finds the session and keeps to its vaults',
    ['POST', '/api/vault/agent/code'],
    ['POST', '/api/vault/agent/get'],
    ['POST', '/api/vault/agent/run'],
    ['POST', '/api/vault/agent/add'],
  ),
  ...session(
    'vitrine mail folders, list, search, read, code and link: the mailboxes of the session’s vaults',
    ['POST', '/api/mail/agent/folders'],
    ['POST', '/api/mail/agent/list'],
    ['POST', '/api/mail/agent/search'],
    ['POST', '/api/mail/agent/read'],
    ['POST', '/api/mail/agent/find'],
  ),
  ...session(
    'vitrine system: the route finds the session; it only asks, and takes its own request back',
    ['POST', '/api/system/agent/request'],
    ['POST', '/api/system/agent/requests/:id/cancel'],
  ),
  ...session(
    'vitrine master tell and ask: the route finds the session; it writes as itself and takes its own answers',
    ['POST', '/api/master-talk/messages'],
    ['POST', '/api/master-talk/messages/:id/take'],
  ),
  ...session('vitrine mcp: a tool of an app in the session’s scope, checked, capped and recorded', [
    'POST',
    '/api/composio/agent/call',
  ]),
  ...secret('Claude Code’s hooks, with the hook secret', ['POST', '/api/hooks/:event']),
  ...secret('a device that pairs, with the code shown on the Mac', ['POST', '/api/remote/pair']),
  ...secret('a paired device that forgets itself, by its cookie', ['POST', '/api/remote/forget']),
  ...secret('a computer that links, with the code shown here', ['POST', '/api/link/pair']),
  ...secret('a linked computer that changes its key, by the one it has', ['POST', '/api/link/key']),
  ...secret('a linked computer that ends the link, by its key', ['POST', '/api/link/forget']),
  ...secret('a linked computer with the person’s arrangements, by its key', [
    'POST',
    '/api/link/shared',
  ]),
  ...secret(
    'a linked computer at level Host that moves a session here, by its key',
    ['POST', '/api/link/moves/facts'],
    ['POST', '/api/link/moves'],
    ['PUT', '/api/link/moves/:id/parts/:name'],
    ['POST', '/api/link/moves/:id/unpack'],
    ['POST', '/api/link/moves/:id/start'],
    ['POST', '/api/link/moves/:id/arrived'],
    ['POST', '/api/link/moves/:id/cancel'],
  ),
  // The one area here: each route it is relayed to has its own answer, by the computer's level.
  ...secret('a linked computer, by its key, as far as computer-may.ts lets it', [
    'writes',
    '/api/link/relay/*',
  ]),

  // ------------------------------------------------------------------------ a session's own page
  ...owner(
    NO_SESSION_ASKS,
    ['POST', `${ONE}/ask`],
    ['POST', `${ONE}/ask/stop`],
    ['GET', `${ONE}/asks`],
  ),
  ...owner(NO_SESSION_BRANCHES, ['POST', `${ONE}/branch`]),
  ...owner(NO_SESSION_STARTS_FRESH, ['POST', `${ONE}/fresh`]),
  ...owner(
    NO_SESSION_REWINDS,
    ['POST', `${ONE}/rewind`],
    ['POST', `${ONE}/restore-files`],
    ['POST', `${ONE}/sdk/files`],
  ),
  ...owner(NO_SESSION_CONTROLS, ['POST', `${ONE}/sdk/control`]),
  ...owner(NO_SESSION_DRAFTS, ['GET', `${ONE}/chat/kept-draft`], ['PUT', `${ONE}/chat/kept-draft`]),
  // The terminal's unsent text, taken out of its box.
  ...owner(NO_SESSION_DRAFTS, ['POST', `${ONE}/chat/draft/take`]),
  ...owner(
    NO_SESSION_UNBLOCKS,
    ['GET', '/api/blocked'],
    ['POST', `${HOSTED}/blockers/:id/answer`],
    ['POST', `${HOSTED}/blockers/:id/dismiss`],
  ),
  // A held request's card, a question on record, Claude Code's own dialog, the master's card.
  ...owner(
    NO_SESSION_ANSWERS,
    ['POST', `${HOSTED}/chat/requests/:request`],
    ['POST', `${HOSTED}/chat/requests/:request/keep`],
    // What was declined while the owner was away: only they allow it.
    ['POST', `${HOSTED}/declined/:id/allow`],
    ['POST', `${HOSTED}/answers`],
    ['writes', `${HOSTED}/answers/*`],
    ['POST', `${HOSTED}/dialogs/:session`],
    ['POST', '/api/master/cards/:id'],
    // Allow and Deny on the desktop app's notification of a held request.
    ['POST', '/api/desktop/answer'],
    ['POST', '/api/desktop/notices/:id/press'],
  ),
  ...owner(NO_SESSION_ACCEPTS, ['PUT', `${ONE}/auto-accept`]),
  // Itself or another; its plan too, which asks the other computer.
  ...owner(
    NO_SESSION_MOVES,
    ['GET', '/api/sessions/:id/move'],
    ['POST', '/api/sessions/:id/move'],
    ['POST', '/api/sessions/:id/move/cancel'],
    ['POST', '/api/sessions/:id/move/keep'],
  ),
  ...owner(NO_SESSION_SWITCHES, ['POST', `${ONE}/backing`]),
  // What the owner told it, its notes and handoffs: a session reads its own with the command.
  ...owner(
    NO_SESSION_LONG,
    ['GET', '/api/sessions/:id/long'],
    ['GET', '/api/sessions/:id/long/export'],
    ['GET', '/api/sessions/:id/long/score'],
    ['GET', '/api/sessions/:id/long/lessons/:lesson'],
    ['POST', '/api/sessions/:id/long/mode'],
    ['POST', '/api/sessions/:id/long/charter'],
    ['POST', '/api/sessions/:id/long/lessons'],
    ['POST', '/api/sessions/:id/long/lessons/:lesson'],
    ['POST', '/api/sessions/:id/long/undo'],
    ['POST', '/api/sessions/:id/long/next'],
    ['POST', '/api/sessions/:id/long/next/:item'],
    ['POST', '/api/sessions/:id/long/pause'],
    ['POST', '/api/sessions/:id/long/bounds'],
  ),
  // The owner's words about its changes: it gets them when they are sent.
  ...owner(
    NO_SESSION_REVIEWS,
    ['GET', '/api/sessions/:id/review'],
    ['POST', '/api/sessions/:id/review/comments'],
    ['PATCH', '/api/sessions/:id/review/comments/:comment'],
    ['DELETE', '/api/sessions/:id/review/comments/:comment'],
    ['POST', `${ONE}/review/send`],
  ),
  ...owner(
    NO_SESSION_SENDS,
    ['POST', HOSTED],
    ['POST', `${HOSTED}/archive`],
    ['POST', `${ONE}/stop`],
    ['POST', `${ONE}/chat/prompt`],
    ['POST', `${ONE}/chat/stop`],
    ['POST', `${ONE}/sdk/send`],
  ),
  // A GET by its method; what is typed there, and `?wake=1`, are the owner's.
  ...owner(NO_SESSION_TERMINALS, ['GET', TERMINAL_PATH]),
  ...owner(NO_SESSION_REMOVES, ['POST', `${HOSTED}/remove-preview`], ['POST', `${HOSTED}/remove`]),
  ...owner(
    NO_SESSION_ACTS,
    // A session's name, place and removal; waking it, by hand or before its time; what runs on.
    ['PATCH', ONE],
    ['DELETE', ONE],
    ['POST', `${ONE}/wake`],
    ['POST', `${ONE}/open`],
    ['POST', `${ONE}/keep-awake`],
    ['POST', `${ONE}/carry-on-after-limit`],
    ['POST', `${ONE}/continue`],
    ['POST', `${ONE}/compact`],
    ['POST', `${HOSTED}/after-sleep/:id/carry-on`],
    ['writes', `${HOSTED}/wake-ups/*`],
    ['writes', `${HOSTED}/self-control/*`],
    // What waits to be sent with a prompt, and the owner's saved prompts.
    ['DELETE', `${ONE}/chat/queued/:uuid`],
    ['POST', `${ONE}/chat/attachments`],
    ['DELETE', `${ONE}/chat/attachments/:name`],
    ['writes', `${HOSTED}/chat/saved-prompts`],
    ['writes', `${HOSTED}/chat/saved-prompts/*`],
    ['POST', `${HOSTED}/chat/hooks/install`],
    // The Sessions page's order and groups, up to when each was read, and what New session makes.
    ['PUT', `${HOSTED}/order`],
    ['writes', `${HOSTED}/groups`],
    ['writes', `${HOSTED}/groups/*`],
    ['POST', `${HOSTED}/read-marks`],
    ['POST', `${HOSTED}/worktrees`],
    ['POST', `${HOSTED}/herdr`],
    ['writes', `${HOSTED}/clones`],
    ['writes', `${HOSTED}/clones/*`],
    // The heavy slot, held for the owner or taken from its holder, and what counts as heavy.
    ['writes', `${HOSTED}/slot/*`],
    ['PATCH', '/api/slot/config'],
  ),

  // -------------------------------------------------------- the owner's agents, and what they run
  ...owner(NO_SESSION_CHATS, ['writes', '/api/master/*'], ['writes', '/api/helper/*']),
  ...owner(
    NO_SESSION_READS,
    ['GET', '/api/master'],
    ['GET', '/api/master/*'],
    ['GET', '/api/helper'],
    ['GET', '/api/helper/*'],
  ),
  ...owner(NO_SESSION_RESTARTS, ['writes', '/api/session-daemon/*']),
  ...owner(NO_SESSION_TEAMS, ['writes', '/api/teams'], ['writes', '/api/teams/*']),
  // The messages to every one in it, those not given yet too.
  ...owner(NO_SESSION_READS_TEAMS, ['GET', '/api/teams/:id']),
  ...owner(NO_SESSION_ROUTINES, ['writes', '/api/routines'], ['writes', '/api/routines/*']),
  ...owner(NO_SESSION_IMPROVES, ['writes', '/api/improve/*']),
  ...owner(NO_SESSION_DELETES, ['writes', '/api/suggestions/*']),

  // ------------------------------------------------------------------------------------ the board
  ...owner(
    NO_SESSION_RECORDS,
    ['POST', '/api/sessions/:id/records'],
    ['writes', '/api/records/*'],
    ['writes', '/api/todo/*'],
  ),
  ...owner(
    NO_SESSION_ACTS,
    // A card's name, icon, place and unread mark; its items and their order.
    ['writes', '/api/sessions/*'],
    ['writes', '/api/items/*'],
    ['writes', '/api/reminders'],
    ['writes', '/api/reminders/*'],
    // A project's icon, ticket sources and sections (its CLAUDE.md); a sync; the plan's limits.
    ['writes', '/api/projects/*'],
    ['POST', '/api/providers/sync'],
    ['POST', '/api/usage/limits/forget'],
  ),
  // Its tickets read anew, and New session's search: both ask GitHub and Jira with the owner's logins.
  ...owner(
    NO_SESSION_ASKS_TRACKERS,
    ['POST', '/api/projects/:id/tickets/read'],
    ['GET', `${HOSTED}/start/:project/tickets/search`],
  ),
  ...owner(NO_SESSION_WORKTREES, ['writes', '/api/worktrees/*']),
  ...owner(NO_SESSION_ASKS_MERGED, ['POST', '/api/worktrees/merged']),
  ...owner(
    NO_SESSION_REMOVES,
    ['DELETE', '/api/trash'],
    ['DELETE', '/api/trash/:id'],
    ['DELETE', '/api/work-items/:id'],
  ),
  ...owner(NO_SESSION_NOTIFIES, ['POST', '/api/inbox']),
  ...owner(NO_SESSION_MARKS, ['writes', '/api/inbox/*']),
  ...owner(
    NO_SESSION_ALLOWS,
    ['GET', '/api/system/requests'],
    ['POST', '/api/system/requests/:id/answer'],
    ['GET', '/api/system/rules'],
    ['DELETE', '/api/system/rules/:id'],
    // The owner's saved actions: their texts, and running one.
    ['GET', '/api/system/actions'],
    ['writes', '/api/system/actions'],
    ['writes', '/api/system/actions/*'],
    ['GET', '/api/system/runs/:id'],
    // The desktop app takes what was allowed, and says what came of it.
    ['POST', '/api/desktop/work/claim'],
    ['POST', '/api/desktop/work/:id/outcome'],
    // The saved actions in its menu, and the owner's click on one.
    ['GET', '/api/desktop/actions'],
    ['POST', '/api/desktop/actions/:id/run'],
  ),
  ...owner(
    NO_SESSION_LEASES,
    ['POST', '/api/desktop/lease'],
    // A page shows the one it claims, so a session that claimed it would keep it from the owner.
    ['POST', '/api/notices/:id/claim'],
  ),
  ...owner(
    NO_SESSION_NOTIFIES,
    ['POST', '/api/notices/test'],
    // Shown by the iPhone app, to the owner.
    ['GET', '/api/phone-notices/test'],
    ['GET', '/api/phone-notices/:id'],
  ),
  ...owner(
    NO_SESSION_OPENS,
    ['GET', '/api/desktop/sessions/:id/folder'],
    ['GET', '/api/desktop/login'],
  ),
  // Reads of the store's rows, the owner's conversations among them; one is a POST for its length.
  ...owner(
    NO_SESSION_QUERIES,
    ['POST', '/api/data/query'],
    ['GET', '/api/data/tables/:table/rows'],
    ['GET', '/api/data/tables/:table/row'],
    // All of them at once, the saved actions' texts too.
    ['GET', '/api/backup'],
  ),

  // -------------------------------------------------------------------- this machine, and Settings
  ...owner(NO_SESSION_SETS, ['PATCH', '/api/settings'], ['POST', '/api/settings/reset']),
  ...owner(
    NO_SESSION_REMOTE,
    ['POST', '/api/remote/on'],
    ['POST', '/api/remote/off'],
    ['POST', '/api/remote/pair-code'],
    ['POST', '/api/remote/devices/:id/revoke'],
  ),
  // What comes over a link is the owner's to read, too: a session has no reach beyond its computer.
  ...owner(
    NO_SESSION_LINKS,
    ['GET', '/api/computers'],
    ['GET', '/api/computers/mine'],
    ['POST', '/api/computers'],
    ['POST', '/api/computers/code'],
    ['POST', '/api/computers/:id/level'],
    ['POST', '/api/computers/:id/revoke'],
    // Whatever is asked of a linked computer, reads too: refused before anything is sent.
    ['all', '/api/at/:computer/*'],
  ),
  ...owner(
    NO_SESSION_MAP,
    ['GET', '/api/map'],
    ['GET', '/api/map/previews'],
    ['GET', '/api/map/stills'],
    ['PUT', '/api/map/places'],
    ['POST', '/api/map/tidy'],
  ),
  ...owner(NO_SESSION_LOGINS, ['writes', '/api/vault/*'], ['writes', '/api/connections/*']),
  ...owner(NO_SESSION_SKILLS, ['writes', '/api/skills/*']),
];

/** The row that answers for a route as registered, or null: no row does (a gap, or an open read). */
export function sessionAnswer(method: string, path: string): SessionRow | null {
  const found = SESSION_TABLE.filter(({ rule }) => covers(rule, method, path));
  const own = found.find(({ rule }) => rule[1] === path);
  const [area] = found.sort((a, b) => b.rule[1].length - a.rule[1].length);
  return own ?? area ?? null;
}

const READS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);
export const isRead = (method: string): boolean => READS.has(method);

const OWNER_RULES = SESSION_TABLE.filter(({ who }) => who === 'owner').map(({ rule }) => rule);
/** Whether a read, by its path as sent, is one a row keeps for the owner: their chats, their drafts. */
export const ownersRead = (path: string): boolean => reachesOne(OWNER_RULES, 'GET', path);

/** What a session that asks for a route is told, or null: it may, or the route has its own proof. */
export function sessionRefusal(method: string, path: string): string | null {
  const row = sessionAnswer(method, path);
  if (row) return row.who === 'owner' ? row.why : null;
  return isRead(method) ? null : NO_SESSION_ACTS;
}
