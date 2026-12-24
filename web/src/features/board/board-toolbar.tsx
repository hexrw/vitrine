import type { Density } from '@shared/types';
import {
  Archive,
  CircleCheck,
  CircleDot,
  Columns3,
  Images,
  LayoutGrid,
  List,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { LazyPopover } from '@/components/lazy-popover';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Toggle } from '@/components/ui/toggle';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { type BoardSort, type ProjectCount, SORT_LABEL } from '@/lib/board';
import { GROUP_BY, GROUP_LABEL, LAYOUT_LABEL, WAITING_FOR_CHECK } from '@/lib/glossary';
import { type BoardSearch, type BoardSearchInput, type BoardView, layoutOf } from '@/lib/search';
import { useShortcuts } from '../shortcuts/registry';
import { ProjectPicker } from './project-picker';

/** A segmented control: equal segments in a grey track, the chosen one under a sliding thumb (app.css). */
const SEGMENTED = 'segmented grid auto-cols-fr grid-flow-col';

// The form inside loads when the pointer or focus comes to the button, not with the board.
const loadForm = () => import('./view-options');
const ViewOptionsForm = lazy(loadForm);

/** How the cards are ordered and how dense they are: preferences, not filters. */
function ViewOptions({
  sort,
  density,
  onSort,
  onDensity,
}: {
  sort: BoardSort;
  density: Density;
  onSort: (sort: BoardSort) => void;
  onDensity: (density: Density) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <LazyPopover
      open={open}
      onOpenChange={setOpen}
      align="end"
      className="grid w-80 gap-4 p-4"
      onWarm={() => void loadForm()}
      trigger={(props) => (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button {...props} variant="secondary" size="sm" className="h-8 gap-1.5 px-3">
              <SlidersHorizontal aria-hidden="true" />
              <span className="max-md:sr-only">{SORT_LABEL[sort]}</span>
            </Button>
          </TooltipTrigger>
          <TooltipContent>Order and density</TooltipContent>
        </Tooltip>
      )}
    >
      <Suspense fallback={<p className="py-6 text-center text-muted-foreground">Loading</p>}>
        <ViewOptionsForm sort={sort} density={density} onSort={onSort} onDensity={onDensity} />
      </Suspense>
    </LazyPopover>
  );
}

export function BoardToolbar({
  search,
  view,
  projects,
  shown,
  showHiddenToggle,
  unread,
  toCheck = 0,
  sort,
  density,
  onSort,
  onDensity,
  onChange,
}: {
  search: BoardSearch;
  /** The layout and grouping shown (the URL's, or the owner's default). */
  view: BoardView;
  projects: ProjectCount[];
  /** How many sessions the filters let through, and in how many cards. */
  shown: string;
  showHiddenToggle: boolean;
  /** Sessions with something new, for the Unread chip. */
  unread: number;
  /** Sessions reported done that wait for the owner's check; the chip shows while there are any. */
  toCheck?: number;
  sort: BoardSort;
  density: Density;
  onSort: (sort: BoardSort) => void;
  onDensity: (density: Density) => void;
  onChange: (patch: BoardSearchInput) => void;
}) {
  // Controls only: cheaper to draw again than to memoize.
  'use no memo';
  const inputRef = useRef<HTMLInputElement>(null);
  // The box keeps what is typed and the URL follows it. While nobody types in it,
  // the box follows the URL instead (back, forward, "clear the filters").
  const query = search.q ?? '';
  const [text, setText] = useState(query);
  useEffect(() => {
    if (document.activeElement !== inputRef.current) setText(query);
  }, [query]);

  useShortcuts('board', {
    'board.search': () => {
      inputRef.current?.focus();
      inputRef.current?.select();
    },
  });

  const tickets = view.group === 'tickets';

  return (
    <search className="mt-4 mb-5 block">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-3">
        <ToggleGroup
          type="single"
          aria-label={GROUP_BY}
          variant="default"
          size="sm"
          spacing={0.5}
          value={tickets ? 'tickets' : 'sessions'}
          onValueChange={(value) => {
            if (value === 'sessions' || value === 'tickets') onChange({ group: value });
          }}
          className={SEGMENTED}
        >
          <ToggleGroupItem value="tickets" className="h-7.5 px-3.5">
            {GROUP_LABEL.tickets}
          </ToggleGroupItem>
          <ToggleGroupItem value="sessions" className="h-7.5 px-3.5">
            {GROUP_LABEL.sessions}
          </ToggleGroupItem>
        </ToggleGroup>
        <div className="relative w-full max-sm:order-first sm:w-64">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            ref={inputRef}
            type="search"
            aria-label="Find a session"
            placeholder="Find a session"
            aria-keyshortcuts="/"
            className="h-8 rounded-full border-transparent bg-fill pl-10 focus-visible:bg-card"
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              onChange({ q: event.target.value });
            }}
          />
        </div>
        <ProjectPicker
          projects={projects}
          value={search.project ?? ''}
          onChange={(project) => onChange({ project })}
        />
        <Toggle
          pressed={search.evidence ?? false}
          onPressedChange={(pressed) => onChange({ evidence: pressed })}
          className="chip h-7 bg-fill px-3"
        >
          <Images aria-hidden="true" />
          With something to show
        </Toggle>
        <Toggle
          pressed={search.unread ?? false}
          onPressedChange={(pressed) => onChange({ unread: pressed })}
          className="chip h-7 bg-fill px-3"
        >
          <CircleDot aria-hidden="true" />
          Unread
          {unread > 0 && <span className="font-normal tabular-nums opacity-75">{unread}</span>}
        </Toggle>
        {(toCheck > 0 || search.check) && (
          <Toggle
            pressed={search.check ?? false}
            onPressedChange={(pressed) => onChange({ check: pressed })}
            className="chip h-7 bg-fill px-3"
          >
            <CircleCheck aria-hidden="true" />
            {WAITING_FOR_CHECK}
            <span className="font-normal tabular-nums opacity-75">{toCheck}</span>
          </Toggle>
        )}
        {showHiddenToggle && (
          <Toggle
            pressed={search.hidden ?? false}
            onPressedChange={(pressed) => onChange({ hidden: pressed })}
            className="chip h-7 bg-fill px-3"
          >
            <Archive aria-hidden="true" />
            Archived
          </Toggle>
        )}
        <div className="ml-auto flex items-center gap-3">
          <span className="text-muted-foreground max-sm:sr-only" aria-live="polite">
            {shown}
          </span>
          <ViewOptions sort={sort} density={density} onSort={onSort} onDensity={onDensity} />
          <ToggleGroup
            type="single"
            aria-label="Layout"
            variant="default"
            size="sm"
            spacing={0.5}
            value={view.layout}
            onValueChange={(value) => {
              const layout = layoutOf(value);
              if (layout) onChange({ layout });
            }}
            className={SEGMENTED}
          >
            <Tooltip>
              <TooltipTrigger asChild>
                <ToggleGroupItem
                  value="board"
                  aria-label={LAYOUT_LABEL.board}
                  className="h-7.5 px-3"
                >
                  <LayoutGrid aria-hidden="true" />
                </ToggleGroupItem>
              </TooltipTrigger>
              <TooltipContent>{LAYOUT_LABEL.board}</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <ToggleGroupItem
                  value="columns"
                  aria-label={LAYOUT_LABEL.columns}
                  className="h-7.5 px-3"
                >
                  <Columns3 aria-hidden="true" />
                </ToggleGroupItem>
              </TooltipTrigger>
              <TooltipContent>{LAYOUT_LABEL.columns}</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <ToggleGroupItem value="list" aria-label={LAYOUT_LABEL.list} className="h-7.5 px-3">
                  <List aria-hidden="true" />
                </ToggleGroupItem>
              </TooltipTrigger>
              <TooltipContent>{LAYOUT_LABEL.list}</TooltipContent>
            </Tooltip>
          </ToggleGroup>
        </div>
      </div>
    </search>
  );
}
