// Ticket sources and the Jira connection, in words: the New session dialog's Ticket field (where
// its list comes from), the project page's Ticket sources section and Settings' Jira connection.
// Loaded only with those, never with the board.

export const TICKET_SOURCES = {
  /** The project page's section, and the link to it from the Ticket field. */
  title: 'Ticket sources',
  about:
    'Where New session’s Ticket field searches for this project, besides the tickets its sessions named.',
  github: 'GitHub',
  jira: 'Jira',
  githubAbout: 'Issues and pull requests of the repository.',
  jiraAbout: 'Issues of a Jira project, or of a JQL filter.',
  /** The three choices of each source. */
  automatic: 'Automatic',
  on: 'On',
  off: 'Off',
  /** What Automatic means for each source, said beside the choice. */
  githubAuto: (on: boolean) =>
    on ? 'On: its repository is on GitHub.' : 'Off: its repository is not on GitHub.',
  jiraAuto: (on: boolean) =>
    on
      ? 'On: a Jira site is connected and a project key is known.'
      : 'Off until a Jira site is connected and a project key is known.',
  site: 'Site',
  projectKey: 'Project key',
  projectKeyHint: (suggested: string | null) =>
    suggested ? `${suggested}, from the keys its sessions named` : 'PRJ',
  jql: 'JQL filter',
  jqlHint: 'project = PRJ AND labels = web',
  jqlAbout: 'Searched instead of the project key when set.',
  save: 'Save',
  saving: 'Saving',
  saved: 'Ticket sources saved',
  notSaved: 'The ticket sources were not saved',
  /** What New session's Ticket field searches with the settings shown. */
  searches: 'The Ticket field searches',
  searchesNothing: 'The Ticket field lists only the tickets its sessions named.',
  connectJira: 'Connect a Jira site',
  unreadable: 'The ticket sources could not be read',
} as const;

export const JIRA_CONNECTION = {
  title: 'Jira',
  about:
    'A Jira Cloud site’s address, your account’s email and an API token. The token is kept on this machine, readable by you only, and is never shown again.',
  site: 'Site address',
  siteHint: 'example.atlassian.net',
  email: 'Account email',
  emailHint: 'me@example.com',
  token: 'API token',
  tokenHint: 'Paste the token',
  tokenKept: 'Leave empty to keep the token saved',
  makeToken: 'Make an API token',
  test: 'Test connection',
  testing: 'Testing',
  save: 'Save',
  saving: 'Saving',
  remove: 'Remove',
  removeAsk: (host: string) =>
    `Remove ${host}? Vitrine stops reading its tickets until it is connected again.`,
  removed: (host: string) => `${host} removed`,
  works: (account: string) => `Connected: Jira knows this login as ${account}.`,
  saved: (host: string) => `${host} connected`,
  connected: (account: string | null) => (account ? `Connected as ${account}` : 'Connected'),
  /** Where a site's login comes from, when not from here (one from here can be removed here). */
  from: (source: 'env' | 'file' | 'settings') =>
    source === 'env'
      ? "From the server's environment: change it there."
      : source === 'file'
        ? 'From secrets.env: change it there.'
        : '',
  none: 'No Jira site is connected.',
  another: 'Connect another site',
  change: 'Change',
  cancel: 'Cancel',
  unreadable: 'The Jira sites could not be read',
} as const;
