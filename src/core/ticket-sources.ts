// Where the New session dialog's Ticket field searches for a project, and what its tickets board
// reads (docs/tickets-board.md): GitHub or GitLab, Jira, both or none.
// What the owner set is one row of project_ticket_sources; a project without one, or a field left
// null, follows the automatic default:
//   GitHub  on when the project's repository is on GitHub (its origin remote); the board then shows
//           the GitHub Project chosen, else the one linked to the repository (github-project.ts);
//   GitLab  on when the repository is there;
//   Jira    on when a Jira site is connected and a project key is known: the one set, else the
//           prefix most of the keys its sessions name share (PRJ for PRJ-12, PRJ-40), leaving out
//           Linear's and the prefix that stands for the repository's own issues
//           (projects.issue_key_prefix: WEB-12 is issue #12).
// The site is the one set, else the one its Jira keys' links name when that site is connected,
// else the first connected. Nothing here talks to a provider: it says what will be searched and,
// when something is missing, why not, in words a person can act on.
import { eq } from 'drizzle-orm';
import type {
  GitHubProjectRef,
  ProjectTicketSourcesResponse,
  TicketSourceSettings,
  TicketSourceState,
} from '../shared/types.ts';
import { listWorkItems } from './browse.ts';
import { lastCheck } from './connections.ts';
import type { Db } from './db.ts';
import { keyPrefix, ticketKey } from './forge.ts';
import type { JiraCredential } from './providers/credentials.ts';
import { projectChoice } from './providers/github-project.ts';
import * as t from './schema.ts';
import { boardFacts, lastReads } from './tickets/keep.ts';

export const AUTOMATIC: TicketSourceSettings = {
  github: null,
  jira: null,
  jiraSite: null,
  jiraProject: null,
  jiraJql: null,
  githubProject: null,
  gitlab: null,
};

/** A Jira project key as Jira allows it: a letter, then letters, digits or underscores. */
const PROJECT_KEY = /^[A-Z][A-Z0-9_]{0,9}$/;

const bool = (v: number | null) => (v === null ? null : v !== 0);

/** What the owner set for the project; every field null when nothing was. */
export function storedSources(db: Db, projectId: string): TicketSourceSettings {
  const row = db
    .select()
    .from(t.projectTicketSources)
    .where(eq(t.projectTicketSources.projectId, projectId))
    .get();
  if (!row) return { ...AUTOMATIC };
  return {
    github: bool(row.github),
    jira: bool(row.jira),
    jiraSite: row.jiraSite,
    jiraProject: row.jiraProject,
    jiraJql: row.jiraJql,
    githubProject: row.githubProject,
    gitlab: bool(row.gitlab),
  };
}

/**
 * The settings from a request's body, checked; why not when a value is not one. `stored`: what is
 * set now, for what a page from before a field does not send.
 */
export function parseSources(
  body: Record<string, unknown>,
  stored: TicketSourceSettings = AUTOMATIC,
): TicketSourceSettings | string {
  const flag = (key: string): boolean | null | undefined => {
    const v = body[key];
    return v === null || v === undefined ? null : typeof v === 'boolean' ? v : undefined;
  };
  const text = (key: string, max: number): string | null | undefined => {
    const v = body[key];
    if (v === null || v === undefined) return null;
    if (typeof v !== 'string') return undefined;
    const s = v.trim();
    return s === '' ? null : s.length > max ? undefined : s;
  };
  const github = flag('github');
  const jira = flag('jira');
  if (github === undefined || jira === undefined) return 'github and jira are true, false or null.';
  const gitlab = 'gitlab' in body ? flag('gitlab') : (stored.gitlab ?? null);
  if (gitlab === undefined) return 'gitlab is true, false or null.';
  const typed =
    'githubProject' in body ? text('githubProject', 300) : (stored.githubProject ?? null);
  const githubProject = typed && projectChoice(typed);
  if (typed === undefined || (typed !== null && githubProject === null)) {
    return 'A GitHub Project is its address (https://github.com/orgs/example/projects/4) or its owner and number (example/4).';
  }
  const site = text('jiraSite', 253);
  if (site === undefined) return 'jiraSite is a host name.';
  const jiraSite = site?.toLowerCase() ?? null;
  const project = text('jiraProject', 10);
  if (project === undefined || (project !== null && !PROJECT_KEY.test(project.toUpperCase()))) {
    return 'A Jira project key is a letter, then up to nine letters, digits or underscores (PRJ).';
  }
  const jiraJql = text('jiraJql', 1000);
  if (jiraJql === undefined) return 'The JQL filter has at most 1,000 characters.';
  return {
    github,
    jira,
    jiraSite,
    jiraProject: project?.toUpperCase() ?? null,
    jiraJql,
    githubProject,
    gitlab,
  };
}

export function saveSources(db: Db, projectId: string, settings: TicketSourceSettings): void {
  const num = (v: boolean | null) => (v === null ? null : v ? 1 : 0);
  const row = {
    github: num(settings.github),
    jira: num(settings.jira),
    jiraSite: settings.jiraSite,
    jiraProject: settings.jiraProject,
    jiraJql: settings.jiraJql,
    githubProject: settings.githubProject ?? null,
    gitlab: num(settings.gitlab ?? null),
    updatedAt: Date.now(),
  };
  db.insert(t.projectTicketSources)
    .values({ projectId, ...row })
    .onConflictDoUpdate({ target: t.projectTicketSources.projectId, set: row })
    .run();
}

/**
 * The Jira project key the project's tickets suggest, and the Jira host their links name: the
 * prefix most of its key-style tickets share, not Linear's and not the repository's own issues'.
 */
export function suggestedJira(
  db: Db,
  project: { id: string; issueKeyPrefix: string | null },
): { key: string | null; host: string | null } {
  const counts = new Map<string, { n: number; hosts: Map<string, number> }>();
  for (const item of listWorkItems(db, { projectId: project.id })) {
    if (item.tracker !== 'jira' && item.tracker !== 'unknown' && item.tracker !== 'other') continue;
    const key = ticketKey(item.key);
    if (!key) continue;
    const prefix = keyPrefix(key);
    if (prefix === project.issueKeyPrefix) continue;
    const entry = counts.get(prefix) ?? { n: 0, hosts: new Map<string, number>() };
    entry.n++;
    if (item.tracker === 'jira' && item.host) {
      entry.hosts.set(item.host, (entry.hosts.get(item.host) ?? 0) + 1);
    }
    counts.set(prefix, entry);
  }
  let best: [string, { n: number; hosts: Map<string, number> }] | null = null;
  for (const entry of counts) if (!best || entry[1].n > best[1].n) best = entry;
  if (!best) return { key: null, host: null };
  const host = [...best[1].hosts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  return { key: best[0], host };
}

/** The GitHub Projects linked to its repository, as the board's last reading found them. */
const linkedProjects = (db: Db, projectId: string): GitHubProjectRef[] =>
  boardFacts(lastReads(db, projectId).get('github'))?.linked ?? [];

/** What the dialog searches for a project, as the search layer needs it. */
export interface SourcePlan {
  github: {
    on: boolean;
    host: string | null;
    repo: string | null;
    /** The GitHub Project the board shows: owner/number, `issues` for none, null automatic. */
    project: string | null;
  };
  gitlab: { on: boolean; host: string | null; repo: string | null };
  jira: {
    on: boolean;
    site: JiraCredential | null;
    project: string | null;
    jql: string | null;
  };
  view: ProjectTicketSourcesResponse;
}

/** The login of the repository's host as the project page needs it: whether there is one, and who. */
export interface ForgeLoginKnown {
  found: boolean;
  account: string | null;
}

/** The account a Jira site reads as: the one it was added with, else the last Test's. */
const jiraAccount = (site: JiraCredential) =>
  site.account ?? lastCheck('jira', site.host)?.account ?? null;

/**
 * The project's sources: as set, else by default; null when there is no such project. `login`
 * says whether the repository's host has one (the project's page asks; the search finds out when it
 * searches): when it has none, GitHub or GitLab is not searched and the page offers to connect it.
 */
export function sourcePlan(
  db: Db,
  projectId: string,
  sites: readonly JiraCredential[],
  login?: ForgeLoginKnown | null,
): SourcePlan | null {
  const project = db.select().from(t.projects).where(eq(t.projects.id, projectId)).get();
  if (!project) return null;
  const settings = storedSources(db, projectId);
  const repo = project.forge === 'github' && project.repoPath ? project.repoPath : null;
  const host = repo ? (project.forgeHost ?? 'github.com') : null;
  const suggested = suggestedJira(db, project);

  const githubOn = settings.github ?? repo !== null;
  const noLogin = repo !== null && login?.found === false;
  const github_: TicketSourceState = {
    source: 'github',
    on: githubOn && repo !== null && !noLogin,
    set: settings.github !== null,
    label: repo ? (host === 'github.com' ? `${repo} on GitHub` : `${repo} on ${host}`) : null,
    problem: repo
      ? noLogin
        ? `GitHub is not logged in on this machine for ${host}: connect it in Settings, Connections.`
        : null
      : project.forge && project.forge !== 'github'
        ? `Its repository is not on GitHub (${project.forgeHost ?? project.forge}).`
        : 'Its folder has no GitHub remote (origin).',
    account: login?.account ?? null,
    reason: repo
      ? noLogin
        ? `no GitHub login is set up for ${host}`
        : null
      : project.forge && project.forge !== 'github'
        ? `its repository is not on GitHub (${project.forgeHost ?? project.forge})`
        : 'its folder has no GitHub remote (origin)',
    connect: noLogin ? 'github' : null,
  };

  const lab = project.forge === 'gitlab' && project.repoPath ? project.repoPath : null;
  const labHost = lab ? (project.forgeHost ?? 'gitlab.com') : null;
  const labNoLogin = lab !== null && login?.found === false;
  const gitlab: TicketSourceState | null = lab
    ? {
        source: 'gitlab',
        on: (settings.gitlab ?? true) && !labNoLogin,
        set: (settings.gitlab ?? null) !== null,
        label: labHost === 'gitlab.com' ? `${lab} on GitLab` : `${lab} on ${labHost}`,
        problem: labNoLogin
          ? `GitLab is not logged in on this machine for ${labHost}: connect it in Settings, Connections.`
          : null,
        account: login?.account ?? null,
        reason: labNoLogin ? `no GitLab login is set up for ${labHost}` : null,
        connect: labNoLogin ? 'gitlab' : null,
      }
    : null;

  const hostsSuggested = [
    ...sites.filter((s) => s.host === suggested.host),
    ...sites.filter((s) => s.host !== suggested.host),
  ].map((s) => s.host);
  const site =
    (settings.jiraSite ? sites.find((s) => s.host === settings.jiraSite) : undefined) ??
    (settings.jiraSite ? undefined : sites.find((s) => s.host === hostsSuggested[0]));
  const key = settings.jiraProject ?? suggested.key;
  const jql = settings.jiraJql;
  const jiraOn = settings.jira ?? (sites.length > 0 && (key !== null || jql !== null));
  const jiraProblem =
    sites.length === 0
      ? 'No Jira site is connected: connect one in Settings, Connections.'
      : settings.jiraSite && !site
        ? `${settings.jiraSite} is not connected any more: connect it in Settings, or choose another site.`
        : !key && !jql
          ? settings.jira
            ? null
            : 'No Jira project key is known for it: set one in its Ticket sources.'
          : null;
  const scope = jql ? 'a JQL filter' : key ? key : 'every project';
  const jira: TicketSourceState = {
    source: 'jira',
    on: jiraOn && site !== undefined,
    set: settings.jira !== null,
    label: site ? `${scope} on ${site.host}` : null,
    problem: jiraProblem,
    account: site ? jiraAccount(site) : null,
    reason:
      sites.length === 0
        ? 'no Jira site is connected'
        : settings.jiraSite && !site
          ? `${settings.jiraSite} is not connected any more`
          : !key && !jql && !settings.jira
            ? 'no Jira project key is known for it'
            : null,
    connect: sites.length === 0 || (settings.jiraSite && !site) ? 'jira' : null,
  };

  return {
    github: { on: github_.on, host, repo, project: settings.githubProject ?? null },
    gitlab: { on: gitlab?.on ?? false, host: labHost, repo: lab },
    jira: { on: jira.on, site: site ?? null, project: key, jql },
    view: {
      settings,
      // GitLab last, and only where it can be read: older pages take the first two by their place.
      sources: gitlab ? [github_, jira, gitlab] : [github_, jira],
      suggested: {
        githubRepo: repo,
        jiraProject: suggested.key,
        jiraSites: hostsSuggested,
        jiraSiteNamed: suggested.host,
        githubHost: host,
        gitlabHost: labHost,
        githubProjects: repo ? linkedProjects(db, projectId) : [],
      },
      sites: hostsSuggested.map((h) => {
        const s = sites.find((x) => x.host === h);
        return { host: h, account: s ? jiraAccount(s) : null };
      }),
    },
  };
}
