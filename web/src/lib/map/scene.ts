// The map as it is drawn: every session that is on it with its place, its mark and its state, the
// regions they stand in, and the lines between them. Made from the answers the page holds anyway,
// the sessions' list and the linked computers', and from the places the server keeps
// (GET /api/map). Plain data in, plain data out. docs/map.md.
import { markLook } from '@shared/icons';
import {
  boundsOf,
  type MapPlaces,
  nodeRect,
  place,
  REGION_PAD,
  type Rect,
  type RegionPlace,
  regionRect,
  type ToPlace,
} from '@shared/map-layout';
import {
  computerRegion,
  linkedNodeKey,
  linkedOnMap,
  nodeKey,
  onMap,
  teamRegion,
} from '@shared/map-regions';
import type {
  ComputersResponse,
  HostedSession,
  HostedSessionsResponse,
  LongMark,
  MapResponse,
  TeamBrief,
} from '@shared/types';
import { type ComputerRow, computerLabel, lastSeenOf, rowsOf } from '../computers';
import { MAP } from '../glossary-map';
import { blockerNow, hostedLook, hostedTitle } from '../hosted';
import { type MarkOf, projectMark } from '../icons';
import { rowFailed } from '../session-row';
import { sessionMark } from '../session-tint';
import type { Shape } from '../state-shape';
import { isBlocked, isLead, teamMark } from '../team';
import { activeAtOf, projectKey, projectLabel, type StateKey, stateOf } from '../terminal-list';
import type { MapLine, Relation } from './lines';
import type { Spot } from './view';

/** A session on the map: where it stands, whose it is and how it does. */
export interface MapNode extends Spot {
  /** The region it stands in (MapRegion.key). */
  region: string;
  title: string;
  mark: MarkOf;
  /** Its mark's colour, a name of the icon palette. */
  color: string;
  shape: Shape;
  /** Its state in a word. */
  word: string;
  /** It waits for the person. */
  waits: boolean;
  /** It says that it is blocked. */
  blocked: boolean;
  /** Nothing of it runs: drawn faint. */
  faint: boolean;
  /** The lead of its team. */
  lead: boolean;
  /** It is long-living (docs/long-living.md); of a linked computer's only that is known. */
  long: LongMark | true | null;
  /** Its project, where its region does not say it: in a team's, a computer's. */
  project: string | null;
  /** When it last did something. */
  at: number;
  /** What a search looks in, in small letters. */
  words: string;
  /** This computer's session; or the row of a linked one's. */
  session: HostedSession | null;
  linked: ComputerRow | null;
}

export type RegionKind = 'team' | 'project' | 'computer';

/** A team, a project or a linked computer: a field of the map with its sessions in it. */
export interface MapRegion extends Spot {
  kind: RegionKind;
  name: string;
  mark: MarkOf;
  color: string;
  /** Its sessions on the map, and those of them that wait for the person. */
  count: number;
  waits: number;
  paused: boolean;
  /** When a linked computer that cannot be reached was last seen. */
  lastSeenAt: number | null;
  /** Where all screens show: its head's height and the space beside its tiles, on the map. */
  head?: number;
  pad?: number;
}

export interface Scene {
  /** As one reads the map: region by region, in each its cells row by row. */
  regions: MapRegion[];
  nodes: MapNode[];
  node: ReadonlyMap<string, MapNode>;
  region: ReadonlyMap<string, MapRegion>;
  /** The lines of the kinds that can be on for the whole map (linesOf has one session's own). */
  lines: MapLine[];
  /** The cells behind them, and the regions whole: what arranging works on (arrange.ts). */
  places: MapPlaces;
  bounds: Rect | null;
  /** How many work, and how many wait for the person. */
  working: number;
  waiting: number;
}

const SHAPE: Record<StateKey, Shape> = {
  needs: 'waiting',
  working: 'working',
  idle: 'idle',
  elsewhere: 'elsewhere',
  sleeping: 'asleep',
};

const colorOf = (mark: MarkOf): string => markLook(mark.icon, mark.label, mark.seed).color;

const lower = (words: readonly (string | null | undefined)[]): string =>
  words.filter(Boolean).join(' ').toLowerCase();

type Unplaced = Omit<MapNode, 'rect'> & { since: number };

function hostedNode(s: HostedSession, team: TeamBrief | undefined, now: number): Unplaced {
  const state = stateOf(s);
  const look = hostedLook(s);
  const title = hostedTitle(s);
  const mark = sessionMark(s, title);
  const project = projectLabel(s);
  return {
    key: nodeKey(s.id),
    region: s.team ? teamRegion(s.team.id) : projectKey(s),
    title,
    mark,
    color: colorOf(mark),
    shape: blockerNow(s) ? 'blocked' : rowFailed(s, now) ? 'failed' : SHAPE[state],
    word: look.label,
    waits: state === 'needs',
    blocked: isBlocked(s),
    faint: state === 'sleeping',
    lead: isLead(s),
    long: s.long ?? null,
    project: s.team ? project : null,
    at: activeAtOf(s),
    words: lower([title, project, team?.name, ...(s.tickets ?? [])]),
    session: s,
    linked: null,
    since: s.createdAt,
  };
}

function linkedNode(row: ComputerRow): Unplaced {
  // While its computer cannot be reached it is as it was last known: it asks and works for nobody.
  const away = row.lastSeenAt !== null;
  const asleep = away || row.state === 'sleeping' || row.state === 'ended';
  const mark: MarkOf = { icon: null, label: row.title, seed: row.id };
  const waits = row.needsYou && !away;
  const { project, ticket, branch } = row.session;
  return {
    key: linkedNodeKey(row.computerId, row.session.key),
    region: computerRegion(row.computerId),
    title: row.title,
    mark,
    color: colorOf(mark),
    shape: waits ? 'waiting' : asleep ? 'asleep' : row.state === 'idle' ? 'idle' : 'working',
    word: row.stateWord,
    waits,
    blocked: false,
    faint: asleep && !waits,
    lead: false,
    long: row.session.long ?? null,
    project,
    at: row.updatedAt,
    words: lower([row.title, project, row.computer, ticket, branch]),
    session: null,
    linked: row,
    // As the server has it (src/core/map/places.ts): with its last change here, two new ones changed
    // places once the server's came.
    since: 0,
  };
}

export interface SceneFrom {
  list: HostedSessionsResponse | undefined;
  computers: ComputersResponse | undefined;
  map: MapResponse | undefined;
  now: number;
}

/**
 * The whole map. A session the server has given no place yet stands where it will be put: the
 * layout's sum is the same on both sides, and the places come with the next answer.
 */
export function sceneOf({ list, computers, map, now }: SceneFrom): Scene {
  const teams = new Map((list?.teams ?? []).map((t) => [t.id, t]));
  const here = (list?.sessions ?? [])
    .filter((s) => onMap(s, s.liveElsewhere === true, now))
    .map((s) => hostedNode(s, s.team ? teams.get(s.team.id) : undefined, now));
  const linked = (computers?.computers ?? []).flatMap((c) =>
    rowsOf(c, computers as ComputersResponse)
      .filter((row) => linkedOnMap(row.session, now))
      .map(linkedNode),
  );
  const all = new Map([...here, ...linked].map((n) => [n.key, n]));
  const wanted = [...all.values()].map(
    (n): ToPlace => ({
      key: n.key,
      region: n.region,
      since: n.since,
      ...(n.lead ? { lead: true } : {}),
    }),
  );
  const placed = place(map?.places ?? { regions: [], nodes: [] }, wanted);

  const places = new Map(placed.regions.map((r) => [r.key, r]));
  const nodes: MapNode[] = [];
  for (const at of placed.nodes) {
    const region = places.get(at.region);
    const found = all.get(at.key);
    if (!region || !found) continue;
    const { since: _, ...node } = found;
    nodes.push({ ...node, rect: nodeRect(region, at) });
  }
  const byRegion = new Map<string, MapNode[]>();
  for (const n of nodes) {
    const list = byRegion.get(n.region);
    if (list) list.push(n);
    else byRegion.set(n.region, [n]);
  }
  const regions = placed.regions
    // One a person put there waits for its next session, unseen.
    .filter((r) => byRegion.has(r.key))
    .map((r): MapRegion => {
      const inside = byRegion.get(r.key) ?? [];
      return {
        key: r.key,
        rect: shownRect(r, inside),
        ...headOf(r.key, inside, teams, computers),
        count: inside.length,
        waits: inside.filter((n) => n.waits).length,
      };
    })
    .sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
  const order = new Map(regions.map((r, i) => [r.key, i]));
  nodes.sort(
    (a, b) =>
      (order.get(a.region) ?? 0) - (order.get(b.region) ?? 0) ||
      a.rect.y - b.rect.y ||
      a.rect.x - b.rect.x,
  );
  const node = new Map(nodes.map((n) => [n.key, n]));
  return {
    regions,
    nodes,
    node,
    region: new Map(regions.map((r) => [r.key, r])),
    places: { regions: placed.regions, nodes: placed.nodes },
    lines: [...startedLines(node, map?.starters ?? {}), ...fileLines(nodes)],
    bounds: boundsOf(regions.map((r) => r.rect)),
    working: nodes.filter((n) => n.shape === 'working').length,
    waiting: nodes.filter((n) => n.waits).length,
  };
}

/** A region as far down as its sessions stand: the rows kept free for more stay the map's ground. */
function shownRect(region: RegionPlace, inside: readonly MapNode[]): Rect {
  const rect = regionRect(region);
  const last = Math.max(...inside.map((n) => n.rect.y + n.rect.h));
  return { ...rect, h: last + REGION_PAD - rect.y };
}

/** What a region's head says of it. */
function headOf(
  key: string,
  inside: readonly MapNode[],
  teams: ReadonlyMap<string, TeamBrief>,
  computers: ComputersResponse | undefined,
): Pick<MapRegion, 'kind' | 'name' | 'mark' | 'color' | 'paused' | 'lastSeenAt'> {
  const named = (kind: RegionKind, mark: MarkOf, rest: Partial<MapRegion> = {}) => ({
    kind,
    name: mark.label,
    mark,
    color: colorOf(mark),
    paused: false,
    lastSeenAt: null,
    ...rest,
  });
  if (key.startsWith('t:')) {
    const team = teams.get(key.slice(2));
    const mark = team ? teamMark(team) : { icon: null, label: MAP.region.team, seed: key.slice(2) };
    return named('team', mark, { paused: !!team?.paused });
  }
  if (key.startsWith('c:')) {
    const computer = computers?.computers.find((c) => computerRegion(c.id) === key);
    const label = computer && computers ? computerLabel(computer, computers) : MAP.region.computer;
    return named(
      'computer',
      { icon: null, label, seed: key },
      { lastSeenAt: computer ? lastSeenOf(computer) : null },
    );
  }
  const first = inside.find((n) => n.session)?.session;
  const name = first ? projectLabel(first) : key.slice(2);
  return named('project', projectMark({ name, icon: first?.project?.icon ?? null }));
}

const lineOf = (kind: Relation, from: MapNode, to: MapNode, says?: string): MapLine => ({
  kind,
  from: from.key,
  to: to.key,
  at: Math.max(from.at, to.at),
  waits: from.waits || to.waits,
  ...(says ? { says } : {}),
});

/** Who started whom. A lead and those of its own team need no line: their region says it. */
function startedLines(
  node: ReadonlyMap<string, MapNode>,
  starters: Readonly<Record<string, string>>,
): MapLine[] {
  const lines: MapLine[] = [];
  for (const [child, starter] of Object.entries(starters)) {
    const [from, to] = [node.get(nodeKey(starter)), node.get(nodeKey(child))];
    if (!from || !to || from === to || (from.lead && from.region === to.region)) continue;
    lines.push(lineOf('started', from, to));
  }
  return lines;
}

const claudeIds = (nodes: readonly MapNode[]): Map<string, MapNode> =>
  new Map(
    nodes.flatMap((n) => (n.session?.claudeSessionId ? [[n.session.claudeSessionId, n]] : [])),
  );

/** Who changes the same files: once for the two of them. */
function fileLines(nodes: readonly MapNode[]): MapLine[] {
  const byClaude = claudeIds(nodes);
  const found = new Map<string, MapLine>();
  for (const a of nodes) {
    for (const overlap of a.session?.overlaps ?? []) {
      const b = byClaude.get(overlap.session.id);
      if (!b || a === b) continue;
      const pair = a.key < b.key ? `${a.key} ${b.key}` : `${b.key} ${a.key}`;
      if (found.has(pair)) continue;
      found.set(pair, lineOf('files', a, b, MAP.files(overlap.files, overlap.count)));
    }
  }
  return [...found.values()];
}

/** So many sessions in one folder say something of each other; more is a project's own folder. */
const FEW_IN_A_FOLDER = 4;

/**
 * Every line of one session: those of the whole map, and which session it was branched from or was
 * branched from it, who has the same ticket, and who works in the same folder while that is a few.
 */
export function linesOf(scene: Scene, key: string): MapLine[] {
  const me = scene.node.get(key);
  const own = scene.lines.filter((l) => l.from === key || l.to === key);
  const mine = me?.session;
  if (!me || !mine) return own;
  const parent = mine.parentId ?? null;
  const tickets = new Set(mine.tickets ?? []);
  const few = scene.nodes.filter((n) => n.session?.cwd === mine.cwd).length <= FEW_IN_A_FOLDER;
  for (const other of scene.nodes) {
    const s = other.session;
    if (!s || other === me) continue;
    if (parent && s.claudeSessionId === parent) own.push(lineOf('branch', other, me));
    else if (s.parentId && s.parentId === mine.claudeSessionId) {
      own.push(lineOf('branch', me, other));
    }
    const ticket = s.tickets?.find((t) => tickets.has(t));
    if (ticket) own.push(lineOf('ticket', me, other, ticket));
    // Within a project's own region it says what the region says.
    const told = other.region === me.region && scene.region.get(me.region)?.kind === 'project';
    if (few && !told && s.cwd === mine.cwd) own.push(lineOf('folder', me, other));
  }
  return own;
}

/** What a session's lines say, in words, for whoever does not see them. */
export function relationsInWords(
  scene: Scene,
  key: string,
  lines: readonly MapLine[] = scene.lines,
): string[] {
  const words: string[] = [];
  for (const line of lines) {
    if (line.from !== key && line.to !== key) continue;
    const other = scene.node.get(line.from === key ? line.to : line.from);
    if (!other) continue;
    words.push(MAP.relation(line.kind, line.from === key, other.title, line.says));
  }
  return words;
}

/** Those whose title, team, project, computer or ticket holds every word typed; null: no search. */
export function found(nodes: readonly MapNode[], typed: string): MapNode[] | null {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  const hits = nodes.filter((n) => words.every((w) => n.words.includes(w)));
  // The title typed whole, then those that begin so, then those that hold its first word, then the
  // rest; those that wait first.
  const whole = words.join(' ');
  const first = words[0] as string;
  const rank = (n: MapNode) => {
    const title = n.title.toLowerCase();
    if (title === whole) return 0;
    return title.startsWith(whole)
      ? 1
      : title.startsWith(first)
        ? 2
        : title.includes(first)
          ? 3
          : 4;
  };
  return hits.sort((a, b) => rank(a) - rank(b) || Number(b.waits) - Number(a.waits));
}

/** The next that waits for the person, in the Sessions list's order: who waits longest first. */
export function nextWaiting(nodes: readonly MapNode[], from: string | null): MapNode | null {
  const round = nodes.filter((n) => n.waits).sort((a, b) => a.at - b.at);
  return round[round.findIndex((n) => n.key === from) + 1] ?? round[0] ?? null;
}

/**
 * The region that stands somewhere else than before since it was full and had to go where there was
 * room; null when none is. One a person put there did not, and several at once were laid out anew.
 */
export function regionMoved(
  before: MapPlaces | undefined,
  after: MapPlaces | undefined,
): string | null {
  if (!before || !after) return null;
  const was = new Map(before.regions.map((r) => [r.key, r]));
  const moved = after.regions.filter((r) => {
    const old = was.get(r.key);
    if (!old || r.by === 'person' || (old.x === r.x && old.y === r.y)) return false;
    return r.cols * r.rows > old.cols * old.rows;
  });
  return moved.length === 1 ? (moved[0]?.key ?? null) : null;
}
