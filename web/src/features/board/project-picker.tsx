import { ChevronsUpDown } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { ProjectCount } from '@/lib/board';

// The searchable list (cmdk) loads when the pointer or focus comes to the button, not with the board.
const loadList = () => import('./project-list');
const ProjectList = lazy(loadList);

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
  const label = value || 'All projects';

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="secondary"
          role="combobox"
          aria-expanded={open}
          aria-label={`Project: ${label}`}
          onPointerEnter={() => void loadList()}
          onFocus={() => void loadList()}
          className="min-w-0 flex-1 justify-between font-normal sm:w-56 sm:flex-none"
        >
          <span className="truncate">{label}</span>
          <ChevronsUpDown aria-hidden="true" className="opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-0">
        <Suspense fallback={<p className="px-3 py-6 text-center text-muted-foreground">Loading</p>}>
          <ProjectList
            projects={projects}
            value={value}
            onChoose={(project) => {
              onChange(project);
              setOpen(false);
            }}
          />
        </Suspense>
      </PopoverContent>
    </Popover>
  );
}
