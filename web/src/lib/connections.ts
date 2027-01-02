// The logic behind Settings' Connections and the project page's Ticket sources, in words: where a
// login comes from, who it is, what removing it stops, what to delete after Move into Vitrine,
// the line under each ticket source, and the settings after connecting a site from the project.
// No DOM: tested in connections.test.ts.
import type {
  Connection,
  ConnectionProvider,
  ConnectionVariable,
  GitHubProjectRef,
  TicketSourceSettings,
  TicketSourceState,
} from '@shared/types';
import { CONNECTIONS, TICKET_SOURCES } from './glossary-tickets';
import type { SettingsSearch } from './route-search';

/** The providers Connections adds with its form; Composio has its own entry (composio-entry.tsx). */
export type LoginProvider = Exclude<ConnectionProvider, 'composio'>;

export type LoginConnection = Connection & { provider: LoginProvider };

/** A login of the Connections list itself: every one but Composio's. */
export const isLoginConnection = (c: Connection): c is LoginConnection => c.provider !== 'composio';

/** What people call Settings' Connections besides what it shows, for the Settings search. */
export const CONNECTIONS_WORDS = `${CONNECTIONS.title} GitHub GitLab Jira atlassian token api login environment secrets.env ${CONNECTIONS.move}`;

/** A palette entry of Settings' Connections: its name, the words it is found by, its address. */
export interface ConnectionsEntry {
  id: string;
  label: string;
  words: string;
  /** The Settings page's address it opens: searched to the row; Add's opens its Add buttons. */
  search: SettingsSearch & { q: string };
}

/** The palette's entries for Settings' Connections (docs/web.md, "Where an action lives"). */
export const CONNECTIONS_PALETTE = {
  open: {
    id: 'connections',
    label: CONNECTIONS.title,
    words: 'GitHub GitLab Jira atlassian token login logins accounts credentials settings',
    search: { q: CONNECTIONS.title },
  },
  add: {
    id: 'connection-add',
    label: CONNECTIONS.addOne,
    words: `GitHub GitLab Jira atlassian site token login new ${CONNECTIONS.title}`,
    search: { q: CONNECTIONS.title, open: 'connection' },
  },
} as const satisfies Record<string, ConnectionsEntry>;

/** Names joined as people write them: a, b and c. */
export function joined(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** Where a login comes from, in plain words, naming the variables. */
export function whereFrom(c: Pick<Connection, 'source' | 'variables'>): string {
  const names = joined(c.variables.map((v) => v.name));
  switch (c.source) {
    case 'gh':
      return CONNECTIONS.fromGh;
    case 'glab':
      return CONNECTIONS.fromGlab;
    case 'settings':
      return CONNECTIONS.fromHere;
    case 'env':
      return CONNECTIONS.fromEnv(names);
    case 'file':
      return CONNECTIONS.fromFile(names);
  }
}

/** Who the login is: the account the provider reported, why the last test failed, or untested. */
export function whoItIs(c: Pick<Connection, 'account' | 'problem'>): {
  text: string;
  failed: boolean;
} {
  if (c.problem) return { text: c.problem, failed: true };
  return { text: c.account ? CONNECTIONS.as(c.account) : CONNECTIONS.notTested, failed: false };
}

/** What to delete after Move into Vitrine, by name and place. */
export function toDelete(variables: readonly ConnectionVariable[]): string {
  const env = variables.filter((v) => v.where === 'env').map((v) => v.name);
  const file = variables.filter((v) => v.where === 'file').map((v) => v.name);
  return joined([
    ...(env.length ? [CONNECTIONS.deleteEnv(joined(env))] : []),
    ...(file.length ? [CONNECTIONS.deleteFile(joined(file))] : []),
  ]);
}

/** The question Remove asks: which projects stop searching. */
export function removeQuestion(c: Pick<Connection, 'host' | 'projects'>): string {
  return CONNECTIONS.removeAsk(c.host, joined(c.projects.map((p) => p.name)));
}

/** The provider's page where its token is made. */
export function tokenPage(provider: ConnectionProvider, host: string): string {
  const h = host.trim().toLowerCase();
  if (provider === 'jira') return 'https://id.atlassian.com/manage-profile/security/api-tokens';
  if (provider === 'gitlab')
    return `https://${h || 'gitlab.com'}/-/user_settings/personal_access_tokens`;
  return !h || h === 'github.com'
    ? 'https://github.com/settings/personal-access-tokens/new'
    : `https://${h}/settings/tokens`;
}

/** The host a save answered with: a Jira site's, or a GitHub or GitLab connection's. */
export function savedHost(answer: { site: { host: string } } | { connection: { host: string } }) {
  return 'site' in answer ? answer.site.host : answer.connection.host;
}

/**
 * The sources worth a word: where the repository is on GitLab, GitHub has nothing to read and its
 * reason why not says only that.
 */
export const sourcesThere = (sources: readonly TicketSourceState[]): TicketSourceState[] =>
  sources.some((s) => s.source === 'gitlab')
    ? sources.filter((s) => s.source !== 'github')
    : [...sources];

/** The line under a ticket source, from the server's answer for the settings as saved. */
export function sourceLine(state: TicketSourceState, settings: TicketSourceSettings): string {
  const name = TICKET_SOURCES[state.source];
  const set = settings[state.source];
  if (set === false) return TICKET_SOURCES.offLine(name);
  const mode = set === true ? TICKET_SOURCES.on : TICKET_SOURCES.automatic;
  if (state.on && state.label) {
    return TICKET_SOURCES.searching(mode, state.label, state.account ?? null);
  }
  const reason = state.reason ?? state.problem?.replace(/\.$/, '') ?? 'it has nothing to search';
  return TICKET_SOURCES.notSearching(mode, name, reason);
}

/** Of the GitHub Project's choices: none set, none wanted, and one typed in by its address. */
export const PROJECT_AUTO = 'auto';
export const PROJECT_ISSUES = 'issues';
export const PROJECT_ADDRESS = 'address';

/**
 * What a project's GitHub Project can be: those linked to its repository by their titles, and the
 * one that is set, whose value is then as it was set.
 */
export function projectChoices(
  set: string | null,
  linked: readonly GitHubProjectRef[],
): { value: string; label: string }[] {
  const same = (a: string, b: string | null) => a.toLowerCase() === b?.toLowerCase();
  const known = linked.map(({ owner, number, title }) => {
    const name = `${owner}/${number}`;
    return {
      value: set && same(name, set) ? set : name,
      label: TICKET_SOURCES.projectOption(title, name),
    };
  });
  const other = set && set !== PROJECT_ISSUES && !known.some((c) => c.value === set);
  return [
    { value: PROJECT_AUTO, label: TICKET_SOURCES.automaticProject(linked.map((p) => p.title)) },
    { value: PROJECT_ISSUES, label: TICKET_SOURCES.issuesOnly },
    ...known,
    ...(other ? [{ value: set, label: set }] : []),
    { value: PROJECT_ADDRESS, label: TICKET_SOURCES.byAddress },
  ];
}

/**
 * GitHub switched in Ticket sources. Off takes the field of the GitHub Project away: when no address
 * was given in it yet, the one that is set stays, and nothing is being typed any more.
 */
export function switchGitHub(
  draft: TicketSourceSettings,
  on: boolean | null,
  saved: TicketSourceSettings,
  byAddress: boolean,
): { draft: TicketSourceSettings; byAddress: boolean } {
  return on === false && byAddress && !draft.githubProject
    ? { draft: { ...draft, github: on, githubProject: saved.githubProject }, byAddress: false }
    : { draft: { ...draft, github: on }, byAddress };
}

/**
 * The project's settings once a Jira site was connected from its page: that site, the suggested
 * project key unless one is set, and Jira on when it was off. Saved only when the owner presses
 * Save.
 */
export function afterConnect(
  draft: TicketSourceSettings,
  host: string,
  suggestedKey: string | null,
): TicketSourceSettings {
  return {
    ...draft,
    jira: draft.jira === false ? true : draft.jira,
    jiraSite: host,
    jiraProject: draft.jiraProject ?? suggestedKey,
  };
}
