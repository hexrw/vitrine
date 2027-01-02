// The Map (docs/map.md): every session at its own place, those of a team, a project or a linked
// computer together, with the lines between them. Far out each is a tile with its state; nearer, a
// card. Or all screens show at once, in a grid (use-screens.ts). This file holds what is chosen,
// searched and shown, the bar and the keys; the drawing and the hands are map-stage.tsx, where each
// session stands is the server's (src/core/map/places.ts).
import { boundsOf, regionRect } from '@shared/map-layout';
import { nodeKey, teamRegion } from '@shared/map-regions';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useRouter, useSearch } from '@tanstack/react-router';
import { Network, X } from 'lucide-react';
import {
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { toast } from 'sonner';
import { computersQuery } from '@/api/computers';
import { hostedSessionsQuery } from '@/api/hosted';
import { mapQuery } from '@/api/map';
import { settingsQuery } from '@/api/queries';
import { EmptyState } from '@/components/empty-state';
import { PageFrame } from '@/components/page-frame';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { type PaneView, usePaneView } from '@/features/chat/pane-switch';
import { dialogOpen, useShortcuts } from '@/features/shortcuts/registry';
import { askTeam } from '@/features/team/team-store';
import { askRowMenu } from '@/features/terminal/row-menu-ask';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useMode } from '@/hooks/use-mode';
import { useNow } from '@/hooks/use-now';
import { usePhoneLayout } from '@/hooks/use-phone';
import { useSaveSetting } from '@/hooks/use-save-setting';
import { loadMapFront, loadMapSeveral, loadMapSheet } from '@/lazy';
import { boxState, canSend } from '@/lib/conversation';
import { MAP_PAGE } from '@/lib/glossary';
import { MAP, MAP_SEVERAL } from '@/lib/glossary-map';
import { type Held, type Landing, nodeStep, regionStep } from '@/lib/map/arrange';
import {
  type Camera,
  centred,
  filled,
  fit,
  fromAddress,
  resized,
  reveal,
  toAddress,
  zoomTo,
} from '@/lib/map/camera';
import { MID_FROM, NEAR_UNTIL } from '@/lib/map/levels';
import { bundled, linesFor, type MapLine, type Relation, SWITCHED } from '@/lib/map/lines';
import { chatSheet, firstLook, lookAt, overSheet, tooSmall } from '@/lib/map/phone';
import { found, linesOf, type MapNode, nextWaiting, regionMoved, sceneOf } from '@/lib/map/scene';
import { atGrid, closeTo, heldIn } from '@/lib/map/screens';
import { canPick, MOST_PICKED, NONE, type Picked, pick, wholeTeam } from '@/lib/map/several';
import { DOUBLE_TAP_MS } from '@/lib/map/taps';
import { type Arrow, neighbour, seen, under } from '@/lib/map/view';
import { partShows } from '@/lib/modes';
import { parseMapSearch } from '@/lib/route-search';
import { paneOf } from '@/lib/session-kind';
import { nextStop, type Point, type Size } from '@/lib/zoom';
import { offerScreens, offerTidy } from './map-ask';
import { MapActions, MapCount } from './map-bar';
import { MapCamera, still } from './map-camera';
import { type CardActs, MapCards } from './map-card';
import { MapList } from './map-list';
import { Minimap } from './map-minimap';
import { EdgeChips, ShownLine, TileLabel } from './map-overlay';
import { type Hit, MapStage } from './map-stage';
import { ownChanges, tidyUp, useArrange } from './use-arrange';
import { useMapView } from './use-map-view';
import { usePreviews } from './use-previews';
import { useSaid } from './use-said';
import { useScreens } from './use-screens';
import { useStills } from './use-stills';

const MapFront = lazy(loadMapFront);
const MapSheet = lazy(loadMapSheet);
const MapSeveral = lazy(() => loadMapSeveral().then((m) => ({ default: m.MapSeveral })));

/** From here on Enter opens the session in focus; further out it goes closer first. */
const OPENS_FROM = NEAR_UNTIL;
/** A card says its whole title from here on. */
const READ_FROM = 0.4;
/** The address is written so often at most: a browser refuses a page that does it all the time. */
const ADDRESS_MS = 500;

const anchorOf = (key: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[data-map-node="${CSS.escape(key)}"]`);

export function MapPage(): ReactNode {
  useDocumentTitle(MAP_PAGE);
  const now = useNow();
  const navigate = useNavigate();
  // Where the address looks counts once, when the page opens; after that the address follows.
  const router = useRouter();
  const [opened] = useState(() => parseMapSearch(router.state.location.search));
  const to = useSearch({ from: '/map', select: (search) => search.to });
  const save = useSaveSetting();
  const list = useQuery(hostedSessionsQuery);
  const places = useQuery(mapQuery);
  const computers = useQuery({ ...computersQuery, enabled: list.data !== undefined }).data;
  const settingsNow = useQuery(settingsQuery);
  const settings = settingsNow.data?.settings;
  // Without the places every session would stand elsewhere for a moment.
  const ready = list.data !== undefined && !places.isPending;
  const { mine, put } = useArrange();
  const map = useMemo(
    () => (mine && places.data ? { ...places.data, places: mine } : places.data),
    [mine, places.data],
  );
  /** The sessions at their places; `scene` is what shows: these, or all screens. */
  const atPlaces = useMemo(
    () => sceneOf({ list: ready ? list.data : undefined, computers, map, now }),
    [ready, list.data, computers, map, now],
  );
  const said = useSaid(atPlaces.waiting > 0, now);

  const [camera] = useState(() => new MapCamera());
  useEffect(() => () => camera.stop(), [camera]);
  const phone = usePhoneLayout();
  const [focus, setFocus] = useState<string | null>(null);
  /** The keys brought the focus there: nothing else says then which session it is on. */
  const [byKeys, setByKeys] = useState(false);
  const [pointed, setPointed] = useState<string | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const hits = useMemo(() => found(atPlaces.nodes, typed ?? ''), [atPlaces.nodes, typed]);
  /** Where the map opens. */
  const opensAt = () =>
    (phone ? firstLook(atPlaces, camera.size) : null) ?? fit(atPlaces.bounds, camera.size);
  const all = useScreens({ camera, map: atPlaces, phone, hits, focus, home: opensAt });
  const grid = all.grid?.screens ?? null;
  const scene = all.grid?.scene ?? atPlaces;
  const view = useMapView(camera, scene, phone ? 'mid' : 'near', grid);

  // ------------------------------------------------------------ what shows live

  // Chat or terminal as this browser last looked at a session, the chat on a phone; a card turned
  // here stays turned.
  const [paneView] = usePaneView(phone ? 'chat' : settings?.sessionDefaultView);
  const [turned, setTurned] = useState<ReadonlyMap<string, PaneView>>(new Map());
  const paneFor = useCallback(
    (node: MapNode) => paneOf(node.session, turned.get(node.key) ?? paneView),
    [turned, paneView],
  );
  const near = view.level === 'near';
  /** On a phone: the session whose sheet is up, or slides away. */
  const [sheet, setSheet] = useState<{ key: string; open: boolean } | null>(null);
  const sheeted = phone && sheet ? scene.node.get(sheet.key) : undefined;
  const up = sheet?.open ? sheeted?.key : undefined;
  /** The sheet gives way to its session's menu, which has the focus then. */
  const toMenu = useRef(false);
  const stills = useStills(camera, scene, grid !== null, paneFor);
  const around = useMemo(
    // A phone's tiles are small and under no pointer: the one that is tapped is followed, in its sheet.
    () => (grid && !phone ? { on: pointed ?? focus, stills } : null),
    [grid, phone, pointed, focus, stills],
  );
  const previews = usePreviews(camera, scene, {
    near,
    chosen: focus,
    only: sheeted?.key ?? null,
    around,
    paneOf: paneFor,
  });
  const daemon = list.data?.daemon ?? true;
  const takes = useCallback(
    (node: MapNode) => !!node.session && canSend(boxState(node.session, daemon)),
    [daemon],
  );
  const box = useRef<HTMLTextAreaElement>(null);
  /** The session whose box is to take the focus as it comes. */
  const [boxWanted, setBoxWanted] = useState<string | null>(null);
  /** The session whose box has the focus. */
  const [writing, setWriting] = useState<string | null>(null);
  const [answering, setAnswering] = useState<string | null>(null);

  // ------------------------------------------------------------- several at once

  const [picks, setPicks] = useState<Picked>(NONE);
  /** Those of them that are still here. */
  const picked = useMemo(() => {
    const here = [...picks].filter((key) => {
      const node = scene.node.get(key);
      return node && canPick(node);
    });
    return here.length === picks.size ? picks : new Set(here);
  }, [picks, scene.node]);
  /** The hosted sessions the dialog is open for. */
  const [writingTo, setWritingTo] = useState<readonly string[] | null>(null);
  const pickAlso = (nodes: readonly Pick<MapNode, 'key' | 'session'>[], how: 'add' | 'turn') => {
    if (nodes.length > 0 && !nodes.some(canPick)) return void toast(MAP_SEVERAL.notHere);
    const next = pick(picked, nodes, how);
    setPicks(next.picked);
    if (next.left > 0) toast(MAP_SEVERAL.most(MOST_PICKED, next.left));
  };
  const writeToPicked = () => {
    const sessions = [...picked].flatMap((key) => scene.node.get(key)?.session ?? []);
    // To a whole team it goes the team's way, and is kept on its page.
    const team = wholeTeam(sessions, list.data?.sessions ?? []);
    if (team) askTeam({ kind: 'message', team, to: 'all' });
    else setWritingTo(sessions.map((s) => s.id));
  };

  // ------------------------------------------------------------ where one looks

  const placed = useRef(false);
  /** As `placed`, for what may follow only once it was drawn so. */
  const [settled, setSettled] = useState(false);
  /** While a phone's sheet is up: where the map was before it, in a window of which size. */
  const home = useRef<{ cam: Camera; size: Size } | null>(null);
  /** Where one looks: where the map comes to rest; over a sheet where it is again after it. */
  const look = useCallback((): Camera => {
    const was = home.current;
    return was ? resized(was.cam, was.size, camera.size) : camera.goal;
  }, [camera]);
  useLayoutEffect(() => {
    camera.bound(scene.bounds);
    // Whether it opens with all screens is the person's setting: without it one would see both.
    if (placed.current || !ready || settingsNow.isPending || camera.size.width === 0) return;
    placed.current = true;
    setSettled(true);
    camera.move(fromAddress(opened.at, camera.size) ?? opensAt());
    if (opened.all) all.show(true);
    else if (!opened.at && !to && (settings?.mapAllScreens ?? true) && all.opens()) all.show();
  });
  // The address says that they show: Back from a session finds them again.
  const allThere = useSearch({ from: '/map', select: (search) => search.all === true });
  useEffect(() => {
    if (!settled || all.on === allThere) return;
    void navigate({
      to: '/map',
      search: (was) => ({ ...was, all: all.on ? true : undefined }),
      replace: true,
      resetScroll: false,
    });
  }, [settled, all.on, allThere, navigate]);

  const without = useSearch({ from: '/map', select: (search) => search.at === undefined });
  const viewless = useRef(without);
  useEffect(() => {
    viewless.current = without;
    if (without) camera.redraw();
  }, [camera, without]);
  const gridded = useRef(all.on);
  useLayoutEffect(() => {
    gridded.current = all.on;
  });
  // The address keeps the view, so Back from a session returns to it. While all screens show it keeps
  // where the map is behind them.
  useEffect(() => {
    let timer: number | undefined;
    let last = 0;
    let kept = '';
    const keep = () => {
      if (gridded.current) return;
      const here = toAddress(look(), camera.size);
      if (here === kept) return;
      kept = here;
      last = performance.now();
      void navigate({
        to: '/map',
        search: (was) => (was.at === here ? was : { ...was, at: here }),
        replace: true,
        resetScroll: false,
      });
    };
    const unfollow = camera.follow((_cam, moving) => {
      window.clearTimeout(timer);
      if (moving || !placed.current || camera.size.width === 0) return;
      // The way to the Map from the Map itself has no place in it: it is written again.
      if (viewless.current) kept = '';
      timer = window.setTimeout(keep, Math.max(0, last + ADDRESS_MS - performance.now()));
    });
    return () => {
      window.clearTimeout(timer);
      unfollow();
    };
  }, [camera, navigate, look]);

  const byHand = useRef(false);
  /** Who had the focus last, and where one looked then. */
  const stood = useRef('');
  const standing = useCallback(
    (key: string) => `${key} ${toAddress(look(), camera.size)}`,
    [look, camera],
  );
  /** The focus goes to a session's link in the list; the map follows only as far as it must. */
  const choose = useCallback(
    (key: string, hand = false) => {
      byHand.current = hand;
      anchorOf(key)?.focus({ preventScroll: true });
      byHand.current = false;
      stood.current = standing(key);
      setFocus(key);
      setByKeys(!hand);
    },
    [standing],
  );
  const { bounds } = scene;
  const goTo = useCallback(
    (node: MapNode, zoom = 1) => {
      const there = grid
        ? closeTo(grid, node.rect, camera.size)
        : filled(centred(node.rect, zoom, camera.size), bounds, camera.size);
      camera.fly(there, still());
      choose(node.key, true);
    },
    [camera, choose, bounds, grid],
  );
  /** To one that is only to be seen: among all screens no nearer than one is. */
  const showIt = (node: MapNode) => {
    if (!grid || near) return goTo(node, Math.max(camera.now.zoom, 0.63));
    camera.fly(reveal(camera.now, node.rect, camera.size), still());
    choose(node.key, true);
  };
  const fitTo = (key?: string) => {
    const rect = key ? scene.region.get(key)?.rect : scene.bounds;
    if (!grid) camera.fly(fit(rect ?? null, camera.size), still());
    else if (!key || !rect) all.back();
    else camera.fly(heldIn(grid, fit(rect, camera.size, grid.close), camera.size), still());
  };
  /** Near enough for a chat and its box: the map from a card's size on, a tile as it is looked at. */
  const closeBy = useCallback(
    () => camera.now.zoom >= (grid ? grid.near * 0.995 : OPENS_FROM),
    [camera, grid],
  );
  /** From one session to its region; where that is too large for cards, as far as they still are. */
  const outOf = (key: string) => {
    const node = scene.node.get(key);
    const rect = node && scene.region.get(node.region)?.rect;
    if (!node || !rect) return fitTo();
    const whole = fit(rect, camera.size);
    const there =
      whole.zoom >= READ_FROM
        ? whole
        : filled(centred(node.rect, READ_FROM, camera.size), bounds, camera.size);
    camera.fly(there, still());
  };
  const onFocus = useCallback(
    (key: string) => {
      setFocus(key);
      setByKeys(!byHand.current);
      const node = nodes.current.get(key);
      // Given back by a menu or a dialog that closes, it moves nothing: one looks where one did.
      if (!byHand.current && node && stood.current !== standing(key)) {
        camera.fly(reveal(camera.now, node.rect, camera.size), still());
      }
      stood.current = standing(key);
    },
    [camera, standing],
  );
  const nodes = useRef(scene.node);
  useLayoutEffect(() => {
    nodes.current = scene.node;
  });

  const open = useCallback(
    (node: MapNode) => {
      if (node.session) {
        void navigate({ to: '/sessions/{-$id}', params: { id: node.session.id } });
      } else if (node.linked?.href) {
        window.open(node.linked.href, '_blank', 'noopener');
      }
    },
    [navigate],
  );
  /** Closer first, and from near into the session itself; on a phone its sheet. */
  const enter = useCallback(
    (node: MapNode) => {
      if (phone) {
        choose(node.key, true);
        setSheet({ key: node.key, open: true });
      } else if (grid ? camera.now.zoom >= grid.close * 0.995 : closeBy()) open(node);
      else goTo(node);
    },
    [camera, open, goTo, choose, phone, grid, closeBy],
  );

  // The head of the card whose sheet is up stands over it: the one that did was another session's.
  // As the sheet goes the map is where it was.
  useEffect(() => {
    const node = up === undefined ? undefined : nodes.current.get(up);
    const stage = document.querySelector('[data-map-stage]');
    if (!node || !stage) return;
    // On its way back from the sheet before, where it was going.
    home.current = { cam: camera.goal, size: camera.size };
    camera.stays = true;
    const place = (now: boolean) => {
      const visible = window.visualViewport?.height ?? window.innerHeight;
      const strip = visible - chatSheet(visible) - stage.getBoundingClientRect().top;
      const there = overSheet(look(), node, camera.size.width, strip);
      if (there) camera.fly(there, now || still(), true);
    };
    place(false);
    // The phone is turned, or its bar and its keyboard come and go: nobody asked for a flight then.
    const again = () => place(true);
    let { size } = camera;
    const unfollow = camera.follow(() => {
      if (camera.size === size) return;
      size = camera.size;
      again();
    });
    window.visualViewport?.addEventListener('resize', again);
    return () => {
      unfollow();
      window.visualViewport?.removeEventListener('resize', again);
      const back = look();
      home.current = null;
      camera.stays = false;
      camera.fly(back, still(), true);
    };
  }, [camera, up, look]);

  // Show on the map: from a session's menu or the palette (`?to=`), once it is known.
  useEffect(() => {
    if (!to || !ready || camera.size.width === 0) return;
    // Its place is asked for, which the grid does not have.
    if (all.on) return all.hide();
    const node = scene.node.get(to);
    if (node) goTo(node);
    else toast(MAP.notOnMap);
    void navigate({ to: '/map', search: (was) => ({ ...was, to: undefined }), replace: true });
  }, [to, ready, scene.node, camera, goTo, navigate, all.on, all.hide]);

  // A region that had to go elsewhere says so: nothing on the map moves unseen.
  const before = useRef(places.data?.places);
  const own = useRef(ownChanges());
  useEffect(() => {
    const byUs = own.current !== ownChanges();
    own.current = ownChanges();
    const key = byUs ? null : regionMoved(before.current, places.data?.places);
    before.current = places.data?.places;
    const region = key ? scene.region.get(key) : undefined;
    if (!region || gridded.current) return;
    toast(MAP.moved(region.name), {
      action: {
        label: MAP.goThere,
        onClick: () => camera.fly(fit(region.rect, camera.size), still()),
      },
    });
  }, [places.data, scene.region, camera]);

  // ------------------------------------------------------- what is drawn strongly

  const chosenLines = settings?.mapLines ?? SWITCHED;
  const kinds = useMemo(() => new Set<Relation>(chosenLines), [chosenLines]);
  // While several are chosen the map is about them: lines and names of the one in focus lay on them.
  const picking = picked.size > 0;
  // On a phone one goes on looking once the sheet is closed: the ring alone says where one was.
  const over = phone && up === undefined;
  // Between tiles that stand side by side no line says anything.
  const subject = grid ? null : (pointed ?? (picking || over ? null : focus));
  const drawn = useMemo(
    () => linesFor(subject ? linesOf(scene, subject) : scene.lines, kinds, subject),
    [scene, kinds, subject],
  );
  const far = !grid && camera.now.zoom < MID_FROM && subject === null;
  const lit = useMemo(() => {
    // All screens are narrowed to what was found; where nothing was, all of them are pale.
    if (grid) return hits?.length === 0 ? NONE : null;
    if (hits) return new Set(hits.map((n) => n.key));
    // While several are chosen each counts the same.
    if (!focus || picked.size > 0 || over) return null;
    const own = linesOf(scene, focus);
    return own.length > 0 ? new Set([focus, ...own.flatMap((l) => [l.from, l.to])]) : null;
  }, [hits, focus, scene, picked.size, over, grid]);
  // Far out the words would cover the tiles they are about.
  const words =
    subject && view.level !== 'far'
      ? (line: MapLine) =>
          line.kind === 'started'
            ? line.from === subject
              ? MAP.started(scene.node.get(line.to)?.title ?? '')
              : MAP.startedBy(scene.node.get(line.from)?.title ?? '')
            : [MAP.lines[line.kind], line.says].filter(Boolean).join(': ')
      : null;
  const screens = useMemo(
    () => (grid ? (node: MapNode) => (node.session ? stills.get(node.session.id) : null) : null),
    [grid, stills],
  );
  // The small tiles are drawn on the canvas, which knows nothing of what changed in one.
  const drawnTiles = grid !== null && view.level === 'far';
  useEffect(
    () => (drawnTiles ? stills.followAll(() => camera.redraw()) : undefined),
    [drawnTiles, stills, camera],
  );
  const drawing = {
    over: view.level !== 'far',
    // Between cards only those of one session: under so many cards the others were but stubs.
    lines: far || hits || (view.level !== 'far' && !subject) ? [] : drawn.lines,
    bundles: far && !hits ? bundled(drawn.lines, (key) => scene.node.get(key)?.region) : [],
    words,
    focus,
    picked,
    lit,
    paused: MAP.paused,
    lead: MAP.lead,
    now,
    near,
    screens,
  };

  // --------------------------------------------------------------------- acting

  const zoomBy = (direction: 1 | -1) => {
    const middle = { x: camera.size.width / 2, y: camera.size.height / 2 };
    camera.fly(zoomTo(camera.now, nextStop(camera.now.zoom, direction), middle), still());
  };
  const zoomFull = () => {
    const node = focus ? scene.node.get(focus) : undefined;
    if (node) goTo(node);
    else {
      const middle = { x: camera.size.width / 2, y: camera.size.height / 2 };
      camera.fly(zoomTo(camera.now, 1, middle), still());
    }
  };
  const openSearch = () => {
    setTyped((was) => was ?? '');
    requestAnimationFrame(() => field.current?.select());
  };
  /** From the search or a dialog back to the session in focus; who brought the focus there stays. */
  const backToFocus = () => {
    if (!focus) return;
    choose(focus, true);
    setByKeys(byKeys);
  };
  const closeSearch = () => {
    setTyped(null);
    backToFocus();
  };
  /** `left`: the menu was closed and nothing in it chosen. */
  const menuFor = (node: MapNode, place: { x: number; y: number } | null, left?: () => void) => {
    if (!node.session) return;
    choose(node.key, true);
    const box = document.querySelector('[data-map-stage]')?.getBoundingClientRect();
    const cam = look();
    const below = {
      x: (box?.left ?? 0) + node.rect.x * cam.zoom + cam.x + 12,
      y: (box?.top ?? 0) + (node.rect.y + node.rect.h) * cam.zoom + cam.y - 2,
    };
    askRowMenu(node.session, anchorOf(node.key), place ?? below, {
      chosen: [...picked].flatMap((key) => scene.node.get(key)?.session?.id ?? []),
      sessions: scene.nodes.flatMap((n) => n.session ?? []),
      choose: (s) => pickAlso([{ key: nodeKey(s.id), session: s }], 'turn'),
      clear: () => setPicks(NONE),
      left,
    });
  };
  /** When a finger last went nearer: a second tap right after it meant the same, not who flies by. */
  const wentNearer = useRef(Number.NEGATIVE_INFINITY);
  const sameTap = (when: number) => when - wentNearer.current < DOUBLE_TAP_MS;
  /** A finger on tiles too small to tell apart goes to the region they are in. */
  const goNearer = (hit: Hit, at: Point) => {
    const region = hit && 'region' in hit ? hit.region : under(scene.regions, at);
    const away = ({ rect }: MapNode) =>
      Math.hypot(rect.x + rect.w / 2 - at.x, rect.y + rect.h / 2 - at.y);
    const [nearest] = scene.nodes
      .filter((n) => n.region === region?.key)
      .sort((a, b) => away(a) - away(b));
    const there = nearest && lookAt(scene, nearest, camera.size);
    if (!there) return setFocus(null);
    wentNearer.current = performance.now();
    camera.fly(there, still());
  };
  /** A tile is looked at from near with one press; beside all of them one goes back to them. */
  const pressTile = (hit: Hit, when: number) => {
    if (hit && 'node' in hit) {
      if (near && focus === hit.node.key) return choose(hit.node.key, true);
      wentNearer.current = when;
      goTo(hit.node);
    } else if (hit) fitTo(hit.region.key);
    else if (near && !(grid && atGrid(camera.now, grid))) all.back();
    else setFocus(null);
  };
  const onPress = (hit: Hit, more: boolean, at: Point, when: number) => {
    if (more) {
      if (hit && 'node' in hit) {
        // The one in focus comes along: it was chosen first.
        const first = picked.size === 0 && focus !== hit.node.key && scene.node.get(focus ?? '');
        pickAlso(first && canPick(first) ? [first, hit.node] : [hit.node], 'turn');
        choose(hit.node.key, true);
      } else if (hit) {
        pickAlso(
          scene.nodes.filter((n) => n.region === hit.region.key),
          'turn',
        );
      }
      return;
    }
    if (sameTap(when)) return;
    if (grid && !phone) pressTile(hit, when);
    else if (phone && tooSmall(camera.now.zoom)) goNearer(hit, at);
    else if (!hit) setFocus(null);
    else if ('node' in hit && phone) {
      // A finger has no Shift: once several are being chosen each tap is one more or one less.
      if (picked.size > 0) pickAlso([hit.node], 'turn');
      else enter(hit.node);
    } else if ('node' in hit) choose(hit.node.key, true);
    else fitTo(hit.region.key);
  };
  const onEnter = (hit: Hit, when: number) => {
    if (hit && 'node' in hit && !sameTap(when)) enter(hit.node);
  };
  /** To its box, from further out by going there first. */
  const write = useCallback(
    (node: MapNode) => {
      if (phone) return enter(node);
      if (!closeBy()) goTo(node);
      else choose(node.key, true);
      setBoxWanted(node.key);
    },
    [closeBy, choose, goTo, enter, phone],
  );
  const acts = useMemo<CardActs>(
    () => ({
      open,
      turn: (node, to) => setTurned((was) => new Map(was).set(node.key, to)),
      write,
      answer: (node) => {
        choose(node.key, true);
        setAnswering(node.key);
      },
    }),
    [open, write, choose],
  );
  const closeAnswer = useCallback(() => setAnswering(null), []);
  const boxTaken = useCallback(() => setBoxWanted(null), []);
  // Both are about the session in focus: with another one they are over, and a request that comes
  // later does not bring its card up by itself.
  const asksStill = answering !== null && !!scene.node.get(answering)?.waits;
  useEffect(() => {
    setBoxWanted((was) => (was === focus ? was : null));
    if (answering !== null && (answering !== focus || !near || !asksStill)) setAnswering(null);
  }, [focus, answering, near, asksStill]);
  // One box writes to one: while several are chosen the bar's button is the way to write.
  const front =
    near && focus && (!picking || answering === focus) ? scene.node.get(focus) : undefined;
  const frontKey = front?.key;
  // Once it asks something nothing can be sent, yet the box stays under the hands that write in it.
  const boxOn = useCallback(
    (node: MapNode) => takes(node) || node.key === writing,
    [takes, writing],
  );
  const writes = front !== undefined && !picking && boxOn(front);
  const onWriting = useCallback(
    (on: boolean) => setWriting((was) => (on ? (frontKey ?? null) : was === frontKey ? null : was)),
    [frontKey],
  );
  const back = () => {
    if (answering) closeAnswer();
    else if (typed !== null) closeSearch();
    else if (picked.size > 0) setPicks(NONE);
    else if (grid) {
      // Where it flies to counts: a second press on the way back to the tiles leaves them.
      if (atGrid(camera.goal, grid)) all.hide();
      else all.back();
    } else if (focus && camera.now.zoom >= OPENS_FROM) outOf(focus);
    else if (focus) setFocus(null);
    else fitTo();
  };
  const step = (arrow: Arrow) => {
    const from = focus ? scene.node.get(focus) : undefined;
    const middle = camera.size;
    const here = {
      key: '',
      rect: {
        x: (middle.width / 2 - camera.now.x) / camera.now.zoom,
        y: (middle.height / 2 - camera.now.y) / camera.now.zoom,
        w: 0,
        h: 0,
      },
    };
    const next = from
      ? neighbour(scene.nodes, from, arrow)
      : grid
        ? scene.nodes[0]
        : [...scene.nodes].sort(
            (a, b) =>
              Math.hypot(a.rect.x - here.rect.x, a.rect.y - here.rect.y) -
              Math.hypot(b.rect.x - here.rect.x, b.rect.y - here.rect.y),
          )[0];
    if (next) choose(next.key);
  };

  // ------------------------------------------------------------- putting elsewhere

  const queryClient = useQueryClient();
  const joins = partShows('teamArrange', useMode().ctx);
  /** What a key just did, for a reader. */
  const [done, setDone] = useState('');
  const onLand = (held: Held, landing: Landing) => {
    if (landing.can) return put(landing);
    const session = scene.node.get(held.key)?.session;
    if (landing.why === 'team' && session) {
      const name = scene.region.get(teamRegion(landing.team))?.name ?? MAP.region.team;
      askTeam({ kind: 'add', sessions: [session], team: { id: landing.team, name } });
    }
  };
  /** The session in focus a cell that way, or with Shift its whole region. */
  const putBy = (arrow: Arrow, region: boolean): boolean => {
    // All screens stand where there is room for them.
    if (grid) return false;
    const node = focus ? scene.node.get(focus) : undefined;
    if (!node) return false;
    const made = region
      ? regionStep(scene.places, scene.region, node.region, arrow)
      : nodeStep(scene.places, node.key, arrow);
    if (!made) {
      setDone(MAP.atEdge);
      return true;
    }
    put(made);
    const { change } = made;
    setDone(
      'node' in change
        ? MAP.putAt(node.title, change.col, change.row)
        : MAP.putRegion(scene.region.get(node.region)?.name ?? ''),
    );
    camera.fly(reveal(camera.now, made.at, camera.size), still());
    return true;
  };
  const putByNow = useRef(putBy);
  useEffect(() => {
    putByNow.current = putBy;
  });
  // The app's own keys leave Alt to the browser, where an arrow with it goes back a page.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !event.altKey || event.metaKey || event.ctrlKey) return;
      if (!event.key.startsWith('Arrow') || dialogOpen()) return;
      if (document.activeElement?.matches('input, textarea, [contenteditable="true"]')) return;
      if (putByNow.current(event.key as Arrow, event.shiftKey)) event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const tidy = () => {
    // What is laid out anew is the map: one sees it then.
    const was = all.on ? opensAt() : camera.now;
    if (all.on) all.hide(was);
    void tidyUp(queryClient, (places) => {
      const whole = places && boundsOf(places.regions.map(regionRect));
      camera.fly(whole ? fit(whole, camera.size) : was, still());
    });
  };
  const tidyNow = useRef(tidy);
  useEffect(() => {
    tidyNow.current = tidy;
  });
  useEffect(() => (ready ? offerTidy(() => tidyNow.current()) : undefined), [ready]);
  const turnScreens = () => {
    setSheet(null);
    if (all.on) all.hide();
    else if (scene.nodes.length > 0) all.show();
  };
  useEffect(() => {
    if (!ready || settingsNow.isPending) return;
    return offerScreens(() => {
      // Asked for by name they come, and do not go.
      if (!all.on) all.show();
    });
  }, [ready, settingsNow.isPending, all.on, all.show]);
  const nextWaits = () => {
    const next = nextWaiting(scene.nodes, focus);
    if (next) showIt(next);
  };

  useShortcuts('map', {
    'map.move': (event) => step(event.key as Arrow),
    'map.write': () => {
      if (picked.size > 0) return writeToPicked();
      const node = focus ? scene.node.get(focus) : undefined;
      if (!node || !takes(node)) return false;
      write(node);
    },
    'map.choose': () => {
      const node = focus ? scene.node.get(focus) : undefined;
      if (!node) return false;
      pickAlso([node], 'turn');
    },
    'map.screens': turnScreens,
    'map.search': openSearch,
    'map.in': () => zoomBy(1),
    'map.out': () => zoomBy(-1),
    'map.all': () => fitTo(),
    'map.full': zoomFull,
    'map.menu': () => {
      const node = focus ? scene.node.get(focus) : undefined;
      if (!node) return false;
      menuFor(node, null);
    },
    'map.back': back,
    nextNeeds: nextWaits,
  });

  // --------------------------------------------------------------------- the page

  const named = subject ?? (byKeys ? focus : null);
  // A phone's sheet has the title itself.
  const labelled =
    view.level === 'far' && up === undefined
      ? scene.node.get((grid ? pointed : named) ?? '')
      : undefined;
  return (
    <PageFrame
      crumb={MAP_PAGE}
      underBoard={false}
      width="whole"
      count={
        <MapCount
          phone={phone}
          scene={scene}
          picked={picked.size}
          onNext={nextWaits}
          onWrite={writeToPicked}
          onClear={() => setPicks(NONE)}
        />
      }
      // A phone's bar has no room for them beside a choice of several, which comes first then.
      actions={
        phone && picked.size > 0 ? null : (
          <MapActions
            phone={phone}
            camera={camera}
            empty={scene.nodes.length === 0}
            screens={all.on}
            onScreens={turnScreens}
            kinds={kinds}
            more={drawn.more}
            onKinds={(mapLines) => save({ mapLines })}
            onSearch={openSearch}
            onZoom={zoomBy}
            onFull={zoomFull}
            onFit={() => fitTo()}
            onTidy={tidy}
            onList={() => void navigate({ to: '/sessions/{-$id}', params: { id: undefined } })}
          />
        )
      }
    >
      <p role="status" className="sr-only">
        {done}
      </p>
      <MapList
        scene={scene}
        focus={focus}
        picked={picked}
        said={said}
        now={now}
        onEnter={enter}
        onFocus={onFocus}
      />
      {typed !== null && (
        <search className="absolute inset-x-0 top-0 flex h-11 items-center gap-1 border-border border-b bg-background px-2">
          <Input
            ref={field}
            autoFocus
            value={typed}
            aria-label={MAP.search}
            placeholder={MAP.searchHint}
            className="h-7 border-0 bg-transparent shadow-none focus-visible:ring-0"
            onChange={(event) => setTyped(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                closeSearch();
              }
              // Where it stands now: what was found knows its place on the map alone.
              const first = scene.node.get(hits?.[0]?.key ?? '');
              if (event.key === 'Enter' && first) {
                event.preventDefault();
                setTyped(null);
                goTo(first);
              }
            }}
          />
          <span aria-live="polite" className="shrink-0 text-muted-foreground text-xs">
            {hits ? MAP.found(hits.length) : ''}
          </span>
          <Button size="icon-sm" variant="ghost" aria-label={MAP.clearSearch} onClick={closeSearch}>
            <X aria-hidden="true" />
          </Button>
        </search>
      )}
      <MapStage
        camera={camera}
        lowered={typed !== null}
        scene={scene}
        grid={grid}
        view={view}
        drawing={drawing}
        cards={
          <MapCards
            keys={view.cards}
            scene={scene}
            step={view.step}
            near={near}
            previews={previews}
            stills={grid && stills}
            takes={boxOn}
            said={said}
            now={now}
            lit={lit}
            focus={focus}
            picked={picked}
            answering={answering}
            acts={acts}
          />
        }
        onPress={onPress}
        onFrame={(part) => pickAlso(seen(scene.nodes, part).filter(canPick), 'add')}
        onEnter={onEnter}
        onMenu={menuFor}
        onPoint={setPointed}
        onLand={onLand}
        joins={joins}
      >
        {!phone && !grid && answering === null && (
          <Minimap
            camera={camera}
            scene={scene}
            card={view.level === 'far' ? undefined : scene.node.get(focus ?? '')?.rect}
          />
        )}
        {ready && scene.nodes.length === 0 && (
          <div data-map-over="" className="absolute inset-0 grid place-items-center">
            <EmptyState title={MAP.empty} icon={Network}>
              {MAP.emptyAbout}
            </EmptyState>
          </div>
        )}
        {/* Never on the buttons of what a session asks. */}
        {answering === null && <EdgeChips camera={camera} scene={scene} onGo={showIt} />}
        {grid && answering === null && (
          <ShownLine camera={camera} scene={scene} screens={grid} phone={phone} />
        )}
        {front?.session && (writes || answering === front.key) && (
          <Suspense>
            <MapFront
              camera={camera}
              node={front}
              session={front.session}
              daemon={daemon}
              step={view.step}
              takes={writes}
              answering={answering === front.key}
              box={box}
              wanted={boxWanted === front.key}
              onTaken={boxTaken}
              onWriting={onWriting}
              onLeave={() => choose(front.key, true)}
              onOpen={() => open(front)}
              onAnswered={closeAnswer}
            />
          </Suspense>
        )}
        {labelled && <TileLabel camera={camera} node={labelled} said={said(labelled)} />}
      </MapStage>
      {sheeted && (
        <Suspense>
          <MapSheet
            key={sheeted.key}
            open={up !== undefined}
            node={sheeted}
            said={said(sheeted)}
            whose={[scene.region.get(sheeted.region)?.name, sheeted.project]}
            now={now}
            daemon={daemon}
            takes={takes(sheeted)}
            previews={previews}
            onMenu={() => {
              toMenu.current = true;
              setSheet(null);
              menuFor(sheeted, null, () => setSheet({ key: sheeted.key, open: true }));
            }}
            onOpen={() => open(sheeted)}
            onClose={() => setSheet((was) => was && { ...was, open: false })}
            onLeft={() => {
              setSheet(null);
              if (!toMenu.current) choose(sheeted.key, true);
              toMenu.current = false;
            }}
          />
        </Suspense>
      )}
      {writingTo && (
        <Suspense>
          <MapSeveral
            ids={writingTo}
            onSent={(id) =>
              setPicks((was) => new Set([...was].filter((key) => key !== nodeKey(id))))
            }
            onClose={() => setWritingTo(null)}
            onFocusBack={backToFocus}
          />
        </Suspense>
      )}
    </PageFrame>
  );
}
