// Composio's entry in Settings (docs/composio.md), in words: its key, region, Test and Remove.
// The setting's own name, and the group's description (what leaves this Mac and what Composio
// keeps), come from src/shared/settings-registry.ts; Test, Save, Remove and Cancel are the
// Connections' words (glossary-tickets.ts). Loaded with the Settings page and the palette.

export const COMPOSIO = {
  title: 'Composio',
  /** While the setting is off. */
  off: 'Composio is off. Turn it on above to add its key and test it.',
  offKept: 'A key is kept. Turn Composio on to test it, or remove it.',
  key: 'Project API key',
  keyPlaceholder: 'Paste the key',
  keyKept: 'Leave empty to keep the key',
  keyAbout:
    'A project API key: Settings → Project Settings → API Keys on Composio’s dashboard. A user key (uak_…) is refused: it reaches every project of the organisation.',
  keyPage: 'Composio’s dashboard',
  keyPageUrl: 'https://dashboard.composio.dev',
  /** Where the key is kept, and why not in the vault. */
  keptWhere:
    'Kept on this Mac in connections.json, readable by you only, never shown again and never handed to a session. Not in the vault: every call needs it, and the vault locks.',
  userKey: 'That is a Composio user key (uak_…). Make a project API key instead.',
  region: 'Region',
  regions: { us: 'US', eu: 'EU (Frankfurt)' },
  regionAbout: 'The region the key was made in: a key works only in its own region.',
  /** The kept key, in one line. */
  kept: (region: string, user: string, hint: string) =>
    `${region} region · acts as user ${user} · key ${hint}`,
  as: (who: string) => `Answered as ${who}`,
  works: (who: string) => `Works: Composio answered as ${who}.`,
  lastFailed: (problem: string) => `Last test failed: ${problem}`,
  notTested: 'Not tested since it was added',
  saved: 'Composio key saved.',
  removed: 'Composio key removed.',
  change: 'Change key',
  removeAsk:
    'Vitrine forgets the key and stops using Composio. Apps connected at Composio stay there: remove them on Composio’s dashboard.',
  unreadable: 'The Composio login could not be read.',
} as const;

/** Composio's apps (docs/composio.md, "Apps"): the list under the key, Connect an app and each row. */
export const COMPOSIO_APPS = {
  title: 'Apps',
  about:
    'Apps connected through Composio, each with the projects whose sessions may use it and whether it may only read. Sessions cannot use them yet.',
  connect: 'Connect an app',
  connectWords: 'composio app connect add gmail outlook calendar slack notion sign in',
  none: 'No app is connected yet.',
  unreadable: 'The apps could not be read.',
  listProblem: (why: string) =>
    `Composio’s list could not be read, so these are as last seen: ${why}`,
  /** The catalogue's search, in Connect an app. */
  search: 'Search Composio’s apps',
  searching: 'Searching…',
  noMatch: 'No app matches.',
  ownConnection: 'Vitrine’s own connection',
  pickAbout:
    'Choosing an app opens Composio’s sign-in page in a new tab, then the app’s own. Come back here when it is done.',
  alias: 'Name for this account (optional)',
  aliasAbout: 'Tells two accounts of one app apart, such as work and personal.',
  /** The reserved tab, while Composio is asked for the link. */
  tabTitle: 'Opening Composio…',
  tabText: 'Opening Composio’s sign-in page…',
  waiting: (name: string) => `Waiting for the sign-in to ${name} to finish in the other tab…`,
  openPage: 'Open the sign-in page',
  blocked: 'The browser did not open a tab. Open the sign-in page with the button.',
  connected: (name: string) =>
    `${name} is connected: read only, for all projects. Change either in its row.`,
  stopped: (name: string, why: string) => `${name} is not connected. ${why}`,
  tryAgain: 'Try again',
  done: 'Done',
  /** A row. */
  states: {
    pending: 'Signing in',
    active: 'Connected',
    failed: 'Sign-in failed',
    expired: 'Expired',
    inactive: 'Turned off',
    gone: 'Gone from Composio',
    removing: 'Removal not finished',
  },
  stateAbout: {
    pending: 'The sign-in is open in another tab.',
    active: 'Ready.',
    failed: 'Reconnect to sign in again.',
    expired: 'Reconnect to sign in again.',
    inactive: 'Turned off at Composio.',
    gone: 'Composio no longer has this account: Remove forgets it here.',
    removing: 'Remove again to finish.',
  },
  allProjects: 'All projects',
  someProjects: (names: readonly string[]) => names.join(', '),
  noProjects: 'No project',
  modes: { read: 'Read only', all: 'All tools' },
  modeAbout: {
    read: 'Only the app’s tools that read: no sending, deleting or changing settings.',
    all: 'Every tool of the app, sending and deleting too.',
  },
  outside: 'Connected outside Vitrine: offered to no session.',
  otherUser: 'Another Composio user’s account: shown only.',
  /** The row's actions: its menu, its buttons and their dialogs. */
  actions: { reconnect: 'Reconnect', scope: 'Scope…', mode: 'Mode…', remove: 'Remove…' },
  removeAgain: 'Remove again',
  removingNow: 'Removing…',
  reconnectWhileRemoving: 'Its removal has not finished: remove it first.',
  scopeTitle: (name: string) => `Projects that may use ${name}`,
  scopeAbout:
    'All projects is like the vault’s Global; some projects means only those projects’ sessions.',
  scopeAll: 'All projects',
  scopeSome: 'Some projects',
  scopePick: 'Choose at least one project.',
  noProjectsKnown: 'No project is known yet.',
  modeTitle: (name: string) => `What ${name} may do`,
  allWarning:
    'All tools lets a session in its scope send, delete and change settings through this account. A session that reads a hostile page or mail could be led to do so.',
  save: 'Save',
  saved: 'Saved.',
  removeTitle: (name: string) => `Remove ${name}?`,
  removeAsk: (name: string) =>
    `Vitrine asks Composio to revoke ${name}’s access at the app, then to delete the account at Composio, then forgets its scope and mode. Composio warns that deleting alone does not always revoke the access: check the app’s own list of connected apps too.`,
  providerPage: (provider: string) => `${provider}’s list of connected apps`,
  removed: (name: string) => `${name} removed.`,
  removedRevoked: (name: string) => `${name} removed; its access was revoked at the app.`,
  notRemoved: 'The removal did not finish',
} as const;
