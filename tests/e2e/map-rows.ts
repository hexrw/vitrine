// Invented sessions for the map's spec (map.e2e.ts) and for looking at the map with many of them:
// as many rows as asked for, of every state, in teams and projects, with who started whom and who
// changes the same files. Answered in the page in place of the server's list, so no session runs
// for them. The same number gives the same rows each time.
import { NO_PLACES, place, type ToPlace } from '../../src/shared/map-layout.ts';
import { nodeKey, onMap, projectKeyOf, teamRegion } from '../../src/shared/map-regions.ts';
import type {
  HostedSession,
  HostedSessionsResponse,
  MapResponse,
  ProjectRef,
  TeamBrief,
} from '../../src/shared/types.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const PROJECTS =
  'shop-web,billing,search,docs-site,mobile-app,api-gateway,design-kit,warehouse,emails,status-page,reports,imports,auth,media,calendar,maps,payouts,feature-flags,audit-log,partners,chat-widget,translations,backups,infra,onboarding,analytics,cli,sdk-js,sdk-python,landing'.split(
    ',',
  );
const TEAMS = [
  'Checkout',
  'July release',
  'Search quality',
  'Mobile rewrite',
  'Accessibility pass',
  'Database move',
];
const WORK =
  'Move the totals into one function,Tax rates for July,Flaky upload test,Release notes,Dark theme for the table,Retry failed webhooks,Fonts on the landing page,Split the orders query,Rename the settings keys,Empty basket screen,Coupon rounds by a cent,Login link expires early,Index for the slow search,Invoice as a PDF,Keyboard focus in the menu,Clean up old migrations,Rate limit per key,Import from a spreadsheet,Photo crop on upload,Timezone in the calendar,Spanish wording,Cache headers for images,Audit the permissions,Error page with an id,Weekly report by email'.split(
    ',',
  );
const PROMPTS = [
  'Look at how it is done now, write a test that fails, then change as little as you can. Tell me before you touch the database.',
  'The report came from support this morning; the steps are in the ticket.',
  'Keep the old way working for one release and say in the changelog what changed.',
  'Only the page, not the service behind it. Show me a picture of it at two widths when you are done.',
];
const ASKS = [
  'permission to run the migration on the test store',
  'an answer: keep the old endpoint for one release?',
  'permission to install a package',
  'an answer: which headline goes first?',
];

/** A number from 0 to 1 that looks random and is always the same for `n`. */
const dice = (n: number): number => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};
const pick = <T>(from: readonly T[], n: number): T => {
  const one = from[Math.floor(dice(n) * from.length)];
  if (one === undefined) throw new Error('nothing to pick from');
  return one;
};
const idOf = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
const claudeOf = (i: number) => `c0ffee00-0000-4000-8000-${String(i).padStart(12, '0')}`;

export interface MapRows {
  list: HostedSessionsResponse;
  map: MapResponse;
}

export function mapRows(count: number, now = Date.now()): MapRows {
  const projectCount = Math.min(PROJECTS.length, Math.max(3, Math.round(count / 8)));
  const projects = PROJECTS.slice(0, projectCount).map(
    (name): ProjectRef => ({
      id: `project-${name}`,
      name,
      forge: 'github',
      forgeHost: 'github.com',
      repoPath: `example/${name}`,
    }),
  );
  const teamCount = Math.min(TEAMS.length, Math.max(1, Math.round(count / 40)));
  const teamOf = (i: number): { at: number; lead: boolean } | null => {
    // The first few sessions are in teams, five each.
    const at = Math.floor(i / 5);
    return at < teamCount ? { at, lead: i % 5 === 0 } : null;
  };
  const starters: Record<string, string> = {};
  const sessions = Array.from({ length: count }, (_, i): HostedSession => {
    const roll = dice(i + 1);
    const project = projects[Math.floor(projectCount * dice(i + 500) ** 1.8)] ?? projects[0];
    const team = teamOf(i);
    const at = now - Math.round(dice(i + 900) ** 3 * 20 * HOUR) - MINUTE;
    const running = roll < 0.8;
    const status = roll < 0.06 ? 'waiting' : roll < 0.32 ? 'busy' : 'idle';
    if (i > 40 && i % 9 === 0) starters[idOf(i)] = idOf(i - 7);
    const other = i % 47 === 12 ? i + 3 : i % 47 === 15 ? i - 3 : null;
    const title = `${pick(WORK, i + 40)}${i >= WORK.length ? ` ${i}` : ''}`;
    return {
      id: idOf(i),
      title,
      cwd: `/srv/work/${project?.name}`,
      claudeSessionId: claudeOf(i),
      backing: 'terminal',
      state: running ? 'running' : 'sleeping',
      position: i,
      origin: 'new',
      originRef: null,
      pid: running ? 10_000 + i : null,
      exitCode: null,
      cols: 120,
      rows: 40,
      createdAt: at - 6 * HOUR - i,
      updatedAt: at,
      startedAt: at - 6 * HOUR,
      exitedAt: running ? null : at,
      lastAttachedAt: null,
      status: running ? status : null,
      waitingFor: running && status === 'waiting' ? pick(ASKS, i) : null,
      viewers: 0,
      project: project ?? null,
      claudeTitle: title,
      firstPrompt: `${title}. ${pick(PROMPTS, i + 7)}`,
      tickets: i % 4 === 0 ? [`PRJ-${100 + (i % 60)}`] : [],
      pullRequest: null,
      activeAt: at,
      statusAt: running ? at : null,
      liveElsewhere: false,
      sleptAt: running ? null : at,
      sleptWhy: running ? null : 'idle',
      archivedAt: null,
      overlaps:
        other !== null && other >= 0 && other < count
          ? [{ session: { id: claudeOf(other), title: null }, files: ['src/cart.ts'], count: 1 }]
          : null,
      team: team
        ? { id: `team-${team.at}`, role: team.lead ? 'lead' : 'member', word: null, said: null }
        : null,
    };
  });
  const teams = TEAMS.slice(0, teamCount).map(
    (name, at): TeamBrief => ({
      id: `team-${at}`,
      name,
      goal: null,
      icon: null,
      madeBy: 'owner',
      leadId: idOf(at * 5),
      members: sessions.filter((s) => s.team?.id === `team-${at}`).length,
      position: at,
      createdAt: now - 20 * HOUR,
      paused: at === 2 ? { at: now - HOUR, by: 'owner', why: null } : null,
    }),
  );
  const wanted = sessions
    .filter((s) => onMap(s, false, now))
    .map(
      (s): ToPlace => ({
        key: nodeKey(s.id),
        region: s.team ? teamRegion(s.team.id) : projectKeyOf(s.project?.id, s.cwd),
        ...(s.team?.role === 'lead' ? { lead: true } : {}),
        since: s.createdAt,
      }),
    );
  const { regions, nodes } = place(NO_PLACES, wanted);
  return {
    list: {
      sessions,
      daemon: true,
      groups: [],
      teams,
      readMarks: { sessions: {}, since: now, home: null },
    },
    map: { places: { regions, nodes }, starters },
  };
}
