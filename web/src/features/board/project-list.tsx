import type { ProjectRef } from '@shared/types';
import { Check } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { IconMark } from '@/components/icon-mark';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import type { ProjectCount } from '@/lib/board';
import { cn } from '@/lib/utils';

interface Choice {
  value: string;
  label: string;
  count: number | null;
  ref?: ProjectRef;
}

/** A project's name contains what was typed, anywhere in it. */
const contains = (label: string, search: string) =>
  label.toLowerCase().includes(search.toLowerCase().trim()) ? 1 : 0;

/** The projects to choose from, inside the picker's popover; the current one comes marked. */
export default function ProjectList({
  projects,
  value,
  onChoose,
}: {
  projects: readonly ProjectCount[];
  value: string;
  onChoose: (project: string) => void;
}) {
  const listed = projects.some((p) => p.project === value);
  const choices: Choice[] = [
    { value: '', label: 'All projects', count: null },
    ...(!listed && value ? [{ value, label: value, count: 0 }] : []),
    ...projects.map((p) => ({ value: p.project, label: p.project, count: p.count, ref: p.ref })),
  ];
  const current = choices.find((c) => c.value === value) ?? choices[0];
  // Typing filters at once: the field takes the focus as the list arrives (it may load after
  // the popover opened, when the popover has already focused itself), as a stock combobox does.
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => input.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <Command loop defaultValue={current?.label} filter={contains} className="bg-transparent">
      <CommandInput ref={input} aria-label="Find a project" placeholder="Find a project" />
      <CommandList className="max-h-[min(20rem,50dvh)] overscroll-contain">
        <CommandEmpty>No project matches.</CommandEmpty>
        <CommandGroup>
          {choices.map((choice) => (
            <CommandItem
              key={choice.value || '(all)'}
              value={choice.label}
              onSelect={() => onChoose(choice.value)}
            >
              <Check
                aria-hidden="true"
                className={cn(choice.value === value ? 'opacity-100' : 'opacity-0')}
              />
              {choice.ref && (
                <IconMark
                  icon={choice.ref.icon}
                  label={choice.ref.name}
                  seed={choice.ref.name}
                  size="xs"
                />
              )}
              <span className="min-w-0 flex-1 truncate">{choice.label}</span>
              {choice.count !== null && (
                <span className="text-muted-foreground text-xs tabular-nums">{choice.count}</span>
              )}
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  );
}
