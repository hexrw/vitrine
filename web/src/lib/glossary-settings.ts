// The glossary's part for the Settings page: its own words around the settings. Each setting's
// name, description and choices come from the registry (src/shared/settings-registry.ts), so
// the command, the API and this page call a setting the same thing. Loaded only with the page.
import { SETTING_NOT_SAVED } from './glossary';

export const SETTINGS_PAGE = 'Settings';

export const SETTINGS = {
  /** Permission prompts accepted by themselves. */
  autoAcceptWarning:
    'This lets sessions act without asking you: what you choose runs after the wait unless you answer first. Questions, plans and the list below always wait for you.',
  neverBuiltIn: 'Always waits for you',
  neverBuiltInAbout:
    'Whatever you choose above, a prompt that does one of these is never accepted by itself:',
  /** The sessions whose prompts wait however long the owner is away. */
  leftWaiting: {
    none: 'None: switch it in a session’s menu.',
    remove: 'Decline its prompts too',
    removeOf: (title: string) => `Decline the prompts of “${title}” too`,
  },
  /** The never-run list's editor. */
  neverRun: {
    lines: 'Commands never run, one per line',
    hint: 'A line is a command as you would type it: rm -r ~, git push --force. Its words may stand in any order with others between them, * is any text, and a folder is that folder however it is written. git push --force is git push -f and git push origin +main too; git push --force* is also --force-with-lease. curl | sudo sh is a download run as root.',
    save: 'Save the list',
    defaults: 'Use the default list',
    saved: 'Never run: list saved',
    empty: 'Empty: sessions run every command their permission mode lets them.',
    notHooked:
      'Not in place yet: Claude Code asks Vitrine before a command only once its hook is there. Run vitrine hooks install in a terminal.',
    try: 'Try a command',
    tryPlaceholder: 'Such as sudo rm -rf ~/',
    tryNote: 'Nothing runs. It is read as in a project’s folder in your home folder.',
    caught: (line: string | null) =>
      line === null
        ? 'Refused: too long or nested too deep to be read'
        : `Refused, by the line “${line}”`,
    passes: 'Not on the list: runs as the session’s permission mode has it',
  },
  wordAdd: 'Add',
  wordAddLabel: (setting: string) => `Add to ${setting}`,
  wordPlaceholder: 'Such as deploy or .env',
  /** The master's check-in times: one time of day to add. */
  timePlaceholder: 'Such as 09:00 or 17:30',
  /** A check-in time the field cannot take. */
  timeRefused: (word: string) =>
    `“${word}” is not a time of day: write hours and minutes from 00:00 to 23:59, such as 09:00 or 17:30.`,
  /** New sessions' other folders: one absolute folder to add. */
  folderPlaceholder: 'Such as /Users/me/shared-docs',
  /** The accounts file: an example of its path, and the link to the guide's page on what it holds. */
  accountsFilePlaceholder: '/Users/me/switcher/usage.json',
  accountsFileHolds: 'What the file must hold',
  accountsFilePage: 'usage/plan-limits',
  /** A folder the field cannot take. */
  folderRefused: (word: string) => `“${word}” is not an absolute folder path: start it with /.`,
  /** A list of words already as long as it may be. */
  wordsFull: (max: number) => `At most ${max}: remove one to add another.`,
  wordRemove: (word: string) => `Remove “${word}”`,
  wordsNone: 'None yet.',
  /** Where the audio goes, for the Voice input chosen. */
  voiceWhere: {
    device:
      'Now: Vitrine’s button listens only where the browser recognises speech on this device. Elsewhere it puts you in the box for this device’s dictation, whose own settings say where that audio goes.',
    browser:
      'Now: a browser that cannot recognise speech on this device may send what you say to its maker.',
    off: 'Now: no button. This device’s dictation still works in every box.',
  },
  languagePlaceholder: 'Such as en-US',
  quietHoursPlaceholder: 'Such as 23:00-07:00',
  languageRefused: (word: string) => `“${word}” is not a language tag: write it as en or en-US.`,
  wordAdded: (word: string) => `“${word}” added`,
  wordRemoved: (word: string) => `“${word}” removed`,
  loading: 'Loading the settings',
  search: 'Search settings',
  searchLabel: 'Search the settings by name or description',
  clearSearch: 'Clear the search',
  /** The group index: the groups beside the page (a chooser at its top on a narrow screen). */
  /** The headings the groups stand under. */
  headings: {
    you: 'You',
    sessions: 'Sessions',
    'comes-in': 'What comes in',
    connections: 'Connections',
    computer: 'This computer',
  },
  /** The index's first entry: every setting that is not at its default. */
  changed: 'Changed',
  changedLabel: (n: number) => `Changed, ${n}`,
  changedAbout: 'Every setting that is not at its default, under its group.',
  changedNone: 'Every setting is at its default.',
  /** The bar in a changed setting's gutter, in words. */
  isChanged: 'Not at its default',
  /** After a description cut to one line. */
  more: 'More',
  less: 'Less',
  moreAbout: (setting: string) => `More about ${setting}`,
  lessAbout: (setting: string) => `Less about ${setting}`,
  groupsLabel: 'Groups of settings',
  /** The list of a long group's sections, under its name in the index. */
  sectionsLabel: (group: string) => `Sections of ${group}`,
  goToGroup: (group: string) => `Go to ${group}`,
  nextGroup: 'Next group',
  prevGroup: 'Previous group',
  /** Under the rows a search found in a group: its other settings too. */
  wholeGroup: 'Show the whole group',
  wholeGroupLabel: (group: string) => `Show the whole group: ${group}`,
  noMatch: (query: string) => `No setting matches “${query}”.`,
  /** Under a long group's settings in the simple mode; the sections of the others follow. */
  moreInAdvanced: 'More in Advanced mode',
  /** The groups a search finds that the simple mode leaves out; the mode's switch follows. */
  inAdvanced: (groups: readonly string[]) => `Found in Advanced mode: ${groups.join(', ')}.`,
  reset: 'Reset',
  resetTo: (value: string) => `Reset to ${value}`,
  /** The same for a setting that is a list; its items follow. */
  resetToDefaults: 'Reset to defaults',
  resetLabel: (setting: string, value: string) => `Reset ${setting} to ${value}`,
  resetAll: 'Reset all',
  resetAllLabel: (group: string) => `Reset all ${group} settings`,
  resetAllTitle: (group: string) => `Reset the ${group} settings?`,
  resetAllBody: 'These go back to their defaults, in every browser:',
  keep: 'Keep them',
  resetDone: (setting: string) => `${setting}: back to the default`,
  resetAllDone: (group: string) => `${group}: every setting back to its default`,
  saved: (setting: string, value: string) => `${setting}: ${value}`,
  notSaved: SETTING_NOT_SAVED,
  notValid: (takes: string) => `Not saved: enter ${takes}.`,
  on: 'On',
  off: 'Off',
  preview: 'Preview',
  previewRows: ['Sessions', 'To do', 'Everything'] as const,
  previewButton: 'New session',
  previewLink: 'Open the pull request',
  previewText: 'What a session showed, at the size you read it.',
  terminalPreview: 'How the terminal looks',
  sidebar: 'Sidebar',
  sidebarAbout:
    'Drag a page to a new place, or pick up its handle with Space and move it with the arrow keys. Settings always shows, at the sidebar’s foot.',
  sidebarMain: 'Pages',
  sidebarSystem: 'System',
  sidebarMove: (page: string) => `Move ${page}`,
  sidebarShow: (page: string) => `Show ${page} in the sidebar`,
  sidebarMoved: (page: string, place: number, of: number) => `${page}: place ${place} of ${of}`,
  sidebarUsual: 'the usual pages',
  groupByAbout:
    'Tickets puts every session of a ticket on one card; Sessions gives each session its own.',
  projectsAbout: 'A hidden project’s sessions stay in Vitrine; the board leaves them out.',
  projectsNone: 'No project yet.',
  showProject: (name: string) => `Show ${name} on the board`,
  projectShown: (name: string) => `${name} is on the board`,
  projectHidden: (name: string) => `${name} is hidden from the board`,
  everyProject: 'every project shown',
  sessionsCount: (n: number) => (n === 1 ? '1 session' : `${n} sessions`),
  /** The last group's last row: how to take Vitrine off this machine (README, Uninstall). */
  uninstall: 'Uninstall',
  uninstallAbout:
    'Run this in a terminal: it lists what Vitrine added to Claude Code and this machine, asks, then removes it. Your data stays unless you add --delete-data.',
} as const;

/** The sample a terminal preview shows: a prompt, a command and what it printed. */
/**
 * Keep this Mac awake (docs/remote.md, "While the Mac sleeps"): what its explanation says, the time
 * it ends and the line beside it. The machine's idle sleep, held off by Vitrine; never a session's
 * Keep awake (LIFECYCLE.keepAwake in glossary-terminal.ts), which only keeps one session from being
 * put to sleep. The settings' own names and choices come from the registry, the line's reasons from
 * src/shared/keep-awake.ts, as `vitrine doctor` says them too.
 */
export const KEEP_MAC_AWAKE = {
  off: 'Off: Vitrine does not keep the Mac awake.',
  /** Kept awake always, which the chooser over it says already; `ends`: "at 15:00". */
  always: (ends: string | null) => (ends ? `Awake now; ends ${ends}.` : 'Awake now.'),
  /** The line while its state is not read yet. */
  reading: 'Reading what it does now…',
  explain: {
    does: ['Does', 'the Mac does not go to sleep by itself, so sessions go on working.'],
    not: [
      'Does not',
      'keep the display lit, or stop the sleep of a closed lid, a low battery or heat.',
    ],
    costs: ['Costs', 'some charge and warmth. On battery it lets go unless you allow it.'],
    now: 'Now',
  },
  until: {
    none: 'No end',
    hours: (n: number) => (n === 1 ? 'For 1 hour' : `For ${n} hours`),
    time: 'Until a time…',
    timeLabel: 'Keep this Mac awake until',
    set: (when: string) => `Until ${when}`,
    ended: (when: string) => `Ended ${when}`,
  },
} as const;

/** The palette's way to it: the setting, found by the words people have for it. */
export const KEEP_MAC_AWAKE_PALETTE = {
  id: 'keep-mac-awake',
  label: 'Keep this Mac awake…',
  words: 'sleep asleep slept stay awake battery caffeinate no sleep settings',
  search: { q: 'Keep this Mac awake' },
} as const;

/** This computer's line on the Settings page: what was detected, and whether you are at it. */
export const THIS_COMPUTER = {
  detected: { own: 'Detected: your own computer.', server: 'Detected: a server.' },
  /** Before it, when the setting says which it is rather than Vitrine by itself. */
  set: {
    own: 'Set to your own computer.',
    server: 'Set to a server, so nobody is taken to sit at it.',
  },
  /** It could not be told, so it counts as your own. */
  undetected: 'Not detected, so it counts as your own computer.',
  here: 'You are here',
  near: 'You were here a moment ago',
  away: 'You are away',
  nobody: 'Nobody sits at it.',
  unknown: 'Whether you are here cannot be read.',
  lastInput: (ago: string) => `last input ${ago}`,
  lidClosed: 'the lid is closed',
  locked: 'the screen is locked',
  /** The line while it is not read yet, and when it cannot be. */
  reading: 'Reading what this computer is…',
  failed: 'What this computer is could not be read.',
} as const;

/** The field that records the shortcut of one of the app's two small windows. */
export const SHORTCUT_FIELD = {
  /** While the field has the focus. */
  recording:
    'Press the new combination. Escape keeps this one, Backspace goes back to the default.',
  /** Under the field at rest: the rule takes pairs other programs use, such as Ctrl+Shift+C. */
  free: (opens: string) =>
    `Pick a combination no other program uses: while the app runs, only ${opens} gets it.`,
  /** What each one opens, in that sentence. */
  panel: 'the panel',
  capture: 'quick capture',
  /** Keys held, and more to come. */
  held: (keys: string) => `${keys}+…`,
  refused: (why: string) => `Not saved: ${why}.`,
  reset: 'Reset',
  resetLabel: (shortcut: string) => `Reset to ${shortcut}`,
} as const;

/** In the desktop app, under Notifications from the desktop app: how the system stands to them. */
/** The palette's way to Settings, Notifications; `find` is what its search is given. */
export const NOTIFICATIONS_PALETTE = {
  label: 'Notification settings',
  words:
    'system notifications browser phone iphone app sound alerts quiet kinds test hide settings',
  find: 'Notifications',
} as const;

/** Settings, Notifications: the button that shows one, and what came of it, by the way it went. */
export const TEST_NOTICE = {
  title: 'Try it',
  about: 'Shows one now, as the session that moved last would send it, the way they come here.',
  send: 'Send a test notification',
  sending: 'Sending…',
  ways: {
    app: 'Sent to the desktop app, which shows it within a few seconds.',
    page: 'Shown by a page in this computer’s browser.',
    fallback: 'Shown by Vitrine’s server. The desktop app’s have buttons as well.',
    phone: 'Handed to the app, which shows it at once.',
    off: 'Not shown: System notifications is off.',
    'nothing-here':
      'This computer has nothing to show one with. Open the desktop app, or turn on Browser notifications.',
  },
  failed: 'Could not send it',
} as const;

/** In the iPhone app, Settings, Notifications: its own switch, and how the phone stands to them. */
export const PHONE_NOTICES = {
  title: 'Notifications in this app',
  hint: 'This phone shows them too, each with the session’s picture; a tap opens the session. They come while the app is open and for a few moments after you leave it. Once the phone has stopped the app, none do.',
  allowed: 'On: the phone lets Vitrine notify.',
  'not-asked': 'The phone asks you once whether Vitrine may notify.',
  denied: 'Off in the phone’s Settings. Turn on Vitrine there, under Notifications.',
  /** More for the search. */
  words: 'iphone ipad phone app notify banner permission',
} as const;

export const DESKTOP_NOTICES = {
  allowed: 'On: the system lets Vitrine’s app notify.',
  /** With the button beside it. */
  'not-asked': 'Not on yet. The system asks you once whether Vitrine may notify.',
  denied: 'Off in the system’s settings. Turn on Vitrine there, under Notifications.',
  none: 'The app finds no notifications to use here, so they come without it, as before.',
  turnOn: 'Turn on',
  /** While the system's question is up. */
  asking: 'The system is asking…',
} as const;

export const TERMINAL_SAMPLE = {
  prompt: '~/shop',
  command: 'bun test cart',
  pass: '✓ 12 pass',
  fail: '✗ 1 fail',
  file: 'src/cart.test.ts:48',
  waiting: 'Waiting for your answer',
} as const;
