import { LayoutGrid, List, Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Segmented, SegmentedItem } from '@/components/ui/segmented';
import { Switch } from '@/components/ui/switch';
import type { ProjectCount } from '@/lib/board';
import type { BoardSearch, BoardSearchInput } from '@/lib/search';
import { ProjectPicker } from './project-picker';

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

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

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTyping(event.target)) return;
      event.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const tickets = search.group === 'tickets';

  return (
    <search className="mt-5 mb-6 block">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <Segmented
          aria-label="Group by"
          value={tickets ? 'tickets' : 'sessions'}
          onValueChange={(value) => {
            if (value === 'sessions' || value === 'tickets') onChange({ group: value });
          }}
        >
          <SegmentedItem value="sessions">Sessions</SegmentedItem>
          <SegmentedItem value="tickets">Tickets</SegmentedItem>
        </Segmented>
        <div className="relative w-full sm:w-64">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            ref={inputRef}
            type="search"
            aria-label="Find a session"
            placeholder="Find a session"
            aria-keyshortcuts="/"
            className="pl-9"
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
        <div className="flex items-center gap-2">
          <Switch
            id="board-evidence"
            checked={search.evidence ?? false}
            onCheckedChange={(checked) => onChange({ evidence: checked })}
          />
          <Label htmlFor="board-evidence" className="font-normal">
            With something to show
          </Label>
        </div>
        {showHiddenToggle && (
          <div className="flex items-center gap-2">
            <Switch
              id="board-hidden"
              checked={search.hidden ?? false}
              onCheckedChange={(checked) => onChange({ hidden: checked })}
            />
            <Label htmlFor="board-hidden" className="font-normal">
              Hidden too
            </Label>
          </div>
        )}
        <div className="ml-auto flex items-center gap-3">
          <span className="text-muted-foreground" aria-live="polite">
            {countLabel(shown, tickets)}
          </span>
          <Segmented
            aria-label="Layout"
            value={search.layout ?? 'board'}
            onValueChange={(value) => {
              if (value === 'board' || value === 'list') onChange({ layout: value });
            }}
          >
            <SegmentedItem value="board" aria-label="Board" title="Board" className="px-3">
              <LayoutGrid aria-hidden="true" />
            </SegmentedItem>
            <SegmentedItem value="list" aria-label="List" title="List" className="px-3">
              <List aria-hidden="true" />
            </SegmentedItem>
          </Segmented>
        </div>
      </div>
    </search>
  );
}
