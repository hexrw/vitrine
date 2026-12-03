import { EyeOff, Images, LayoutGrid, List, Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Toggle } from '@/components/ui/toggle';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { ProjectCount } from '@/lib/board';
import type { BoardSearch, BoardSearchInput } from '@/lib/search';
import { useShortcuts } from '../shortcuts/registry';
import { ProjectPicker } from './project-picker';

/** A segmented control: equal segments in a grey track, the chosen one under a sliding thumb (app.css). */
const SEGMENTED = 'segmented grid auto-cols-fr grid-flow-col';

const countLabel = (n: number, tickets: boolean) =>
  `${n} ${tickets ? (n === 1 ? 'entry' : 'entries') : n === 1 ? 'session' : 'sessions'}`;

export function BoardToolbar({
  search,
  projects,
  shown,
  showHiddenToggle,
  onChange,
}: {
  search: BoardSearch;
  projects: ProjectCount[];
  /** How many cards or rows the filters let through. */
  shown: number;
  showHiddenToggle: boolean;
  onChange: (patch: BoardSearchInput) => void;
}) {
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

  const tickets = search.group === 'tickets';

  return (
    <search className="mt-5 mb-6 block">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-3">
        <ToggleGroup
          type="single"
          aria-label="Group by"
          variant="default"
          size="sm"
          spacing={0.5}
          value={tickets ? 'tickets' : 'sessions'}
          onValueChange={(value) => {
            if (value === 'sessions' || value === 'tickets') onChange({ group: value });
          }}
          className={SEGMENTED}
        >
          <ToggleGroupItem value="sessions" className="h-7.5 px-3.5">
            Sessions
          </ToggleGroupItem>
          <ToggleGroupItem value="tickets" className="h-7.5 px-3.5">
            Tickets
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
            className="rounded-full border-transparent bg-fill pl-10 focus-visible:bg-card"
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
          className="chip bg-fill px-3.5"
        >
          <Images aria-hidden="true" />
          With something to show
        </Toggle>
        {showHiddenToggle && (
          <Toggle
            pressed={search.hidden ?? false}
            onPressedChange={(pressed) => onChange({ hidden: pressed })}
            className="chip bg-fill px-3.5"
          >
            <EyeOff aria-hidden="true" />
            Hidden too
          </Toggle>
        )}
        <div className="ml-auto flex items-center gap-3">
          <span className="text-muted-foreground max-sm:sr-only" aria-live="polite">
            {countLabel(shown, tickets)}
          </span>
          <ToggleGroup
            type="single"
            aria-label="Layout"
            variant="default"
            size="sm"
            spacing={0.5}
            value={search.layout ?? 'board'}
            onValueChange={(value) => {
              if (value === 'board' || value === 'list') onChange({ layout: value });
            }}
            className={SEGMENTED}
          >
            <Tooltip>
              <TooltipTrigger asChild>
                <ToggleGroupItem value="board" aria-label="Board" className="h-7.5 px-3">
                  <LayoutGrid aria-hidden="true" />
                </ToggleGroupItem>
              </TooltipTrigger>
              <TooltipContent>Board</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <ToggleGroupItem value="list" aria-label="List" className="h-7.5 px-3">
                  <List aria-hidden="true" />
                </ToggleGroupItem>
              </TooltipTrigger>
              <TooltipContent>List</TooltipContent>
            </Tooltip>
          </ToggleGroup>
        </div>
      </div>
    </search>
  );
}
