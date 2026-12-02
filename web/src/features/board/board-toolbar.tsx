import { Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { ProjectCount } from '@/lib/board';
import type { BoardSearch, BoardSearchInput } from '@/lib/search';

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

export function BoardToolbar({
  search,
  projects,
  showHiddenToggle,
  onChange,
}: {
  search: BoardSearch;
  projects: ProjectCount[];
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

  const project = search.project ?? '';
  const listed = projects.some((p) => p.project === project);

  return (
    <search className="flex flex-wrap items-center gap-x-4 gap-y-2.5 md:ml-auto">
      <div className="relative w-full sm:w-52">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          ref={inputRef}
          type="search"
          aria-label="Find a session"
          placeholder="Find a session"
          aria-keyshortcuts="/"
          className="pl-8"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            onChange({ q: event.target.value });
          }}
        />
      </div>
      <NativeSelect
        aria-label="Project"
        className="w-full sm:w-auto sm:max-w-56"
        value={project}
        onChange={(event) => onChange({ project: event.target.value })}
      >
        <NativeSelectOption value="">All projects</NativeSelectOption>
        {!listed && project && (
          <NativeSelectOption value={project}>{`${project} (0)`}</NativeSelectOption>
        )}
        {projects.map((p) => (
          <NativeSelectOption key={p.project} value={p.project}>
            {`${p.project} (${p.count})`}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      <div className="flex items-center gap-2">
        <Checkbox
          id="board-evidence"
          checked={search.evidence ?? false}
          onCheckedChange={(checked) => onChange({ evidence: checked === true })}
        />
        <Label htmlFor="board-evidence" className="text-muted-foreground">
          Only with something to show
        </Label>
      </div>
      {showHiddenToggle && (
        <div className="flex items-center gap-2">
          <Checkbox
            id="board-hidden"
            checked={search.hidden ?? false}
            onCheckedChange={(checked) => onChange({ hidden: checked === true })}
          />
          <Label htmlFor="board-hidden" className="text-muted-foreground">
            Hidden too
          </Label>
        </div>
      )}
      <div className="flex flex-wrap gap-2.5">
        <ToggleGroup
          type="single"
          aria-label="Group by"
          value={search.group ?? 'sessions'}
          onValueChange={(value) => {
            if (value === 'sessions' || value === 'tickets') onChange({ group: value });
          }}
        >
          <ToggleGroupItem value="sessions">Sessions</ToggleGroupItem>
          <ToggleGroupItem value="tickets">Tickets</ToggleGroupItem>
        </ToggleGroup>
        <ToggleGroup
          type="single"
          aria-label="Layout"
          value={search.layout ?? 'board'}
          onValueChange={(value) => {
            if (value === 'board' || value === 'list') onChange({ layout: value });
          }}
        >
          <ToggleGroupItem value="board">Board</ToggleGroupItem>
          <ToggleGroupItem value="list">List</ToggleGroupItem>
        </ToggleGroup>
      </div>
    </search>
  );
}
