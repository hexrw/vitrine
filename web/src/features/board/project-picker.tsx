import { ChevronsUpDown } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { LazyPopover } from '@/components/lazy-popover';
import { Button } from '@/components/ui/button';
import type { ProjectCount } from '@/lib/board';
import { cn } from '@/lib/utils';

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
  modal,
  className,
}: {
  projects: readonly ProjectCount[];
  value: string;
  onChange: (project: string) => void;
  /** Inside a sheet (the board's controls on a phone). */
  modal?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const label = value || 'All projects';

  return (
    <LazyPopover
      open={open}
      onOpenChange={setOpen}
      modal={modal}
      align="start"
      className="w-72 p-0"
      onWarm={() => void loadList()}
      trigger={(props) => (
        <Button
          {...props}
          variant="secondary"
          size="sm"
          role="combobox"
          aria-label={`Project: ${label}`}
          className={cn(
            'min-w-28 flex-1 justify-between font-normal sm:w-56 sm:flex-none',
            className,
          )}
        >
          <span className="truncate">{label}</span>
          <ChevronsUpDown aria-hidden="true" className="opacity-50" />
        </Button>
      )}
    >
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
    </LazyPopover>
  );
}
