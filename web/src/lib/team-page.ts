// A team's own page, /team/<id> (docs/teams.md): who wants a look first, what stands under each
// session's card, why one left, which sessions can still be added, and what the page's menus offer.
// Its answer (GET /api/teams/:id) has the team and its members' words; each member's state and mark
// come from the sessions list the pages hold already. Plain data in, plain data out.
import type {
  HostedSession,
  TeamCost,
  TeamLimits,
  TeamMember,
  TeamPause,
  TeamResponse,
} from '@shared/types';
import { ago } from './format';
import { ROW_MENU } from './glossary-menus';
import { TEAM, TEAM_COST, TEAM_PAGE } from './glossary-team';
import { TERMINAL } from './glossary-terminal';
import { endsOf, isArchived } from './lifecycle';
import type { MenuEntry } from './row-menu';
import { blockedWords, type TeamWorkAction, teamWork } from './team';
import { filterSessions, NO_FILTERS, sortSessions, stateOf } from './terminal-list';
import { money } from './usage-history';

/** One who is in it, with its row of the sessions list; null when the list has none for it. */
export interface TeamRow {
  member: TeamMember;
  session: HostedSession | null;
}

export type TeamSectionKey = 'waits' | 'blocked' | 'others';

export interface TeamSection {
  key: TeamSectionKey;
  label: string;
  rows: TeamRow[];
}

/**
 * Where a member stands: what waits on the owner comes before what it says itself. An archived one is
 * blocked no more, as its team's heading has it.
 */
function sectionOf({ member, session }: TeamRow): TeamSectionKey {
  if (session && isArchived(session)) return 'others';
  if (session && stateOf(session) === 'needs') return 'waits';
  return member.word === 'blocked' ? 'blocked' : 'others';
}

/** Who is in it, what wants a look first; sections with nobody in them are left out. */
export function teamSections(
  members: readonly TeamMember[],
  sessions: readonly HostedSession[],
): TeamSection[] {
  // As the open session's bar lists them: the lead first, then as the sessions stand.
  const at = new Map(sessions.map((s, i) => [s.id, i]));
  const place = (m: TeamMember) =>
    m.role === 'lead' ? -1 : (at.get(m.hostedId) ?? sessions.length);
  const rows = [...members]
    .sort((a, b) => place(a) - place(b))
    .map((member) => ({ member, session: sessions[at.get(member.hostedId) ?? -1] ?? null }));
  const of = (key: TeamSectionKey) => rows.filter((r) => sectionOf(r) === key);
  const others = of('others');
  const all: TeamSection[] = [
    { key: 'waits', label: TEAM_PAGE.waits, rows: of('waits') },
    { key: 'blocked', label: TEAM_PAGE.blocked, rows: of('blocked') },
    {
      key: 'others',
      label: others.length === rows.length ? TEAM_PAGE.members : TEAM_PAGE.others,
      rows: others,
    },
  ];
  return all.filter((s) => s.rows.length > 0);
}

/** One line under a member's card: what it is, and its words. */
export interface MemberFact {
  key: 'task' | 'says' | 'wrote';
  label: string;
  text: string;
}

/**
 * What stands under a member's card: its task, its own word on it, whose words it is named by, and
 * the start of what Claude last wrote in it. The card's second line leaves the word to these, which
 * have room for all of it (`cardSecond`).
 */
export function memberFacts(m: TeamMember): MemberFact[] {
  const facts: (MemberFact | null)[] = [
    m.task ? { key: 'task', label: TEAM_PAGE.task, text: m.task } : null,
    m.word
      ? {
          key: 'says',
          label: m.said ? TEAM.word[m.word] : TEAM_PAGE.says,
          text: m.said ?? TEAM.word[m.word],
        }
      : null,
    m.lastWords ? { key: 'wrote', label: TEAM_PAGE.lastWords, text: m.lastWords } : null,
  ];
  return facts.filter((f): f is MemberFact => f !== null);
}

/** The second line of a member's card: none where it would say what its own word says below. */
export const cardSecond = <Line extends { text: string }>(
  m: TeamMember,
  second: Line | null,
): Line | null => (second !== null && second.text === blockedWords({ team: m }) ? null : second);

/** Why one is no longer in it, and since when: "Taken out by you, 2 h ago". */
export function leftWords(m: Pick<TeamMember, 'leftWhy' | 'leftAt'>, now: number): string {
  const why = m.leftWhy ? TEAM_PAGE.left[m.leftWhy] : TEAM_PAGE.leftPlain;
  return m.leftAt ? `${why}, ${ago(m.leftAt, now)}` : why;
}

/** Who made it. */
export function madeWords(team: Pick<TeamResponse['team'], 'madeBy' | 'madeByTitle'>): string {
  if (team.madeBy === 'owner') return TEAM_PAGE.madeByOwner;
  if (team.madeBy === 'master') return TEAM_PAGE.madeByMaster;
  return TEAM_PAGE.madeBySession(team.madeByTitle);
}

/**
 * The sessions Add sessions… lists: those not in this team and not archived that have every word
 * typed, those in no team first, the last active first.
 */
export function addable(
  sessions: readonly HostedSession[],
  team: string,
  typed: string,
): HostedSession[] {
  const found = sortSessions(
    filterSessions(sessions, { ...NO_FILTERS, query: typed }).filter(
      (s) => !isArchived(s) && s.team?.id !== team,
    ),
    'active',
  );
  return [...found.filter((s) => !s.team), ...found.filter((s) => s.team)];
}

/** How many more it takes. */
export const roomIn = (data: Pick<TeamResponse, 'members' | 'most'>): number =>
  Math.max(0, data.most - data.members.length);

// ------------------------------------------------------------------- a pause

/** What stands first on a paused team's page. */
export interface PauseWords {
  title: string;
  body: string;
  /** The owner may lift it: not a pause for a used budget. */
  goesOn: boolean;
}

/** By whom, and what it means; `spent`: what it spent by itself today, where cost is shown. */
export function pauseWords(pause: TeamPause, spent: number | null): PauseWords {
  if (pause.by === 'vitrine') {
    const words = spent === null ? null : money(spent);
    return {
      title: TEAM_PAGE.pausedByBudget,
      body: TEAM_PAGE.budgetMeans(words),
      goesOn: false,
    };
  }
  const title =
    pause.by === 'owner' ? TEAM_PAGE.pausedByYou : TEAM_PAGE.pausedByLead(pause.why || null);
  return { title, body: TEAM_PAGE.pausedMeans, goesOn: true };
}

// ------------------------------------------------------------- cost and limits

export interface CostRow {
  key: 'today' | 'since' | 'share' | 'byItself';
  label: string;
  value: string;
  about?: string;
}

/** What it costs, a figure a row, all at list price; what it spent by itself against its budget. */
export function costRows(cost: TeamCost, limits: TeamLimits | undefined): CostRow[] {
  const { byItselfUsd, weekShare } = cost;
  const budget = limits?.budgetUsd ?? null;
  const percent = Math.round((weekShare ?? 0) * 100);
  const rows: (CostRow | null)[] = [
    { key: 'today', label: TEAM_COST.today, value: money(cost.todayUsd) },
    { key: 'since', label: TEAM_COST.since, value: money(cost.sinceUsd) },
    weekShare === null
      ? null
      : {
          key: 'share',
          label: TEAM_COST.share,
          value: weekShare > 0 && percent === 0 ? TEAM_COST.shareUnder : `${percent}%`,
        },
    // Nothing yet, and no budget it counts against: nothing to say.
    budget === null && byItselfUsd === 0
      ? null
      : {
          key: 'byItself',
          label: TEAM_COST.byItself,
          about: TEAM_COST.byItselfAbout,
          value:
            budget === null
              ? money(byItselfUsd)
              : TEAM_COST.ofBudget(money(byItselfUsd), budgetWords(budget)),
        },
  ];
  return rows.filter((r): r is CostRow => r !== null);
}

/** $10, $2.50. */
export const budgetWords = (usd: number): string =>
  Number.isInteger(usd) ? `$${usd.toLocaleString('en-US')}` : money(usd);

/** The most a day a budget may be (src/core/teams.ts). */
export const BUDGET_MAX = 1000;
/** How many started sessions one team's limit may name (src/core/teams.ts). */
export const RUNNING_MAX = 40;

/** What a budget begins with when it is switched on: over what was spent today, so nothing pauses. */
export const firstBudget = (spent: number): number =>
  Math.min(BUDGET_MAX, (Math.floor(spent / 10) + 1) * 10);

/** Each session that cost something, the dearest today first. */
export function memberCosts(
  cost: TeamCost,
  data: Pick<TeamResponse, 'members' | 'past'>,
): { hostedId: string; title: string; words: string }[] {
  const titles = new Map([...data.past, ...data.members].map((m) => [m.hostedId, m.title]));
  return Object.entries(cost.members)
    .filter(([hostedId, c]) => c.sinceUsd > 0 && titles.has(hostedId))
    .sort(([, a], [, b]) => b.todayUsd - a.todayUsd || b.sinceUsd - a.sinceUsd)
    .map(([hostedId, c]) => ({
      hostedId,
      title: titles.get(hostedId) ?? '',
      words: TEAM_COST.memberCost(money(c.todayUsd), money(c.sinceUsd)),
    }));
}

// ----------------------------------------------------------------- the menus

/**
 * Actions of a member's card: those of the row's menu on the Sessions list, under the same names
 * (lib/session-menu.ts), and writing to it.
 */
export type MemberAction =
  | 'open'
  | 'sessionPage'
  | 'messageMember'
  | 'giveTask'
  | 'makeLead'
  | 'leaveTeam';

/**
 * A member's menu on the team's page: where it opens, a message or a task for it where the server
 * takes them (`writes`), and its place in the team.
 */
export function memberMenu(
  { member, session }: TeamRow,
  writes = false,
): MenuEntry<MemberAction>[] {
  if (!session) return [];
  const live = !isArchived(session);
  const entries: (MenuEntry<MemberAction> | null)[] = [
    { id: 'open', label: ROW_MENU.open, group: 'open' },
    session.claudeSessionId
      ? { id: 'sessionPage', label: TERMINAL.openSessionPage, group: 'open' }
      : null,
    writes && live ? { id: 'giveTask', label: TEAM.giveTask, group: 'state' } : null,
    writes && live ? { id: 'messageMember', label: TEAM.message, group: 'state' } : null,
    member.role !== 'lead' && live
      ? { id: 'makeLead', label: TEAM.makeLead, group: 'organise' }
      : null,
    { id: 'leaveTeam', label: TEAM.takeOut, group: 'organise' },
  ];
  return entries.filter((e): e is MenuEntry<MemberAction> => e !== null);
}

/** Actions of the team's heading on the Sessions list, under the same names, and those of the page. */
export type TeamPageAction =
  | 'newInTeam'
  | 'renameTeam'
  | 'changeIcon'
  | 'endTeam'
  | TeamWorkAction
  | 'stopTeam'
  | 'archiveTeam';

/**
 * The page's own menu, which the palette lists too: writing to it, Pause or Go on, a new session, its
 * name and icon, all its sessions stopped or archived, each asking first, and the end of the team
 * itself, whose sessions stay.
 */
export function teamPageMenu(
  { paused }: Pick<TeamResponse['team'], 'paused'>,
  sessions: readonly HostedSession[],
): MenuEntry<TeamPageAction>[] {
  const { live, running } = endsOf(sessions);
  const entries: (MenuEntry<TeamPageAction> | null)[] = [
    { id: 'newInTeam', label: TEAM.newIn, group: 'open' },
    ...teamWork(paused),
    running.length > 0
      ? { id: 'stopTeam', label: TEAM.stopAll(running.length), group: 'state' }
      : null,
    { id: 'renameTeam', label: TEAM.rename, group: 'organise' },
    { id: 'changeIcon', label: ROW_MENU.changeIcon, group: 'organise' },
    live.length > 0
      ? { id: 'archiveTeam', label: TEAM.archiveAll(live.length), group: 'organise' }
      : null,
    { id: 'endTeam', label: TEAM.end, group: 'danger', note: TEAM.endNote },
  ];
  return entries.filter((e): e is MenuEntry<TeamPageAction> => e !== null);
}
