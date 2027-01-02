// Teams on the Sessions list (docs/teams.md): the headings' keys, which team a session stands
// under and in what order, what a heading counts, where a dragged row may go, what the menus offer
// and the open session's teammates. The team's own page reads lib/team-page.ts. Plain data in,
// plain data out.
import type {
  HostedSession,
  HostedSessionsResponse,
  HostedTeam,
  TeamBrief,
  TeamMembersPut,
  TeamPause,
} from '@shared/types';
import { TEAM } from './glossary-team';
import { blockerNow } from './hosted';
import type { MarkOf } from './icons';
import { isArchived } from './lifecycle';
import type { NewSessionSeed } from './new-session';
import type { MenuEntry } from './row-menu';
import { stateOf, type TerminalGroup } from './terminal-list';

const PREFIX = 'team:';

/** The most characters of a name and a goal (src/core/teams.ts). */
export const NAME_MAX = 80;
export const GOAL_MAX = 400;

/** A team's heading among the list's keys (TerminalView.collapsed). */
export const teamKey = (id: string): string => `${PREFIX}${id}`;

/** The team a heading's key names; null for another heading's. */
export const teamOfKey = (key: string): string | null =>
  key.startsWith(PREFIX) ? key.slice(PREFIX.length) : null;

/** The teams in the owner's order. */
export const inOrder = (teams: readonly TeamBrief[]): TeamBrief[] =>
  [...teams].sort((a, b) => a.position - b.position || a.createdAt - b.createdAt);

/** What a team's heading says besides its name. */
export interface TeamHead {
  brief: TeamBrief;
  /** Its sessions the list lets through, wherever they stand. */
  shown: number;
  /** Of them, those at work now, and those that say they are blocked. */
  working: number;
  blocked: number;
}

/** A team's mark: its icon, or its name's first letter in a colour of its own. */
export const teamMark = (t: Pick<TeamBrief, 'id' | 'name' | 'icon'>): MarkOf => ({
  icon: t.icon,
  label: t.name,
  seed: t.id,
});

export const isLead = (s: Pick<HostedSession, 'team'>): boolean => s.team?.role === 'lead';

export const isBlocked = (s: Pick<HostedSession, 'team'>): boolean => s.team?.word === 'blocked';

/** The rows of one team, its lead first, the others in the list's order. */
export const leadFirst = (sessions: readonly HostedSession[]): HostedSession[] => [
  ...sessions.filter(isLead),
  ...sessions.filter((s) => !isLead(s)),
];

export const teamHead = (brief: TeamBrief, shown: readonly HostedSession[]): TeamHead => ({
  brief,
  shown: shown.length,
  working: shown.filter((s) => stateOf(s) === 'working').length,
  // By its own word to the team, or by what Vitrine knows it cannot go on without.
  blocked: shown.filter((s) => isBlocked(s) || blockerNow(s) !== null).length,
});

/**
 * How many of its sessions work, as its heading says it: in full, or short beside the words that are
 * shown with it (what is blocked, Paused); null where those say enough. Paused and blocked both leave
 * it no room beside the name.
 */
export function workingWords({ brief, shown, working, blocked }: TeamHead): string | null {
  if (brief.paused) return working > 0 && blocked === 0 ? TEAM.workingShort(working) : null;
  return blocked > 0 && working > 0 ? TEAM.workingShort(working) : TEAM.working(working, shown);
}

/** The same in one line, for a tooltip and a menu's head: "Paused, 3 of 4 working, 1 blocked". */
export const headWords = ({ brief, shown, working, blocked }: TeamHead): string => {
  const words = [
    brief.paused ? TEAM.paused : null,
    TEAM.working(working, shown),
    blocked > 0 ? TEAM.blocked(blocked) : null,
  ]
    .filter((w) => w !== null)
    .join(', ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** What a blocked member says, on its row: "Blocked: no key for the payment sandbox". */
export const blockedWords = (s: Pick<HostedSession, 'team'>): string | null =>
  isBlocked(s) ? TEAM.said(TEAM.word.blocked, s.team?.said ?? null) : null;

/** What a row's details say of its team: that it leads it, and its own word on its work. */
export function teamFacts(s: Pick<HostedSession, 'team'>): string[] {
  const { team } = s;
  if (!team) return [];
  const word = team.word ? TEAM.said(TEAM.word[team.word], team.said) : null;
  return [isLead(s) ? TEAM.leadAbout : null, word].filter((w): w is string => w !== null);
}

/**
 * What New session begins with from a team: the team, and its lead's project (the first member's
 * with no lead), where most of its work is.
 */
export function teamSeed(id: string, sessions: readonly HostedSession[]): NewSessionSeed {
  const at = leadFirst(sessions.filter((s) => s.team?.id === id)).find((s) => s.project);
  return { team: id, ...(at?.project ? { project: at.project.id } : {}) };
}

// ------------------------------------------------------------------ dragging

/** Whether a team's heading shows: then any row can be dragged onto one, in every order. */
export const hasTeamHeadings = (headings: readonly TerminalGroup[]): boolean =>
  headings.some((h) => h.team !== undefined);

/**
 * The team a drop target stands in: its heading (`loose:team:<id>`), or a row under it; null
 * elsewhere.
 */
export function teamOfTarget(headings: readonly TerminalGroup[], target: string): string | null {
  const key = target.startsWith('loose:')
    ? target.slice('loose:'.length)
    : headings.find((h) => h.team && h.sessions.some((s) => s.id === target))?.key;
  return key === undefined ? null : teamOfKey(key);
}

/**
 * What dropping `dragged` on `target` puts into a team; null when it puts nothing in one. An
 * archived one goes into none, as no menu offers it.
 */
export function dropTeam(
  headings: readonly TerminalGroup[],
  dragged: readonly string[],
  target: string,
): { team: string; sessions: string[] } | null {
  const team = teamOfTarget(headings, target);
  if (!team) return null;
  const all = headings.flatMap((h) => h.sessions);
  const sessions = dragged.filter((id) => {
    const s = all.find((x) => x.id === id);
    return s !== undefined && s.team?.id !== team && !isArchived(s);
  });
  return sessions.length > 0 ? { team, sessions } : null;
}

/** The stored filter by team, which counts for nothing once the list came without teams. */
export const teamFilter = (
  stored: string | undefined,
  list: Pick<HostedSessionsResponse, 'teams'> | undefined,
): string | undefined => (list && !list.teams ? undefined : stored);

// ----------------------------------------------------------------- the menus

/** Whether the server lets teams be written to and paused: an older one says nothing of a pause. */
export const canWrite = (t: Pick<TeamBrief, 'paused'>): boolean => t.paused !== undefined;

/** Writing to a team and holding it, on its heading's menu and its page's. */
export type TeamWorkAction = 'messageTeam' | 'pauseTeam' | 'goOnTeam';

/**
 * Its entries: none from an older server. A pause for a used budget is lifted by the next day or
 * another budget, so there it offers no Go on.
 */
export function teamWork(paused: TeamPause | null | undefined): MenuEntry<TeamWorkAction>[] {
  if (paused === undefined) return [];
  const write = { id: 'messageTeam', label: TEAM.messageTeam, group: 'state' } as const;
  if (paused?.by === 'vitrine') return [write];
  return [
    write,
    paused
      ? { id: 'goOnTeam', label: TEAM.goOn, group: 'state', note: TEAM.goOnNote }
      : { id: 'pauseTeam', label: TEAM.pauseTeam, group: 'state', note: TEAM.pauseNote },
  ];
}

/** What a row's menu (or the menu for several rows chosen) offers with teams. */
export interface TeamChoices {
  /** The teams they can go to: every one but the one they are all in. */
  to: { id: string; name: string }[];
  /** The team one session is in, by id: Open the team. */
  in: string | null;
  /** Whether one of them is in a team: Take out of team is offered. */
  inTeam: boolean;
  /** One session in a team that does not lead it: Make lead is offered. */
  canLead: boolean;
}

/** Undefined where teams are off or the server knows none: nothing is offered. */
export function teamChoices(
  sessions: readonly Pick<HostedSession, 'team'>[],
  teams: readonly TeamBrief[] | undefined,
): TeamChoices | undefined {
  if (!teams) return undefined;
  const ids = new Set(teams.map((t) => t.id));
  const mine = sessions.map((s) => (s.team && ids.has(s.team.id) ? s.team : null));
  const first = mine[0] ?? null;
  const same = mine.every((t) => t?.id === first?.id);
  const one = sessions.length === 1 ? first : null;
  return {
    to: inOrder(teams)
      .filter((t) => !(same && first?.id === t.id))
      .map((t) => ({ id: t.id, name: t.name })),
    in: one?.id ?? null,
    inTeam: mine.some((t) => t !== null),
    canLead: one !== null && one.role !== 'lead',
  };
}

/** Of `sessions`, those another team has now: adding them takes them out of it. */
export const leaving = (sessions: readonly HostedSession[], team: string | null): HostedSession[] =>
  sessions.filter((s) => s.team && s.team.id !== team);

// ------------------------------------------------- the list, before the answer

/** The list with who is in a team changed as the server will change it (api/teams.ts). */
export function withMembers<List extends Pick<HostedSessionsResponse, 'sessions' | 'teams'>>(
  list: List,
  id: string,
  { add = [], remove = [], lead }: TeamMembersPut,
): List {
  const sessions = list.sessions.map((s): HostedSession => {
    const here = s.team?.id === id ? s.team : null;
    if (here && remove.includes(s.id)) return { ...s, team: null };
    const team: HostedTeam | null =
      here ?? (add.includes(s.id) ? { id, role: 'member', word: null, said: null } : null);
    if (!team) return s;
    const role = lead === undefined ? team.role : s.id === lead ? 'lead' : 'member';
    return here && here.role === role ? s : { ...s, team: { ...team, role } };
  });
  return { ...list, sessions, teams: recount(list, sessions) };
}

/** The list once a team has ended: its heading goes, its sessions stay. */
export function withoutTeam<List extends Pick<HostedSessionsResponse, 'sessions' | 'teams'>>(
  list: List,
  id: string,
): List {
  return {
    ...list,
    sessions: list.sessions.map((s) => (s.team?.id === id ? { ...s, team: null } : s)),
    teams: list.teams?.filter((t) => t.id !== id),
  };
}

/** Each team's count and lead after its sessions moved. */
function recount(
  before: Pick<HostedSessionsResponse, 'sessions' | 'teams'>,
  after: readonly HostedSession[],
): TeamBrief[] | undefined {
  const count = (list: readonly HostedSession[], id: string) =>
    list.filter((s) => s.team?.id === id).length;
  return before.teams?.map((t) => ({
    ...t,
    members: t.members + count(after, t.id) - count(before.sessions, t.id),
    leadId: after.find((s) => s.team?.id === t.id && isLead(s))?.id ?? null,
  }));
}

/** Where sessions were, to put them back: their team's id (null: in none), who, and who led it. */
export interface WasIn {
  team: string | null;
  sessions: string[];
  lead: string | null;
}

export function wereIn(sessions: readonly HostedSession[]): WasIn[] {
  const teams = [...new Set(sessions.map((s) => s.team?.id ?? null))];
  return teams.map((team) => {
    const mine = sessions.filter((s) => (s.team?.id ?? null) === team);
    return { team, sessions: mine.map((s) => s.id), lead: mine.find(isLead)?.id ?? null };
  });
}

// --------------------------------------------------------- the open session

/** What the open session's bar says of its team, and who else is in it. */
export interface Teammates {
  brief: TeamBrief;
  /** The open session leads it. */
  lead: boolean;
  /**
   * Who is in it, the open one among them, archived ones left out; in the order of its page: who
   * waits on the owner, who is blocked, then the lead and the others.
   */
  members: HostedSession[];
}

export function teammates(
  current: HostedSession | undefined,
  sessions: readonly HostedSession[],
  teams: readonly TeamBrief[] | undefined,
): Teammates | null {
  const id = current?.team?.id;
  const brief = id ? teams?.find((t) => t.id === id) : undefined;
  if (!current || !brief) return null;
  const members = leadFirst(
    sessions.filter((s) => s.team?.id === id && (s.id === current.id || !s.archivedAt)),
  );
  const rank = (s: HostedSession) => (stateOf(s) === 'needs' ? 0 : isBlocked(s) ? 1 : 2);
  return {
    brief,
    lead: isLead(current),
    members: [0, 1, 2].flatMap((at) => members.filter((s) => rank(s) === at)),
  };
}

/** The bar's chip: "Checkout · lead". */
export const chipWords = (t: Pick<Teammates, 'brief' | 'lead'>): string =>
  t.lead ? `${t.brief.name} · ${TEAM.lead}` : t.brief.name;
