// Which tab of a browser holds which event stream (docs/web.md, "Many tabs, few connections"). Over
// plain HTTP a browser opens six connections to one address for all of its tabs together, and an
// event stream takes one for as long as it is open: with six open, every other request waits for
// good, a reload too. So the tabs share their streams: each is held once, by one tab, and never
// more than MOST_STREAMS in all. Pure: lib/shared-streams.ts acts on it.

/** The live updates: every page listens to them. */
export const EVENTS = '/api/events';

/** The streams a browser holds at most, whatever its tabs show: two of its six stay free. */
export const MOST_STREAMS = 4;

/** What one tab listens to. */
export interface TabNeeds {
  readonly tab: string;
  readonly visible: boolean;
  readonly paths: readonly string[];
}

/** One stream and the tab that holds it. `shared`: another tab listens to it too. */
export interface Hold {
  readonly path: string;
  readonly tab: string;
  readonly shared: boolean;
}

export interface StreamPlan {
  readonly holds: readonly Hold[];
  /** More chats are in sight than there is room for: they take turns, one `round` after another. */
  readonly turns: boolean;
}

interface PlanOptions {
  /** The tab that leads: it holds the live updates, hidden or not. */
  readonly leader?: string | null;
  /** Who holds what now: a stream stays where it is while that tab listens to it. */
  readonly holders?: ReadonlyMap<string, string>;
  readonly round?: number;
}

const MAP_PREVIEWS = '/api/map/previews';
/** Of these there may be as many as there are windows; each begins with its whole state. */
const isChat = (path: string): boolean =>
  path.endsWith('/chat/events') || path.startsWith(MAP_PREVIEWS);

/**
 * Who holds what. First the live updates, then what a visible tab shows (the helper's and the
 * master's streams, one each, before the chats and the map's), then what hidden tabs still listen to, as far as
 * there is room. A stream left out loses nothing for good: each of them begins with the whole
 * state when it is opened again.
 */
export function planStreams(
  tabs: readonly TabNeeds[],
  { leader = null, holders = new Map(), round = 0 }: PlanOptions = {},
): StreamPlan {
  const wanted = new Map<string, TabNeeds[]>();
  for (const tab of tabs) {
    for (const path of new Set(tab.paths)) wanted.set(path, [...(wanted.get(path) ?? []), tab]);
  }
  const listeners = (path: string): readonly TabNeeds[] => wanted.get(path) ?? [];
  const inSight = (path: string): boolean => listeners(path).some((t) => t.visible);

  const others = [...wanted.keys()].filter((path) => path !== EVENTS);
  const room = MOST_STREAMS - (wanted.has(EVENTS) ? 1 : 0);
  const steady = others.filter((path) => inSight(path) && !isChat(path));
  const chats = others.filter((path) => inSight(path) && isChat(path));
  const left = Math.max(0, room - steady.length);
  const turns = left > 0 && chats.length > left;
  const first = turns ? (round * left) % chats.length : 0;
  const paths = [
    ...steady,
    ...chats.slice(first),
    ...chats.slice(0, first),
    ...others.filter((path) => !inSight(path)),
  ].slice(0, room);
  if (wanted.has(EVENTS)) paths.unshift(EVENTS);

  const holds = paths.map((path): Hold => {
    const by = listeners(path);
    const holder =
      by.find((t) => t.tab === holders.get(path)) ?? by.find((t) => t.visible) ?? by[0];
    const tab = path === EVENTS && leader !== null ? leader : (holder?.tab ?? '');
    return { path, tab, shared: by.some((t) => t.tab !== tab) };
  });
  return { holds, turns };
}

/** A tab as the person sees it, for the count below. */
export interface OpenPage {
  readonly visible: boolean;
  /** The session whose chat it shows. */
  readonly chat?: string;
  readonly master?: boolean;
  /** The helper's panel is open on it. */
  readonly helper?: boolean;
  /** The Map from near: what its nearest sessions show, all of them in one stream. */
  readonly map?: boolean;
}

/** Every stream a page listens to. A page that opens another kind of stream adds it here. */
export const streamsOf = ({ chat, master, helper, map }: OpenPage): string[] => [
  EVENTS,
  ...(chat ? [`/api/sessions/${encodeURIComponent(chat)}/chat/events`] : []),
  ...(master ? ['/api/master/stream'] : []),
  ...(helper ? ['/api/helper/stream'] : []),
  ...(map ? [MAP_PREVIEWS] : []),
];

/** The connections a browser with these tabs open holds for good, out of its six. */
export const connectionsHeld = (pages: readonly OpenPage[]): number =>
  planStreams(
    pages.map((page, i) => ({ tab: `${i}`, visible: page.visible, paths: streamsOf(page) })),
    { leader: '0' },
  ).holds.length;
