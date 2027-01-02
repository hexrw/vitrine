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
import { atTarget } from './link/paths.ts';

type Methods = 'all' | 'writes' | 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
/** The UI's fallback route as registered: it answers for itself only, not for every route. */
const SHELL = '/*';
export type RouteRule = readonly [Methods, string];

/** Routes no remote device may use: the gate answers 403 to a paired device (check 8). */
export const MAC_ONLY: readonly RouteRule[] = [
  // Remote access itself: turning it on or off, and the pairing code (src/server/remote/). Pairing,
  // "who am I", "forget this device", and the list of the devices with Revoke are a device's
  // (DEVICE_MAY).
  ['all', '/api/remote'],
  ['all', '/api/remote/on'],
  ['all', '/api/remote/off'],
  ['all', '/api/remote/pair-code'],
  // Linking a computer, and the code by which one is let in: trust is given at the computer that
  // gives it. The list, and ending a link, are a device's (DEVICE_MAY).
  ['POST', '/api/computers'],
  ['POST', '/api/computers/code'],
  // What a linked computer asks for (docs/computers.md): by its key, never a device's cookie.
  ['all', '/api/link/*'],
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
  // Removing a worktree, making one again, a project's setup command: files on this computer.
  ['POST', '/api/worktrees/remove'],
  ['POST', '/api/worktrees/undo'],
  ['PUT', '/api/worktrees/setup'],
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
  // The restart of the session daemon, which ends every session's process here.
  ['writes', '/api/session-daemon/*'],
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
  // What the desktop app on this machine asks for its window, its menu bar item and its
  // notifications, that it sends those, the button pressed on one, and the folder it opens here.
  ['GET', '/api/desktop/status'],
  ['GET', '/api/desktop/sessions/:id/folder'],
  ['GET', '/api/desktop/login'],
  ['POST', '/api/desktop/lease'],
  ['POST', '/api/desktop/answer'],
  ['POST', '/api/desktop/notices/:id/press'],
  // A system notification is this computer's: a page here shows one, and only here it is tried.
  ['POST', '/api/notices/:id/claim'],
  ['POST', '/api/notices/test'],
  ['POST', '/api/desktop/work/claim'],
  ['POST', '/api/desktop/work/:id/outcome'],
  ['GET', '/api/desktop/actions'],
  ['POST', '/api/desktop/actions/:id/run'],
  // What a session asks this computer to do is decided at it, and so is the allow list; a device
  // reads only that something waits (GET /api/system/requests, system-routes.ts).
  ['all', '/api/system/agent/*'],
  // A session's messages to the master: `vitrine master`, a command below a session on this
  // machine only (master/talk-routes.ts). The owner reads them in the master's chat.
  ['all', '/api/master-talk/*'],
  ['POST', '/api/system/requests/:id/answer'],
  ['all', '/api/system/rules'],
  ['all', '/api/system/rules/*'],
  // The owner's saved actions: their texts, and running one here (saved-routes.ts).
  ['all', '/api/system/actions'],
  ['all', '/api/system/actions/*'],
  ['all', '/api/system/runs/*'],
  // Applying approved improvements writes Claude Code's instructions and skills here, and Undo
  // puts them back (src/server/improve/routes.ts).
  ['all', '/api/improve/apply'],
  ['all', '/api/improve/apply/*'],
  // The loop's rules read the instruction files on this machine with their sizes and costs, and
  // Prune now spends the owner's usage on a prune batch (src/server/improve/routes.ts).
  ['all', '/api/improve/rules'],
  ['all', '/api/improve/prune'],
  // A project's tickets by status: on this computer alone for now, and asking GitHub and Jira for them
  // uses the owner's logins (src/server/ticket-board-routes.ts).
  ['GET', '/api/projects/:id/tickets'],
  ['POST', '/api/projects/:id/tickets/read'],
  // Removing for good cannot be undone: archived sessions with all Vitrine holds of them, and a
  // work item (src/core/removal.ts). The preview too, so a device is never offered the step. The
  // trash's own two as well: moving an item there and putting it back stay a device's.
  ['POST', '/api/hosted-sessions/remove-preview'],
  ['POST', '/api/hosted-sessions/remove'],
  ['DELETE', '/api/work-items/:id'],
  ['DELETE', '/api/trash'],
  ['DELETE', '/api/trash/:id'],
  // What a team may spend in a day and how many sessions it runs, as the settings beside them are.
  ['PATCH', '/api/teams/:id/limits'],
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
  // The paired devices by name, and Revoke: any of them may cut another off, none may add one. With
  // the laptop stolen and nobody at the server, the phone must be able to.
  ['GET', '/api/remote/devices'],
  ['POST', '/api/remote/devices/:id/revoke'],
  // The linked computers and their sessions; ending a link, or letting one do less here (the route
  // refuses more), which only take away too.
  ['GET', '/api/computers'],
  ['GET', '/api/computers/mine'],
  ['POST', '/api/computers/:id/level'],
  ['POST', '/api/computers/:id/revoke'],
  // What a linked computer is asked from here: there as here, by these two lists (macOnlyRoute).
  ['all', '/api/at/:computer/*'],
  // Sessions: the board, a session's pages, its chat, terminal, answers, life cycle, New session.
  // Branch (POST .../:id/branch) starts a session as New session does, for a device never looser than
  // the defaults (src/server/branch.ts), and so does Start fresh (.../:id/fresh, src/server/fresh.ts). Rewind to before this (.../:id/rewind) starts none looser than it
  // ran, and .../:id/restore-files types a command: both as a prompt sent from there. Without a
  // terminal .../:id/sdk/files says which files go back and puts them back, once they were shown.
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
  // A system notification as the iPhone app shows it, and a test: a read, which takes it from nobody.
  ['GET', '/api/phone-notices/*'],
  // The helper and the master: their tools refuse the Mac-only settings and tools for a device.
  ['all', '/api/helper'],
  ['all', '/api/helper/*'],
  ['all', '/api/master'],
  ['all', '/api/master/*'],
  ['all', '/api/improve'],
  ['all', '/api/improve/*'],
  ['all', '/api/routines'],
  ['all', '/api/routines/*'],
  // Teams: their page, making one, who is in it; a message or a pause there is a prompt or a stop.
  ['GET', '/api/teams/:id'],
  ['writes', '/api/teams'],
  ['writes', '/api/teams/*'],
  // The Inbox, To do, records, items, trash, reminders, suggestions.
  ['all', '/api/inbox'],
  ['all', '/api/inbox/*'],
  ['GET', '/api/blocked'],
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
  // What this computer is and whether its person is at it (docs/machine.md): a read; the setting
  // This computer is Mac-only (below).
  ['GET', '/api/machine'],
  // How loaded this computer is, and which programs of sessions make it so: a read.
  ['GET', '/api/machine/load'],
  // Whether the session daemon waits to be restarted, and for which sessions: a read.
  ['GET', '/api/session-daemon'],
  // That a session waits for the owner's word on this computer, as To do shows it: a read.
  ['GET', '/api/system/requests'],
  // Reads: usage, days, search, storage, the user guide, icons, Skills, logins' list, the slot's configuration.
  ['all', '/api/usage'],
  ['all', '/api/usage/*'],
  ['GET', '/api/days'],
  ['GET', '/api/search'],
  ['GET', '/api/storage'],
  // A project's worktrees, their sizes and who else changes the same files: names, no content.
  ['GET', '/api/worktrees'],
  ['GET', '/api/worktrees/size'],
  ['GET', '/api/worktrees/overlaps'],
  // The same list once GitHub was asked which branches were merged: it changes nothing here.
  ['POST', '/api/worktrees/merged'],
  // Where each session stands on the map: their ids, and who started whom.
  ['GET', '/api/map'],
  // Putting them elsewhere there, which moves nothing but the picture.
  ['PUT', '/api/map/places'],
  ['POST', '/api/map/tidy'],
  // What those nearest show: the chats and screens a paired device may open anyway.
  ['GET', '/api/map/previews'],
  ['GET', '/api/map/stills'],
  ['GET', '/api/guide'],
  ['GET', '/api/guide/*'],
  ['all', '/api/icons'],
  ['all', '/api/icons/*'],
  ['GET', '/api/skills'],
  ['GET', '/api/skills/*'],
  ['GET', '/api/connections'],
  ['GET', '/api/connections/*'],
  ['GET', '/api/slot/config'],
  // Whether the never-run list's hook is in place; the list itself is a setting, Mac-only.
  ['GET', '/api/never-run'],
];

/**
 * Settings a remote device may never change (PATCH /api/settings, its reset, the helper's
 * tools): what loosens a check on what agents do, and what bounds or starts spending. Each is also
 * one the helper never changes (`helper: 'never'`), but sessionSelfControl, which the helper may
 * change for the owner at the Mac. tests/gate.test.ts holds every setting to one of two answers:
 * here, or in DEVICE_MAY_SETTINGS with why.
 */
export const MAC_ONLY_SETTINGS: ReadonlySet<keyof AppSettings> = new Set<keyof AppSettings>([
  'autoAccept',
  'autoAcceptWaitSeconds',
  'autoAcceptSessions',
  'autoAcceptNever',
  // What becomes of a prompt while nobody is there, and the commands no session runs at all.
  'declineUnanswered',
  'declineAfterMinutes',
  'declineExcept',
  'neverRun',
  'vault',
  'vaultLockMinutes',
  'vaultBw',
  'composio',
  // What every session on this machine is told when it starts.
  'instructions',
  'instructionsOutside',
  'questionTool',
  'questionToolOnly',
  // A file this machine reads: a device must not point the server at one, nor have it look for one.
  'planLimitsFindAccounts',
  'planLimitsAccountsFile',
  // Writing approved improvements into Claude Code's instructions and skills on this machine.
  'improveApply',
  // Prune batches spend the owner's usage on proposals to change those files.
  'improvePrune',
  // The monthly audit reads this machine's instruction files and spends the owner's usage.
  'promptAudit',
  // The master acting on sessions with no card, and keeping its own instructions with no Keep.
  'masterConfirm',
  'masterOwnRules',
  // Turns the master on by itself at set times, spending the owner's usage.
  'masterCheckIns',
  'masterCheckInTimes',
  // Lets every session on this machine have the master spend it.
  'masterTalk',
  // How every new session starts, its permission mode included (src/shared/start-options.ts).
  'startPermissionMode',
  'startEffort',
  'startAddDirs',
  // What a new session runs in: a terminal, or the Agent SDK.
  'sdkSessions',
  'startBacking',
  // What comes back to every new session after a compaction, for work with nobody watching.
  'longDefault',
  // What those that go on by themselves may spend, and how often (pausing them all is no such thing).
  'longDayUsd',
  'longAllDayUsd',
  'longWeekAhead',
  'longQuiet',
  'longDigestAt',
  'longNudgesPerDay',
  'longWakesPerDay',
  // What every session is told of this machine: whether a person sits at it (docs/machine.md).
  'thisComputer',
  // What every session hears of where the owner writes from (docs/sent-from.md).
  'tellSentFrom',
  // A restart of the session daemon that ends what works.
  'daemonRestartAnyway',
  // Keep this Mac awake: holds this machine's idle sleep off, and on battery costs its charge.
  'keepMacAwake',
  'keepAwakeOnBattery',
  'keepAwakeBatteryFloor',
  'keepAwakeUntil',
  'keepAwakeLong',
  // Sessions read whole mailboxes, and Claude Code's allow rule for it is written here.
  'mailboxes',
  // A session ends or archives itself with nobody at the Mac.
  'sessionSelfControl',
  // Ask: a device may ask, held by these two.
  'askSpendUsd',
  'askSpendDayUsd',
  // A model reads each session's first prompts, with no cap of its own.
  'classifier',
  // The last word on what the helper, the master, scheduled work, routines and the improvements'
  // reviewer spend: how often they run, and with which model, stays inside these.
  'helperDailyBudgetUsd',
  'masterDailyBudgetUsd',
  'wakeSpendUsd',
  'scheduledSpendDayUsd',
  'routineSpendUsd',
  'improveRunUsd',
  'improveBudgetWeekUsd',
  // What runs or acts with nobody typing: the master on events and how often it writes to one
  // session, the reviewer by itself, a prompt typed after the Mac slept, how long a session goes on
  // waking itself, and a routine's own script, which no budget holds.
  'masterActs',
  'masterSendsPerSessionHour',
  'improveReviewer',
  'afterSleep',
  'limitCarryOn',
  'planKeepFrom',
  'planKeepWeekAhead',
  'wakeChainMax',
  'routineScriptMinutes',
  // Keeps the machine from overload, as the heavy slot's configuration does.
  'scheduledAtOnce',
  'loadHoldsStarts',
  'loadStrainedPerCore',
  'loadCriticalPerCore',
  'sessionsAtOnce',
  'startedSessionsAtOnce',
  'startedSessionsEach',
  // Whether sessions make teams by themselves, what joins one, how large it gets, how much its
  // sessions write to one another, and whether that wakes one that sleeps: each message is a turn.
  'teams',
  'teamJoinStarted',
  'teamMembersMax',
  'teamMessagesDay',
  'teamWakes',
  // Calls of the owner's connected apps: nothing else holds them.
  'composioCallsPerHour',
  'composioCallsPerDay',
  // Keys the desktop app takes from every program on this computer, and where a prompt typed there goes.
  'panelShortcut',
  'captureShortcut',
  'captureTarget',
  // The notifications on this computer: which, whether with a sound, who sends them, whether one can
  // allow a command, what is read over a shoulder.
  'notifyKinds',
  'notificationSound',
  'desktopNotifications',
  'notificationAnswers',
  'notificationsHide',
  // The programs it starts here.
  'editorProgram',
  'terminalProgram',
  // What starts here by itself.
  'openAtLogin',
]);

/**
 * Every other setting: a paired device may change it, each group with why. The owner works from a
 * phone, so a setting is Mac-only for a reason, not by habit: it loosens a check on what agents
 * do, spends money, reaches secrets or mail, changes what agents do with nobody there, or changes
 * Claude Code's own files on the Mac. A new setting is named here or above (tests/gate.test.ts).
 */
const DEVICE_MAY_GROUPS: readonly (readonly [why: string, keys: readonly (keyof AppSettings)[]])[] =
  [
    [
      'Looks: how the pages and the terminal are drawn.',
      [
        'theme',
        'accent',
        'glass',
        'uiDensity',
        'textSize',
        'chatWidth',
        'reduceMotion',
        'terminalFont',
        'terminalFontName',
        'terminalFontSize',
        'terminalLineHeight',
        'terminalCursor',
        'terminalCursorBlink',
        'terminalTheme',
      ],
    ],
    ['Formats: how times and weeks are written.', ['timeFormat', 'dateFormat', 'weekStart']],
    [
      'Layout: which page opens first, what the sidebar and the lists show and in what order.',
      [
        'advancedMode',
        'startPage',
        'sidebarOrder',
        'sidebarHidden',
        'defaultView',
        'boardSort',
        'density',
        'hiddenProjects',
        'sessionsGroup',
        'sessionsOrder',
        'sessionsDensity',
        'sessionLastWords',
        'sessionStoppedEarly',
        'sessionDefaultView',
        'mapLines',
        'mapAllScreens',
        'chatHookNotes',
        'usageShowCost',
      ],
    ],
    ['How far back a terminal scrolls.', ['terminalScrollback']],
    [
      'Whoever speaks into a device chooses how its browser hears them.',
      ['voiceInput', 'voiceLanguages'],
    ],
    [
      'What the owner is told and reminded of; the kinds that warn of a device cannot be muted, nor any warning made quiet.',
      [
        'systemNotifications',
        'inboxToasts',
        'inboxMuted',
        'inboxQuiet',
        'inboxMutedSessions',
        'inboxFinishedAfterMinutes',
        'todoRemindAfterDays',
        'usageFlag',
        'usageFlagFloorUsd',
        'planLimitsWarnAt',
      ],
    ],
    [
      "The owner's own question before a costly send, asked on the device that sends.",
      ['coldSendWarn', 'coldSendAt'],
    ],
    ['Drawings of icons, fetched and checked by the server.', ['iconFetch']],
    [
      'When idle sessions are put to sleep or archived: less runs, and opening one brings it back.',
      ['sessionSleepAfterHours', 'sessionArchiveAfterDays'],
    ],
    [
      'Sessions that ran before a restart of the Mac take up where the owner left them.',
      ['sessionEagerResume', 'sessionRestartWithinHours', 'sessionContinueAfterRestart'],
    ],
    [
      'What a session the owner starts for a ticket is told first: a device may type the same.',
      ['ticketStartsWork', 'ticketStartPrompt'],
    ],
    [
      'How long a question waits for its answer in the chat, when it is told again, when an answer is late, and when a session is asked for a note on it.',
      [
        'questionWaitSeconds',
        'remindAfterMinutes',
        'remindLastHours',
        'answerLateAfterMinutes',
        'questionNoteAfterHours',
      ],
    ],
    ['Long-living sessions paused, all at once, from where the owner is.', ['longPaused']],
    [
      'When a session is told its context fills up, and where it writes its handoff.',
      [
        'compactReminders',
        'compactRemindAt',
        'compactRemindEvery',
        'compactContinue',
        'compactHandoffDir',
      ],
    ],
    ["When a session is told that the plan's limits run out.", ['planLimitsTell']],
    ["Reading the plan's limits sends Claude nothing.", ['planLimits', 'planLimitsRefresh']],
    [
      'How long things are kept; a device may empty the trash as it is.',
      [
        'trashRetentionDays',
        'videoRetentionDays',
        'skillsTrashDays',
        'todoExpiryDays',
        'helperKeepDays',
        'masterKeepDays',
        'inboxKeepDays',
        'usageSessionKeepDays',
        'usageDayKeepDays',
      ],
    ],
    [
      "Their switches, wanted when away from the Mac: what they spend and do alone is the Mac's.",
      ['helper', 'master', 'schedulerRuns'],
    ],
    [
      'Which model answers: its cost stays under a budget only the Mac changes.',
      ['helperModel', 'masterModel', 'improveModel'],
    ],
    [
      "How the helper's and the master's conversations go on, and what the master remembers.",
      ['helperQuietMinutes', 'helperAfterQuiet', 'masterMemory', 'masterMemoryNotes'],
    ],
    [
      'How often the master posts a line on events: under its daily limit, and only with Master acts on events.',
      ['masterEventsPerHour', 'masterEventsPerDay'],
    ],
    [
      "How many wake-ups sessions may set, and when they go out: under the day's spend for scheduled work.",
      [
        'wakePendingPerSession',
        'wakePerSessionDay',
        'wakePerDay',
        'wakeMinMinutes',
        'wakeMaxDays',
        'scheduledStartsPer10Min',
      ],
    ],
    [
      'How many routines run, and how long: under the spend per run and per day.',
      ['routineRunsPerDay', 'routineMaxWorkMinutes'],
    ],
    ["The owner's own words in New routine, read by the small model.", ['routineWhenReads']],
    [
      'How many reminders sessions may leave the owner: each is a line, and runs nothing.',
      ['reminderPerSessionDay', 'reminderPerDay'],
    ],
    [
      'A suggestion changes nothing: the owner decides, and only the Mac applies.',
      ['improvements'],
    ],
    [
      "When the reviewer's batches start: under its spend per batch and per week.",
      [
        'improveBatchMin',
        'improveMaxWaitDays',
        'improveMinHours',
        'improveRunsPerWeek',
        'improveRunAt',
      ],
    ],
  ];
export const DEVICE_MAY_SETTINGS: ReadonlyMap<keyof AppSettings, string> = new Map(
  DEVICE_MAY_GROUPS.flatMap(([why, keys]) => keys.map((key) => [key, why] as const)),
);

/**
 * The helper's and the master's tools a device's words may never run. None today: every tool of
 * theirs is session work a device may do through the pages too, and the settings tools check
 * MAC_ONLY_SETTINGS key by key. A tool that turns remote access on, pairs, or changes what runs on
 * this machine goes here.
 */
export const MAC_ONLY_TOOLS: ReadonlySet<string> = new Set<string>([]);

/**
 * Whether a Claude Code session may change a setting, with `vitrine settings` inside one
 * (src/cli/settings.ts); by a request it changes none (owner-table.ts). Decided from the registry
 * alone, so a new setting is answered for by its entry: not one the helper may never change (what
 * accepts prompts by itself, what bounds spending and scheduling, how sessions start, which notices
 * come in), nor one marked `session: 'never'`, nor one a paired device may not change. Nor one of
 * the person's (`of`): it is copied to every linked computer, and a session has no reach beyond its
 * own. Also while none is linked, since what stands here is copied as two are.
 */
export const sessionMayChange = (def: SettingDefinition): boolean =>
  def.of !== 'person' &&
  def.helper !== 'never' &&
  def.session !== 'never' &&
  !MAC_ONLY_SETTINGS.has(def.key);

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

/** Whether a rule names a path in this one spelling, as registered or as sent. */
export const matches = ([methods, rule]: RouteRule, method: string, path: string): boolean =>
  methodMatches(methods, method) && pattern(rule).test(path);

/** Whether a request (its method and its path as sent) reaches a route of these, in any form. */
export function reachesOne(rules: readonly RouteRule[], method: string, path: string): boolean {
  const forms = pathForms(path);
  return rules.some(
    ([methods, rule]) =>
      methodMatches(methods, method) && forms.some((form) => pattern(rule).test(form)),
  );
}

/** Whether a request reaches a Mac-only route, here or on a linked computer. */
export function macOnlyRoute(method: string, path: string): boolean {
  const there = atTarget(path);
  if (there === null) return reachesOne(MAC_ONLY, method, path);
  const { path: route } = there;
  // On the other one a device gets what these lists name for it, and nothing neither names.
  return (
    reachesOne(MAC_ONLY, method, route) ||
    !pathForms(route).every((form) =>
      DEVICE_MAY.some((rule) => rule[1] !== SHELL && matches(rule, method, form)),
    )
  );
}

/** Whether a rule answers for a route as registered (here and in owner-table.ts): its own path or below. */
export function covers([methods, rule]: RouteRule, method: string, path: string): boolean {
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
