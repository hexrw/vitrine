// The glossary's part for the Settings page: its own words around the settings. Each setting's
// name, description and choices come from the registry (src/shared/settings-registry.ts), so
// the command, the API and this page call a setting the same thing. Loaded only with the page.

export const SETTINGS_PAGE = 'Settings';

export const SETTINGS = {
  /** Permission prompts accepted by themselves. */
  autoAcceptWarning:
    'This lets sessions act without asking you: what you choose runs after the wait unless you answer first. Questions, plans and the list below always wait for you.',
  neverBuiltIn: 'Always waits for you',
  neverBuiltInAbout:
    'Whatever you choose above, a prompt that does one of these is never accepted by itself:',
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
  /** A folder the field cannot take. */
  folderRefused: (word: string) => `“${word}” is not an absolute folder path: start it with /.`,
  /** A list of words already as long as it may be. */
  wordsFull: (max: number) => `At most ${max}: remove one to add another.`,
  wordRemove: (word: string) => `Remove “${word}”`,
  wordsNone: 'None yet.',
  wordAdded: (word: string) => `“${word}” added`,
  wordRemoved: (word: string) => `“${word}” removed`,
  lead: 'Saved for every browser that opens this Vitrine; a change shows in every open tab.',
  loading: 'Loading the settings',
  search: 'Search settings',
  searchLabel: 'Search the settings by name or description',
  clearSearch: 'Clear the search',
  /** The group index: the groups beside the page (a chooser at its top on a narrow screen). */
  groups: 'Groups',
  groupsLabel: 'Groups of settings',
  goToGroup: (group: string) => `Go to ${group}`,
  nextGroup: 'Next group',
  prevGroup: 'Previous group',
  noMatch: (query: string) => `No setting matches “${query}”.`,
  reset: 'Reset',
  resetTo: (value: string) => `Reset to ${value}`,
  resetLabel: (setting: string, value: string) => `Reset ${setting} to ${value}`,
  resetAll: 'Reset all',
  resetAllLabel: (group: string) => `Reset all ${group} settings`,
  resetAllTitle: (group: string) => `Reset the ${group} settings?`,
  resetAllBody: 'These go back to their defaults, in every browser:',
  keep: 'Keep them',
  resetDone: (setting: string) => `${setting}: back to the default`,
  resetAllDone: (group: string) => `${group}: every setting back to its default`,
  saved: (setting: string, value: string) => `${setting}: ${value}`,
  notSaved: 'Could not save the setting',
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
export const TERMINAL_SAMPLE = {
  prompt: '~/shop',
  command: 'bun test cart',
  pass: '✓ 12 pass',
  fail: '✗ 1 fail',
  file: 'src/cart.test.ts:48',
  waiting: 'Waiting for your answer',
} as const;
