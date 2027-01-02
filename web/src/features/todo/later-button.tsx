// "Later": puts the item shown, or the selected ones, off until a time chosen under it.
import { AlarmClock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { LATER } from '@/lib/glossary-todo';
import { keyShortcut } from '@/lib/row-menu';
import { laterChoices } from '@/lib/todo-later';
import { KeyMark } from './todo-parts';

export function LaterButton({
  act = 'later',
  count,
  disabled,
  className,
  onChoose,
}: {
  /** What the page's `l` presses: the detail's, or the one for the selected items. */
  act?: 'later' | 'later-many';
  /** How many it puts off, over the list. */
  count?: number;
  disabled?: boolean;
  className?: string;
  /** One of laterChoices' args. */
  onChoose: (arg: string) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-act={act}
          disabled={disabled}
          className={className}
          aria-keyshortcuts={keyShortcut({ shortcut: 'todo.later' })}
        >
          <AlarmClock aria-hidden="true" />
          {count === undefined ? LATER.name : `${LATER.name} (${count})`}
          <KeyMark shortcut="todo.later" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {laterChoices(Date.now(), true).map((c) => (
          <DropdownMenuItem
            key={c.arg}
            className="pointer-coarse:min-h-11"
            onSelect={() => onChoose(c.arg ?? '')}
          >
            {c.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
