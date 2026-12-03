import { Check, ChevronsUpDown, Search } from 'lucide-react';
import { type KeyboardEvent, useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import type { ProjectCount } from '@/lib/board';
import { cn } from '@/lib/utils';

interface Choice {
  value: string;
  label: string;
  count: number | null;
}

/**
 * The project filter as a combobox: a button that opens a searchable list of
 * projects with their session counts. Arrows move, Enter chooses, Escape closes.
 */
export function ProjectPicker({
  projects,
  value,
  onChange,
}: {
  projects: readonly ProjectCount[];
  value: string;
  onChange: (project: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const id = useId();

  const listed = projects.some((p) => p.project === value);
  const choices: Choice[] = [
    { value: '', label: 'All projects', count: null },
    ...(!listed && value ? [{ value, label: value, count: 0 }] : []),
    ...projects.map((p) => ({ value: p.project, label: p.project, count: p.count })),
  ];
  const words = query.toLowerCase().trim();
  const shown = words ? choices.filter((c) => c.label.toLowerCase().includes(words)) : choices;
  const at = Math.min(active, Math.max(0, shown.length - 1));

  const choose = (choice: Choice | undefined) => {
    if (!choice) return;
    onChange(choice.value);
    setOpen(false);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const by = event.key === 'ArrowDown' ? 1 : -1;
      setActive((at + by + shown.length) % Math.max(1, shown.length));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(shown[at]);
    }
  };

  const current = choices.find((c) => c.value === value) ?? choices[0];

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setQuery('');
          setActive(
            Math.max(
              0,
              choices.findIndex((c) => c.value === value),
            ),
          );
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-label={`Project: ${current?.label ?? 'All projects'}`}
          className="w-full justify-between font-normal sm:w-56"
        >
          <span className="truncate">{current?.label ?? 'All projects'}</span>
          <ChevronsUpDown aria-hidden="true" className="opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="flex flex-col">
        <PopoverTitle className="sr-only">Choose a project</PopoverTitle>
        <div className="flex items-center gap-2 border-b px-3">
          <Search aria-hidden="true" className="size-4 shrink-0 opacity-50" />
          <input
            aria-label="Find a project"
            role="combobox"
            aria-expanded="true"
            aria-controls={`${id}-list`}
            aria-activedescendant={shown[at] ? `${id}-${at}` : undefined}
            placeholder="Find a project"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
            className="h-10 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </div>
        <div
          id={`${id}-list`}
          role="listbox"
          aria-label="Projects"
          className="min-h-0 overflow-y-auto overscroll-contain p-1"
        >
          {shown.length === 0 && (
            <p className="px-3 py-6 text-center text-muted-foreground text-sm">
              No project matches.
            </p>
          )}
          {shown.map((choice, i) => (
            // biome-ignore lint/a11y/useKeyWithClickEvents: the search field drives the keyboard (aria-activedescendant)
            <div
              key={choice.value || '(all)'}
              id={`${id}-${i}`}
              role="option"
              tabIndex={-1}
              aria-selected={choice.value === value}
              data-active={i === at ? '' : undefined}
              onPointerMove={() => setActive(i)}
              onClick={() => choose(choice)}
              className={cn(
                'flex cursor-default select-none items-center gap-2 rounded-lg px-2.5 py-2 text-sm outline-none',
                'data-[active]:bg-accent',
              )}
            >
              <Check
                aria-hidden="true"
                className={cn(
                  'size-4 shrink-0',
                  choice.value === value ? 'opacity-100' : 'opacity-0',
                )}
              />
              <span className="min-w-0 flex-1 truncate">{choice.label}</span>
              {choice.count !== null && (
                <span className="text-muted-foreground text-xs tabular-nums">{choice.count}</span>
              )}
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
