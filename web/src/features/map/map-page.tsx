// The Map (docs/map.md): every session at its own place, those of a team, a project or a linked
// computer together, with the lines between them. Far out each is a tile with its state; nearer, a
// card. This file holds what is chosen, searched and shown, the bar and the keys; the drawing and
// the hands are map-stage.tsx, where each session stands is the server's (src/core/map/places.ts).
import { boundsOf, regionRect } from '@shared/map-layout';
import { nodeKey, teamRegion } from '@shared/map-regions';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useRouter, useSearch } from '@tanstack/react-router';
import { Maximize, Minus, Network, Plus, Search, Waypoints, X } from 'lucide-react';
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
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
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
import { LIFECYCLE } from '@/lib/glossary-terminal';
import { type Held, type Landing, nodeStep, regionStep } from '@/lib/map/arrange';
import { centred, filled, fit, fromAddress, reveal, toAddress, zoomTo } from '@/lib/map/camera';
import { MID_FROM, NEAR_UNTIL } from '@/lib/map/levels';
import { bundled, linesFor, type MapLine, type Relation, SWITCHED } from '@/lib/map/lines';
import { firstLook } from '@/lib/map/phone';
import { found, linesOf, type MapNode, nextWaiting, regionMoved, sceneOf } from '@/lib/map/scene';
import { canPick, MOST_PICKED, NONE, type Picked, pick, wholeTeam } from '@/lib/map/several';
import { type Arrow, neighbour, seen } from '@/lib/map/view';
import { partShows } from '@/lib/modes';
import { parseMapSearch } from '@/lib/route-search';
import { paneOf } from '@/lib/session-kind';
import { nextStop } from '@/lib/zoom';
import { MapCamera, still } from './map-camera';
import { type CardActs, MapCards } from './map-card';
import { MapList } from './map-list';
import { Minimap } from './map-minimap';
import { EdgeChips, TileLabel, ZoomNumber } from './map-overlay';
import { type Hit, MapStage } from './map-stage';
import { offerTidy } from './tidy-ask';
import { ownChanges, tidyUp, useArrange } from './use-arrange';
import { useMapView } from './use-map-view';
import { usePreviews } from './use-previews';
import { useSaid } from './use-said';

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
  const [at] = useState(() => parseMapSearch(router.state.location.search).at);
  const to = useSearch({ from: '/map', select: (search) => search.to });
  const save = useSaveSetting();
  const list = useQuery(hostedSessionsQuery);
  const places = useQuery(mapQuery);
  const computers = useQuery({ ...computersQuery, enabled: list.data !== undefined }).data;
  const settings = useQuery(settingsQuery).data?.settings;
  // Without the places every session would stand elsewhere for a moment.
  const ready = list.data !== undefined && !places.isPending;
  const { mine, put } = useArrange();
  const map = useMemo(
    () => (mine && places.data ? { ...places.data, places: mine } : places.data),
    [mine, places.data],
  );
  const scene = useMemo(
    () => sceneOf({ list: ready ? list.data : undefined, computers, map, now }),
    [ready, list.data, computers, map, now],
  );
  const said = useSaid(scene.waiting > 0, now);

  const [camera] = useState(() => new MapCamera());
  useEffect(() => () => camera.stop(), [camera]);
  const phone = usePhoneLayout();
  const view = useMapView(camera, scene, phone ? 'mid' : 'near');
  const [focus, setFocus] = useState<string | null>(null);
  /** The keys brought the focus there: nothing else says then which session it is on. */
  const [byKeys, setByKeys] = useState(false);
  const [pointed, setPointed] = useState<string | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);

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
  /** On a phone: the session whose sheet is up. */
  const [sheet, setSheet] = useState<string | null>(null);
  const sheeted = phone && sheet !== null ? scene.node.get(sheet) : undefined;
  /** The sheet gives way to its session's menu, which has the focus then. */
  const toMenu = useRef(false);
  const previews = usePreviews(camera, scene, {
    near,
    chosen: focus,
    only: sheeted?.key ?? null,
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
  useLayoutEffect(() => {
    camera.bound(scene.bounds);
    if (placed.current || !ready || camera.size.width === 0) return;
    placed.current = true;
    const first = phone ? firstLook(scene, camera.size) : null;
    camera.move(fromAddress(at, camera.size) ?? first ?? fit(scene.bounds, camera.size));
  }, [camera, scene, ready, at, phone]);

  const without = useSearch({ from: '/map', select: (search) => search.at === undefined });
  const viewless = useRef(without);
  useEffect(() => {
    viewless.current = without;
    if (without) camera.redraw();
  }, [camera, without]);
  // The address keeps the view, so Back from a session returns to it.
  useEffect(() => {
    let timer: number | undefined;
    let last = 0;
    let kept = '';
    const keep = () => {
      const here = toAddress(camera.now, camera.size);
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
  }, [camera, navigate]);

  const byHand = useRef(false);
  /** The focus goes to a session's link in the list; the map follows only as far as it must. */
  const choose = useCallback((key: string, hand = false) => {
    byHand.current = hand;
    anchorOf(key)?.focus({ preventScroll: true });
    byHand.current = false;
    setFocus(key);
    setByKeys(!hand);
  }, []);
  const { bounds } = scene;
  const goTo = useCallback(
    (node: MapNode, zoom = 1) => {
      camera.fly(filled(centred(node.rect, zoom, camera.size), bounds, camera.size), still());
      choose(node.key, true);
    },
    [camera, choose, bounds],
  );
  const fitTo = (key?: string) => {
    const rect = key ? scene.region.get(key)?.rect : scene.bounds;
    camera.fly(fit(rect ?? null, camera.size), still());
  };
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
      if (!byHand.current && node) {
        camera.fly(reveal(camera.now, node.rect, camera.size), still());
      }
    },
    [camera],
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
        setSheet(node.key);
      } else if (camera.now.zoom >= OPENS_FROM) open(node);
      else goTo(node);
    },
    [camera, open, goTo, choose, phone],
  );

  // Show on the map: from a session's menu or the palette (`?to=`), once it is known.
  useEffect(() => {
    if (!to || !ready || camera.size.width === 0) return;
    const node = scene.node.get(to);
    if (node) goTo(node);
    else toast(MAP.notOnMap);
    void navigate({ to: '/map', search: (was) => ({ ...was, to: undefined }), replace: true });
  }, [to, ready, scene.node, camera, goTo, navigate]);

  // A region that had to go elsewhere says so: nothing on the map moves unseen.
  const before = useRef(places.data?.places);
  const own = useRef(ownChanges());
  useEffect(() => {
    const byUs = own.current !== ownChanges();
    own.current = ownChanges();
    const key = byUs ? null : regionMoved(before.current, places.data?.places);
    before.current = places.data?.places;
    const region = key ? scene.region.get(key) : undefined;
    if (!region) return;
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
  const hits = useMemo(() => found(scene.nodes, typed ?? ''), [scene.nodes, typed]);
  // While several are chosen the map is about them: lines and names of the one in focus lay on them.
  const picking = picked.size > 0;
  const subject = pointed ?? (picking ? null : focus);
  const drawn = useMemo(
    () => linesFor(subject ? linesOf(scene, subject) : scene.lines, kinds, subject),
    [scene, kinds, subject],
  );
  const far = camera.now.zoom < MID_FROM && subject === null;
  const lit = useMemo(() => {
    if (hits) return new Set(hits.map((n) => n.key));
    // While several are chosen each counts the same.
    if (!focus || picked.size > 0) return null;
    const own = linesOf(scene, focus);
    return own.length > 0 ? new Set([focus, ...own.flatMap((l) => [l.from, l.to])]) : null;
  }, [hits, focus, scene, picked.size]);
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
  const menuFor = (node: MapNode, place: { x: number; y: number } | null) => {
    if (!node.session) return;
    choose(node.key, true);
    const box = document.querySelector('[data-map-stage]')?.getBoundingClientRect();
    const cam = camera.now;
    const under = {
      x: (box?.left ?? 0) + node.rect.x * cam.zoom + cam.x + 12,
      y: (box?.top ?? 0) + (node.rect.y + node.rect.h) * cam.zoom + cam.y - 2,
    };
    askRowMenu(node.session, anchorOf(node.key), place ?? under, {
      chosen: [...picked].flatMap((key) => scene.node.get(key)?.session?.id ?? []),
      sessions: scene.nodes.flatMap((n) => n.session ?? []),
      choose: (s) => pickAlso([{ key: nodeKey(s.id), session: s }], 'turn'),
      clear: () => setPicks(NONE),
    });
  };
  const onPress = (hit: Hit, more: boolean) => {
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
    if (!hit) setFocus(null);
    else if ('node' in hit && phone) {
      // A finger has no Shift: once several are being chosen each tap is one more or one less.
      if (picked.size > 0) pickAlso([hit.node], 'turn');
      else enter(hit.node);
    } else if ('node' in hit) choose(hit.node.key, true);
    else fitTo(hit.region.key);
  };
  const onEnter = (hit: Hit) => {
    if (hit && 'node' in hit) enter(hit.node);
  };
  /** To its box, from further out by going there first. */
  const write = useCallback(
    (node: MapNode) => {
      if (phone) return enter(node);
      if (camera.now.zoom < OPENS_FROM) goTo(node);
      else choose(node.key, true);
      setBoxWanted(node.key);
    },
    [camera, choose, goTo, enter, phone],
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
    else if (focus && camera.now.zoom >= OPENS_FROM) outOf(focus);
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
    const was = camera.now;
    void tidyUp(queryClient, (places) => {
      const all = places && boundsOf(places.regions.map(regionRect));
      camera.fly(all ? fit(all, camera.size) : was, still());
    });
  };
  const tidyNow = useRef(tidy);
  useEffect(() => {
    tidyNow.current = tidy;
  });
  useEffect(() => (ready ? offerTidy(() => tidyNow.current()) : undefined), [ready]);
  const nextWaits = () => {
    const next = nextWaiting(scene.nodes, focus);
    if (next) goTo(next, Math.max(camera.now.zoom, 0.63));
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
  const labelled = view.level === 'far' ? scene.node.get(named ?? '') : undefined;
  return (
    <PageFrame
      crumb={MAP_PAGE}
      underBoard={false}
      width="whole"
      count={
        picked.size > 0 ? (
          <span
            role="toolbar"
            aria-label={LIFECYCLE.choiceLabel}
            data-map-picked={picked.size}
            className="flex items-center gap-1"
          >
            <span aria-live="polite" className="pr-1">
              {LIFECYCLE.selected(picked.size)}
            </span>
            <Button size="sm" onClick={writeToPicked}>
              {MAP_SEVERAL.write(picked.size)}
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={LIFECYCLE.clearSelection}
              title={LIFECYCLE.clearSelection}
              onClick={() => setPicks(NONE)}
            >
              <X aria-hidden="true" />
            </Button>
          </span>
        ) : scene.nodes.length > 0 ? (
          <span className="flex items-center gap-2">
            {MAP.running(scene.running)}
            {scene.waiting > 0 && (
              <button
                type="button"
                onClick={nextWaits}
                title={MAP.nextWaiting}
                className="rounded-sm text-waiting-ink outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
              >
                {MAP.waiting(scene.waiting)}
              </button>
            )}
          </span>
        ) : null
      }
      actions={
        <div className="flex items-center gap-1">
          <Button size="icon-sm" variant="ghost" aria-label={MAP.search} onClick={openSearch}>
            <Search aria-hidden="true" />
          </Button>
          <div className="flex items-center text-muted-foreground text-xs @max-lg/pane:hidden">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={MAP.zoomOut}
              onClick={() => zoomBy(-1)}
            >
              <Minus aria-hidden="true" />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              title={MAP.full}
              className="px-0 font-normal text-xs"
              onClick={zoomFull}
            >
              <ZoomNumber camera={camera} />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={MAP.zoomIn}
              onClick={() => zoomBy(1)}
            >
              <Plus aria-hidden="true" />
            </Button>
          </div>
          <Button size="sm" variant="ghost" title={MAP.fitAbout} onClick={() => fitTo()}>
            <Maximize aria-hidden="true" />
            {MAP.fit}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="ghost">
                <Waypoints aria-hidden="true" />
                {MAP.show}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-72">
              <DropdownMenuLabel>{MAP.showAbout}</DropdownMenuLabel>
              {SWITCHED.map((kind) => (
                <DropdownMenuCheckboxItem
                  key={kind}
                  checked={kinds.has(kind)}
                  onSelect={(event) => event.preventDefault()}
                  onCheckedChange={(on) =>
                    save({
                      mapLines: SWITCHED.filter((k) => (k === kind ? on === true : kinds.has(k))),
                    })
                  }
                >
                  <span className="grid">
                    {MAP.lines[kind]}
                    <span className="text-muted-foreground text-xs">{MAP.linesAbout[kind]}</span>
                  </span>
                </DropdownMenuCheckboxItem>
              ))}
              <p className="px-2 py-1.5 text-muted-foreground text-xs">
                {drawn.more > 0 ? MAP.more(drawn.more) : MAP.ofOne}
              </p>
              <DropdownMenuSeparator />
              {/* A phone shows the places that were made at a desk. */}
              {!phone && (
                <DropdownMenuItem disabled={scene.nodes.length === 0} onSelect={tidy}>
                  <span className="grid">
                    {MAP.tidy}
                    <span className="text-muted-foreground text-xs">{MAP.tidyAbout}</span>
                  </span>
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                onSelect={() =>
                  void navigate({ to: '/sessions/{-$id}', params: { id: undefined } })
                }
              >
                {MAP.asList}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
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
              const [first] = hits ?? [];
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
        view={view}
        drawing={drawing}
        cards={
          <MapCards
            keys={view.cards}
            scene={scene}
            step={view.step}
            near={near}
            previews={previews}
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
        {!phone && <Minimap camera={camera} scene={scene} />}
        {ready && scene.nodes.length === 0 && (
          <div data-map-over="" className="absolute inset-0 grid place-items-center">
            <EmptyState title={MAP.empty} icon={Network}>
              {MAP.emptyAbout}
            </EmptyState>
          </div>
        )}
        {/* Never on the buttons of what a session asks. */}
        {answering === null && (
          <EdgeChips
            camera={camera}
            scene={scene}
            onGo={(n) => goTo(n, Math.max(camera.now.zoom, 0.63))}
          />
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
              menuFor(sheeted, null);
            }}
            onOpen={() => open(sheeted)}
            onClose={() => setSheet(null)}
            onLeft={() => {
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
