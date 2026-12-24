// The Mac-only list: the routes and settings a remote device may never use, even when paired
// (docs/architecture.md, "How a request is checked"). They widen what runs on this machine, remove
// a human check, change remote access itself or hand over the whole store in one request. The
// gate refuses a paired device's request to one of these routes (check 8, src/server/gate.ts);
// PATCH /api/settings and its reset refuse a device's change to one of these settings
// (settings-routes.ts); the helper refuses them in its tools for words a device sent
// (helper/tools.ts), and the master refuses MAC_ONLY_TOOLS for one (master/service.ts).
//
// Every route the server registers is answered for here: in MAC_ONLY, or in DEVICE_MAY, the areas
// a paired device may use. tests/gate.test.ts fails for a route neither answers for, so a new route
// needs a decision: add it to one of the two (CLAUDE.md, "Rules").
//
// A rule is a method and a path as Hono registers it: `:name` is one segment, a trailing `/*`
// anything below. 'writes' is every method but GET, HEAD and OPTIONS; 'all' is every method.
import type { AppSettings, SettingDefinition } from '../shared/types.ts';

type Methods = 'all' | 'writes' | 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
/** The UI's fallback route as registered: it answers for itself only, not for every route. */
const SHELL = '/*';
export type RouteRule = readonly [Methods, string];

/** Routes no remote device may use: the gate answers 403 to a paired device (check 8). */
export const MAC_ONLY: readonly RouteRule[] = [
  // Remote access itself: turning it on or off, the pairing code, the devices and Revoke
  // (src/server/remote/). Pairing, "who am I" and "forget this device" are a device's (DEVICE_MAY).
  ['all', '/api/remote'],
  ['all', '/api/remote/on'],
  ['all', '/api/remote/off'],
  ['all', '/api/remote/pair-code'],
  ['all', '/api/remote/devices'],
  ['all', '/api/remote/devices/*'],
  // The whole store in one request: the SQL page and its data routes, and the backup.
  ['all', '/api/data/*'],
  ['all', '/api/backup'],
  // The vault: its set-up, master password, export and import and every entry. Its page answers
  // only from this machine already (vault-routes.ts), its command's routes only to a command on it.
  ['all', '/api/vault'],
  ['all', '/api/vault/*'],
  // `vitrine mail`'s routes read the vault's mailboxes for a command on this machine only
  // (mail-agent-routes.ts). The vault page's mailbox Test is under /api/vault above.
  ['all', '/api/mail/agent'],
  ['all', '/api/mail/agent/*'],
  // Claude Code's own settings and skills: the hooks' install, Skills' and plugins' changes (a
  // plugin install runs a marketplace's command here), a project's sections (its CLAUDE.md).
  ['POST', '/api/hosted-sessions/chat/hooks/install'],
  ['writes', '/api/skills'],
  ['writes', '/api/skills/*'],
  ['writes', '/api/projects/:id/sections'],
  ['writes', '/api/projects/:id/sections/*'],
  // Claude Code's hooks report here from this machine only (chat-routes.ts, hookRefused).
  ['all', '/api/hooks/*'],
  // The last human check on what agents run: a session's accept switch (the autoAccept settings
  // are in MAC_ONLY_SETTINGS).
  ['PUT', '/api/hosted-sessions/:id/auto-accept'],
  // Moving a session between a terminal and the Agent SDK ends its process and starts another.
  ['POST', '/api/hosted-sessions/:id/backing'],
  // The terminal's unsent text is the Mac's own: a device may read it (to say both are sent
  // together, docs/remote.md "Two devices, one box") but never take it out of the box.
  ['POST', '/api/hosted-sessions/:id/chat/draft/take'],
  // The heavy slot's configuration, which keeps the machine from overload.
  ['PATCH', '/api/slot/config'],
  // Logins: Composio's key and every provider's token (Settings, Connections).
  ['writes', '/api/connections'],
  ['writes', '/api/connections/*'],
  // Composio's key and its apps, reads too: which accounts it holds, their scope and mode, the
  // toolkits it offers (connection-routes.ts, composio-routes.ts).
  ['all', '/api/connections/composio'],
  ['all', '/api/connections/composio/*'],
  // Composio's relay: `vitrine mcp` calls apps' tools for a hosted session, for a command on this
  // machine only (composio-agent-routes.ts).
  ['all', '/api/composio/agent'],
  ['all', '/api/composio/agent/*'],
  // What the gate refused, for `vitrine doctor` on this machine, and `vitrine access`'s search,
  // which answers only a command on this machine (access-routes.ts).
  ['GET', '/api/gate'],
  ['all', '/api/access'],
  // Applying approved improvements writes Claude Code's instructions and skills here, and Undo
  // puts them back (src/server/improve/routes.ts).
  ['all', '/api/improve/apply'],
  ['all', '/api/improve/apply/*'],
  // The loop's rules read the instruction files on this machine with their sizes and costs, and
  // Prune now spends the owner's usage on a prune batch (src/server/improve/routes.ts).
  ['all', '/api/improve/rules'],
  ['all', '/api/improve/prune'],
  // Removing for good cannot be undone: archived sessions with all Vitrine holds of them, and a
  // work item (src/core/removal.ts). The preview too, so a device is never offered the step.
  ['POST', '/api/hosted-sessions/remove-preview'],
  ['POST', '/api/hosted-sessions/remove'],
  ['DELETE', '/api/work-items/:id'],
  // Check in now spends the owner's usage on a master turn nobody typed (master/routes.ts).
  ['POST', '/api/master/check-in'],
];

/**
 * The areas a paired device may use: session work and the pages the simple mode shows. Each
 * answers for every route under it that MAC_ONLY does not name; MAC_ONLY wins where both do.
 * Uninstalling, the daemon's restart and the install have no route: they are commands only.
 */
export const DEVICE_MAY: readonly RouteRule[] = [
  // The app's empty shell: the built UI, its fallback route (Hono registers `*` as `/*`).
  ['GET', SHELL],
  ['GET', '/files/*'],
  // Pairing with a code shown on the Mac, "who am I", and a paired device forgetting itself.
  ['POST', '/api/remote/pair'],
  ['GET', '/api/remote/whoami'],
  ['POST', '/api/remote/forget'],
  // Sessions: the board, a session's pages, its chat, terminal, answers, life cycle, New session.
  // Branch (POST .../:id/branch) starts a session as New session does, for a device never looser than
  // the defaults (src/server/branch.ts). Rewind to here (.../:id/rewind) starts none looser than it
  // ran, and .../:id/restore-files types a command: both as a prompt sent from there.
  // Ask (POST .../:id/ask, its Stop and GET .../:id/asks) puts a question to a session as a prompt
  // does, for a device too: its cost is capped by the owner's settings, each and per day (src/server/ask.ts).
  // Changing a running session's permission mode (POST .../:id/sdk/control) is a device's only
  // toward asking more; the route refuses the rest (remoteModeRefusal, src/shared/sdk-control.ts).
  ['all', '/api/sessions'],
  ['all', '/api/sessions/*'],
  ['all', '/api/events'],
  ['all', '/api/hosted-sessions'],
  ['all', '/api/hosted-sessions/*'],
  ['all', '/api/chat/*'],
  ['GET', '/api/calls/*'],
  // The helper and the master: their tools refuse the Mac-only settings and tools for a device.
  ['all', '/api/helper'],
  ['all', '/api/helper/*'],
  ['all', '/api/master'],
  ['all', '/api/master/*'],
  ['all', '/api/improve'],
  ['all', '/api/improve/*'],
  ['all', '/api/routines'],
  ['all', '/api/routines/*'],
  // The Inbox, To do, records, items, trash, reminders, suggestions.
  ['all', '/api/inbox'],
  ['all', '/api/inbox/*'],
  ['all', '/api/todo'],
  ['all', '/api/todo/*'],
  ['all', '/api/records/*'],
  ['all', '/api/items/*'],
  ['all', '/api/trash'],
  ['all', '/api/trash/*'],
  ['all', '/api/reminders'],
  ['all', '/api/reminders/*'],
  ['all', '/api/suggestions'],
  ['all', '/api/suggestions/*'],
  // Projects, work items, pull requests and their providers.
  ['all', '/api/projects'],
  ['all', '/api/projects/*'],
  ['all', '/api/work-items'],
  ['all', '/api/work-items/*'],
  ['all', '/api/pull-requests'],
  ['all', '/api/pull-requests/*'],
  ['all', '/api/providers'],
  ['all', '/api/providers/*'],
  // Settings: a change to a Mac-only setting is refused by the route (MAC_ONLY_SETTINGS).
  ['all', '/api/settings'],
  ['all', '/api/settings/*'],
  // What Keep this Mac awake does now: a device may read it, as it explains a Mac that cannot be
  // reached; only the Mac changes its settings (keepMacAwake, keepAwakeOnBattery, below).
  ['GET', '/api/settings/keep-awake'],
  // Reads: usage, days, search, storage, the user guide, icons, Skills, logins' list, the slot's configuration.
  ['all', '/api/usage'],
  ['all', '/api/usage/*'],
  ['GET', '/api/days'],
  ['GET', '/api/search'],
  ['GET', '/api/storage'],
  ['GET', '/api/guide'],
  ['GET', '/api/guide/*'],
  ['all', '/api/icons'],
  ['all', '/api/icons/*'],
  ['GET', '/api/skills'],
  ['GET', '/api/skills/*'],
  ['GET', '/api/connections'],
  ['GET', '/api/connections/*'],
  ['GET', '/api/slot/config'],
];

/**
 * Settings a remote device may never change (PATCH /api/settings, its reset, the helper's
 * tools): what loosens a check on what agents do, and what bounds or starts spending. Each is also
 * one the helper never changes (`helper: 'never'`), but sessionSelfControl, which the helper may
 * change for the owner at the Mac. tests/gate.test.ts holds every setting the helper never changes
 * to one of two answers: here, or in DEVICE_MAY_SETTINGS with why.
 */
export const MAC_ONLY_SETTINGS: ReadonlySet<keyof AppSettings> = new Set<keyof AppSettings>([
  'autoAccept',
  'autoAcceptWaitSeconds',
  'autoAcceptSessions',
  'autoAcceptNever',
  'vault',
  'vaultLockMinutes',
  'vaultBw',
  'composio',
  'questionTool',
  'questionToolOnly',
  // A file this machine reads: a device must not point the server at one.
  'planLimitsAccountsFile',
  // Writing approved improvements into Claude Code's instructions and skills on this machine.
  'improveApply',
  // Prune batches spend the owner's usage on proposals to change those files.
  'improvePrune',
  // The master acting on sessions with no card, and keeping its own instructions with no Keep.
  'masterConfirm',
  'masterOwnRules',
  // Turns the master on by itself at set times, spending the owner's usage.
  'masterCheckIns',
  'masterCheckInTimes',
  // How every new session starts, its permission mode included (src/shared/start-options.ts).
  'startPermissionMode',
  'startEffort',
  'startAddDirs',
  // What a new session runs in: a terminal, or the Agent SDK.
  'sdkSessions',
  'startBacking',
  // Keep this Mac awake: holds this machine's idle sleep off, and on battery costs its charge.
  'keepMacAwake',
  'keepAwakeOnBattery',
  // Sessions read whole mailboxes, and Claude Code's allow rule for it is written here.
  'mailboxes',
  // A session ends or archives itself with nobody at the Mac.
  'sessionSelfControl',
  // Ask: a device may ask, held by these two.
  'askSpendUsd',
  'askSpendDayUsd',
  // A model reads each session's first prompts, with no cap of its own.
  'classifier',
  // The helper's and the master's: whether the master acts on events, and what holds both.
  'helperDailyBudgetUsd',
  'masterActs',
  'masterDailyBudgetUsd',
  'masterEventsPerHour',
  'masterEventsPerDay',
  'masterSendsPerSessionHour',
  // Work with nobody typing: wake-ups, routines, carrying on after a sleep, sessions' reminders.
  'afterSleep',
  'wakePendingPerSession',
  'wakePerSessionDay',
  'wakePerDay',
  'wakeMinMinutes',
  'wakeMaxDays',
  'wakeChainMax',
  'wakeSpendUsd',
  'scheduledSpendDayUsd',
  'scheduledAtOnce',
  'scheduledStartsPer10Min',
  'routineRunsPerDay',
  'routineMaxWorkMinutes',
  'routineSpendUsd',
  'routineScriptMinutes',
  'routineWhenReads',
  'reminderPerSessionDay',
  'reminderPerDay',
  // The improvements' reviewer: it runs by itself, at this pace, with this model, up to these.
  'improveReviewer',
  'improveModel',
  'improveBatchMin',
  'improveMaxWaitDays',
  'improveMinHours',
  'improveRunsPerWeek',
  'improveRunUsd',
  'improveBudgetWeekUsd',
  'improveRunAt',
  // Calls of the owner's connected apps.
  'composioCallsPerHour',
  'composioCallsPerDay',
]);

/**
 * The settings the helper never changes and a paired device may, each with why: none loosens a
 * check or lifts a cap. A new setting with `helper: 'never'` needs an answer here or above.
 */
export const DEVICE_MAY_SETTINGS: ReadonlyMap<keyof AppSettings, string> = new Map<
  keyof AppSettings,
  string
>([
  ['voiceInput', 'Who speaks into a device chooses where its browser turns speech into text.'],
  ['sessionEagerResume', 'Sessions that ran are resumed idle: a resume alone asks no model.'],
  ['questionWaitSeconds', 'How long a question waits for its answer in the chat.'],
  ['improvements', 'A suggestion changes nothing: the owner decides, and only the Mac applies.'],
  ['helper', 'Its switch: what it spends stays under a daily limit only the Mac changes.'],
  ['helperModel', 'Its cost stays under the same daily limit.'],
  ['master', 'Its switch, wanted when away: its limits and Master acts are the Mac’s.'],
  ['masterModel', 'Its cost stays under the master’s daily limit.'],
  ['masterMemory', 'What the master remembers: a device edits it on the Master page too.'],
  ['masterMemoryNotes', 'A note as a conversation closes, under the master’s daily limit.'],
  ['schedulerRuns', 'The stop for all scheduled work, wanted when away: its caps are the Mac’s.'],
  ['inboxMuted', 'Mute in the Inbox’s menu; the kinds that warn the owner cannot be muted.'],
  ['trashRetentionDays', 'How long things are kept; a device may empty the trash as it is.'],
  ['videoRetentionDays', 'Old videos go to the trash, where they can be restored.'],
  ['skillsTrashDays', 'How long deleted skills are kept.'],
  ['todoExpiryDays', 'When open items expire.'],
  ['helperKeepDays', 'How long the helper’s conversations are kept.'],
  ['masterKeepDays', 'How long earlier conversations are kept.'],
  ['inboxKeepDays', 'How long notifications are kept.'],
  ['usageSessionKeepDays', 'How long usage is kept.'],
  ['usageDayKeepDays', 'How long daily totals are kept.'],
]);

/**
 * The helper's and the master's tools a device's words may never run. None today: every tool of
 * theirs is session work a device may do through the pages too, and the settings tools check
 * MAC_ONLY_SETTINGS key by key. A tool that turns remote access on, pairs, or changes what runs on
 * this machine goes here.
 */
export const MAC_ONLY_TOOLS: ReadonlySet<string> = new Set<string>([]);

/**
 * Whether a request made below a Claude Code session may change a setting (settings-routes.ts), by
 * the rule `vitrine settings` has inside one: not one the helper never changes, nor one marked
 * `session: 'never'`, nor a Mac-only one.
 */
export const sessionMayChange = (def: SettingDefinition): boolean =>
  def.helper !== 'never' && def.session !== 'never' && !MAC_ONLY_SETTINGS.has(def.key);

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

function methodMatches(rule: Methods, method: string): boolean {
  const m = method.toUpperCase() === 'HEAD' ? 'GET' : method.toUpperCase();
  if (rule === 'all') return true;
  if (rule === 'writes') return !READS.has(m);
  return rule === m;
}

const compiled = new Map<string, RegExp>();

/** A rule's path as a pattern over a request's path. */
function pattern(path: string): RegExp {
  let re = compiled.get(path);
  if (!re) {
    if (path === '*') re = /^.*$/s;
    else {
      const below = path.endsWith('/*');
      const fixed = below ? path.slice(0, -2) : path;
      const body = fixed
        .split('/')
        .map((part) =>
          part.startsWith(':') ? '[^/]+' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
        )
        .join('/');
      re = new RegExp(`^${body}${below ? '/.*' : ''}$`, 's');
    }
    compiled.set(path, re);
  }
  return re;
}

/**
 * The forms a request's path may take to reach one route: as sent, percent-decoded (as Hono
 * decodes it before routing), with repeated slashes as one and without a trailing slash, and in
 * lower case. A check that refuses compares every form, so no spelling slips past it.
 */
export function pathForms(path: string): string[] {
  const forms = new Set<string>([path]);
  for (const decode of [decodeURI, decodeURIComponent]) {
    try {
      forms.add(decode(path));
    } catch {
      // Not decodable: Hono answers 400 or routes it as sent, which is already a form.
    }
  }
  for (const form of [...forms]) {
    const squeezed = form.replace(/\/{2,}/g, '/');
    const trimmed = squeezed.length > 1 ? squeezed.replace(/\/+$/, '') : squeezed;
    for (const f of [squeezed, trimmed]) {
      forms.add(f);
      forms.add(f.toLowerCase());
    }
  }
  return [...forms];
}

/** Whether a request (its method and its path as sent) reaches a Mac-only route, in any form. */
export function macOnlyRoute(method: string, path: string): boolean {
  const forms = pathForms(path);
  return MAC_ONLY.some(
    ([methods, rule]) =>
      methodMatches(methods, method) && forms.some((form) => pattern(rule).test(form)),
  );
}

/** Whether a rule answers for a route as registered (the completeness test): its own path or below. */
function covers([methods, rule]: RouteRule, method: string, path: string): boolean {
  if (!methodMatches(methods, method)) return false;
  if (rule === path) return true;
  return rule !== SHELL && rule.endsWith('/*') && path.startsWith(rule.slice(0, -1));
}

/** How the lists answer for a registered route: Mac-only, a device may, or neither (a gap). */
export function routeAnswer(method: string, path: string): 'mac-only' | 'device' | null {
  if (MAC_ONLY.some((rule) => covers(rule, method, path))) return 'mac-only';
  if (DEVICE_MAY.some((rule) => covers(rule, method, path))) return 'device';
  return null;
}
