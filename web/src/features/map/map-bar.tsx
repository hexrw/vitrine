// What the Map's bar says and does (map-page.tsx): how many work and wait, or how many are chosen for
// one message; All screens, the search, the zoom, Fit, and Show with the lines, Tidy up and the way to the list. A phone's
// bar holds the half of it: what waits as its mark and a number, each button as its icon, and
// while several are chosen nothing but what is done with them.
import {
  Grid3x3,
  LayoutGrid,
  List,
  Maximize,
  Minus,
  Plus,
  Search,
  Waypoints,
  X,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { StateShape } from '@/components/state-shape';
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
import { MAP, MAP_SEVERAL } from '@/lib/glossary-map';
import { LIFECYCLE } from '@/lib/glossary-terminal';
import { type Relation, SWITCHED } from '@/lib/map/lines';
import type { Scene } from '@/lib/map/scene';
import { cn } from '@/lib/utils';
import type { MapCamera } from './map-camera';
import { ZoomNumber } from './map-overlay';

export function MapCount({
  phone,
  scene,
  picked,
  onNext,
  onWrite,
  onClear,
}: {
  phone: boolean;
  scene: Scene;
  /** How many are chosen for one message. */
  picked: number;
  /** To the next that waits. */
  onNext: () => void;
  onWrite: () => void;
  onClear: () => void;
}): ReactNode {
  if (picked > 0) {
    return (
      <span
        role="toolbar"
        aria-label={LIFECYCLE.choiceLabel}
        data-map-picked={picked}
        className="flex items-center gap-1"
      >
        <span aria-live="polite" className="pr-1">
          {LIFECYCLE.selected(picked)}
        </span>
        <Button size="sm" onClick={onWrite}>
          {MAP_SEVERAL.write(picked)}
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={LIFECYCLE.clearSelection}
          title={LIFECYCLE.clearSelection}
          onClick={onClear}
        >
          <X aria-hidden="true" />
        </Button>
      </span>
    );
  }
  if (scene.nodes.length === 0) return null;
  const waits = MAP.waiting(scene.waiting);
  return (
    <span className="flex items-center gap-2">
      {/* On a narrow bar what waits is what one needs to see. */}
      {!phone && (
        <span className={cn(scene.waiting > 0 && '@max-md/pane:hidden')}>
          {MAP.working(scene.working)}
        </span>
      )}
      {scene.waiting > 0 && (
        <button
          type="button"
          onClick={onNext}
          title={MAP.nextWaiting}
          aria-label={phone ? waits : undefined}
          data-touch=""
          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-sm text-waiting-ink tabular-nums outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        >
          {phone ? (
            <>
              <StateShape shape="waiting" />
              {scene.waiting}
            </>
          ) : (
            waits
          )}
        </button>
      )}
    </span>
  );
}

export function MapActions({
  phone,
  camera,
  empty,
  screens,
  onScreens,
  kinds,
  more,
  onKinds,
  onSearch,
  onZoom,
  onFull,
  onFit,
  onTidy,
  onList,
}: {
  phone: boolean;
  camera: MapCamera;
  /** No session is on the map. */
  empty: boolean;
  /** All screens show. */
  screens: boolean;
  onScreens: () => void;
  /** The lines that show for the whole map. */
  kinds: ReadonlySet<Relation>;
  /** So many of them are left out. */
  more: number;
  onKinds: (kinds: (typeof SWITCHED)[number][]) => void;
  onSearch: () => void;
  onZoom: (direction: 1 | -1) => void;
  onFull: () => void;
  onFit: () => void;
  onTidy: () => void;
  onList: () => void;
}): ReactNode {
  /** An icon alone says its word to a reader and to who rests on it. */
  const only = (word: string) =>
    phone ? ({ size: 'icon-sm', 'aria-label': word } as const) : ({ size: 'sm' } as const);
  return (
    // Under a finger each has its 44 px.
    <div className={cn('flex items-center', phone ? 'gap-3' : 'gap-1')}>
      <Button
        size={phone ? 'icon-sm' : 'sm'}
        variant={screens ? 'secondary' : 'ghost'}
        aria-label={MAP.screens}
        aria-pressed={screens}
        title={screens ? MAP.screensBack : MAP.screensAbout}
        disabled={empty && !screens}
        onClick={onScreens}
      >
        <Grid3x3 aria-hidden="true" />
        {!phone && <span className="@max-md/pane:hidden">{MAP.screens}</span>}
      </Button>
      <Button size="icon-sm" variant="ghost" aria-label={MAP.search} onClick={onSearch}>
        <Search aria-hidden="true" />
      </Button>
      <div className="flex items-center text-muted-foreground text-xs @max-lg/pane:hidden">
        <Button size="icon-sm" variant="ghost" aria-label={MAP.zoomOut} onClick={() => onZoom(-1)}>
          <Minus aria-hidden="true" />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          title={MAP.full}
          className="px-0 font-normal text-xs"
          onClick={onFull}
        >
          <ZoomNumber camera={camera} />
        </Button>
        <Button size="icon-sm" variant="ghost" aria-label={MAP.zoomIn} onClick={() => onZoom(1)}>
          <Plus aria-hidden="true" />
        </Button>
      </div>
      <Button {...only(MAP.fit)} variant="ghost" title={MAP.fitAbout} onClick={onFit}>
        <Maximize aria-hidden="true" />
        {!phone && MAP.fit}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button {...only(MAP.show)} variant="ghost">
            <Waypoints aria-hidden="true" />
            {!phone && MAP.show}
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
                onKinds(SWITCHED.filter((k) => (k === kind ? on === true : kinds.has(k))))
              }
            >
              <span className="grid">
                {MAP.lines[kind]}
                <span className="text-muted-foreground text-xs">{MAP.linesAbout[kind]}</span>
              </span>
            </DropdownMenuCheckboxItem>
          ))}
          <p className="px-2 py-1.5 text-muted-foreground text-xs">
            {more > 0 ? MAP.more(more) : MAP.ofOne}
          </p>
          <DropdownMenuSeparator />
          {/* A phone shows the places that were made at a desk. */}
          {!phone && (
            <DropdownMenuItem disabled={empty} onSelect={onTidy}>
              <LayoutGrid aria-hidden="true" />
              <span className="grid">
                {MAP.tidy}
                <span className="text-muted-foreground text-xs">{MAP.tidyAbout}</span>
              </span>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={onList}>
            <List aria-hidden="true" />
            {MAP.asList}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
