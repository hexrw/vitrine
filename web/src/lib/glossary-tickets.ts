// Ticket sources and connections, in words: the New session dialog's Ticket field (where its list
// comes from), the project page's Ticket sources section and Settings' Connections.
// Loaded only with those, never with the board.

export const TICKET_SOURCES = {
  /** The project page's section, and the link to it from the Ticket field. */
  title: 'Ticket sources',
  about:
    'Where this project’s tickets come from: for its tickets board and for New session’s Ticket field.',
  github: 'GitHub',
  gitlab: 'GitLab',
  jira: 'Jira',
  githubAbout: 'Issues and pull requests of the repository.',
  gitlabAbout: 'Issues of the repository.',
  jiraAbout: 'Issues of a Jira project, or of a JQL filter.',
  /** The three choices of each source. */
  automatic: 'Automatic',
  on: 'On',
  off: 'Off',
  site: 'Site',
  /** GitHub's own boards: which one gives the tickets board its columns. */
  githubProject: 'GitHub Project',
  githubProjectAbout:
    'The tickets board takes its columns from this Project’s Status. Automatic uses the one linked to the repository if there is exactly one; otherwise columns are worked out from sessions and pull requests.',
  githubProjectUnread:
    'Those linked to the repository are listed here once the tickets board has read them.',
  /** Automatic as a choice, with what it takes: the one linked, or none of several. */
  automaticProject: (titles: readonly string[]) =>
    titles.length === 0
      ? 'Automatic'
      : `Automatic (${titles.length === 1 ? titles[0] : `none of ${titles.length}`})`,
  issuesOnly: 'Issues only',
  projectOption: (title: string, name: string) => `${title} (${name})`,
  byAddress: 'Another, by its address',
  projectAddress: 'Address of the GitHub Project',
  projectAddressHint: 'https://github.com/orgs/example/projects/4',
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
  connectGitHub: 'Connect GitHub',
  connectGitLab: 'Connect GitLab',
  unreadable: 'The ticket sources could not be read',
  /** The line under each source, from what the server answered for the settings as saved. */
  searching: (mode: string, label: string, account: string | null) =>
    `${mode}: searching ${label}${account ? ` as ${account}` : ''}`,
  notSearching: (mode: string, name: string, reason: string) =>
    `${mode}: not searching ${name}, because ${reason}`,
  offLine: (name: string) => `Off: not searching ${name}.`,
  /** A connected site in the Site list, with the account it reads as. */
  siteOption: (host: string, account: string | null) => (account ? `${host} (${account})` : host),
  keyChoice: (key: string) => `Use ${key}`,
  howTitle: 'How this works',
  how: [
    'A Jira site is connected once, in Settings, Connections: its address, your account’s email and an API token. A GitHub login is set up there too, or comes from gh.',
    'Each project then picks which site and project key to search, or a JQL filter.',
    'Left on Automatic, GitHub or GitLab is searched when the project’s repository is there, and Jira when a site is connected and the keys of the project’s tickets suggest a project key.',
    'New session’s Ticket field then searches these sources as you type, besides the tickets the project’s sessions named.',
  ],
} as const;

/** Settings' Connections: every GitHub, GitLab and Jira login Vitrine reads. */
export const CONNECTIONS = {
  title: 'Connections',
  about:
    'The GitHub, GitLab and Jira logins Vitrine reads, wherever each comes from. A login added here is kept on this machine, readable by you only, and its token is never shown again.',
  provider: { github: 'GitHub', gitlab: 'GitLab', jira: 'Jira' },
  add: { github: 'Add GitHub', gitlab: 'Add GitLab', jira: 'Add a Jira site' },
  /** The palette's entry that opens the row with its Add buttons. */
  addOne: 'Add a connection',
  none: 'No login yet. Add one, or set one in the environment.',
  fromGh: 'The machine’s GitHub login (gh)',
  fromGlab: 'The machine’s GitLab login (glab)',
  fromHere: 'Added here',
  fromEnv: (names: string) => `The environment: ${names}`,
  fromFile: (names: string) => `secrets.env: ${names}`,
  as: (account: string) => `As ${account}`,
  notTested: 'Not tested yet',
  usedBy: 'Used by',
  usedByNone: 'No project uses it yet.',
  test: 'Test',
  testing: 'Testing',
  edit: 'Edit',
  remove: 'Remove',
  move: 'Move into Vitrine',
  moving: 'Moving',
  /** A login copied into Vitrine that the environment still holds. */
  copied: (names: string) =>
    `Kept in Vitrine too, but the environment still wins until you delete ${names}.`,
  deleteEnv: (names: string) =>
    `${names} from the server’s environment (its shell profile or service)`,
  deleteFile: (names: string) => `the lines ${names} from secrets.env`,
  moved: (what: string) =>
    `Copied into Vitrine. Now delete ${what}: until then the environment wins.`,
  removeAsk: (host: string, projects: string) =>
    projects
      ? `Remove ${host}? ${projects} will stop searching it.`
      : `Remove ${host}? No project uses it.`,
  removed: (host: string) => `${host} removed`,
  works: (account: string) => `It works: the provider knows this login as ${account}.`,
  saved: (host: string) => `${host} connected`,
  save: 'Save',
  saving: 'Saving',
  cancel: 'Cancel',
  token: 'Token',
  apiToken: 'API token',
  tokenHint: 'Paste the token',
  tokenKept: 'Leave empty to keep the token saved',
  host: 'Host',
  site: 'Site address',
  email: 'Account email',
  emailHint: 'me@example.com',
  /** Where each provider's token is made, and what it must be allowed to read. */
  tokenAbout: {
    github:
      'Make a fine-grained token with read access to the repositories’ issues, pull requests and metadata, and to the organization’s Projects for their columns (a classic token: repo and read:project). Leave Host empty for github.com.',
    gitlab: 'Make a personal access token with the read_api scope.',
    jira: 'Make an API token for your Atlassian account: it reads what that account can read.',
  },
  tokenPage: {
    github: 'Make a token on GitHub',
    gitlab: 'Make a token on GitLab',
    jira: 'Make an API token',
  },
  unreadable: 'The connections could not be read',
} as const;
