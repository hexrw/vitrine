// The sessions in Vitrine's terminals, in the owner's order: each with its state and Claude's
// status, a menu (rename, stop or wake, the session page, remove) and a handle to drag it
// elsewhere (Space on the handle, then the arrows, from the keyboard).
import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { HostedSession } from '@shared/types';
import { Link } from '@tanstack/react-router';
import { Ellipsis, ExternalLink, GripVertical, Pencil, Play, Square, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { StatusDot } from '@/components/status-dot';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { TERMINAL } from '@/lib/glossary-terminal';
import { hostedLook, hostedTitle, shortPath } from '@/lib/hosted';
import { moveId } from '@/lib/reorder';
import { cn } from '@/lib/utils';

export interface SessionListActions {
  open(session: HostedSession): void;
  rename(session: HostedSession, title: string | null): void;
  stop(session: HostedSession): void;
  wake(session: HostedSession): void;
  remove(session: HostedSession): void;
  reorder(ids: string[]): void;
}

export function SessionList({
  sessions,
  selected,
  actions,
  daemon,
  renaming,
  onRenaming,
}: {
  sessions: readonly HostedSession[];
  selected: string | null;
  actions: SessionListActions;
  /** Without the daemon, nothing can be stopped or woken. */
  daemon: boolean;
  /** The session whose title is being edited in place. */
  renaming: string | null;
  onRenaming: (id: string | null) => void;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const ids = sessions.map((s) => s.id);
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    actions.reorder(moveId(ids, String(active.id), String(over.id)));
  };

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <ul aria-label={TERMINAL.list} className="grid gap-0.5">
          {sessions.map((s) => (
            <Row
              key={s.id}
              session={s}
              active={s.id === selected}
              renaming={renaming === s.id}
              setRenaming={(on) => onRenaming(on ? s.id : null)}
              actions={actions}
              daemon={daemon}
            />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}

function Row({
  session,
  active,
  renaming,
  setRenaming,
  actions,
  daemon,
}: {
  session: HostedSession;
  active: boolean;
  renaming: boolean;
  setRenaming: (on: boolean) => void;
  actions: SessionListActions;
  daemon: boolean;
}) {
  const sortable = useSortable({ id: session.id });
  const look = hostedLook(session);
  const title = hostedTitle(session);
  const running = session.state === 'running';
  const style = {
    transform: CSS.Translate.toString(sortable.transform),
    transition: sortable.transition,
  };

  return (
    <li
      ref={sortable.setNodeRef}
      style={style}
      className={cn('relative', sortable.isDragging && 'z-10 opacity-90')}
    >
      <div
        data-active={active}
        className={cn(
          'group/row relative flex items-center rounded-xl transition-colors',
          'hover:bg-fill/60 data-[active=true]:bg-fill',
          sortable.isDragging && 'bg-card shadow-md',
        )}
      >
        <button
          type="button"
          ref={sortable.setActivatorNodeRef}
          {...sortable.attributes}
          {...sortable.listeners}
          aria-label={`${TERMINAL.reorder}: ${title}`}
          title={TERMINAL.reorder}
          className="absolute top-1/2 left-0 grid h-8 w-4 -translate-y-1/2 cursor-grab place-items-center rounded text-muted-foreground opacity-0 outline-none focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/50 group-hover/row:opacity-100 active:cursor-grabbing max-md:hidden"
        >
          <GripVertical aria-hidden="true" className="size-3.5" />
        </button>
        {renaming ? (
          <RenameField
            title={session.title ?? ''}
            placeholder={title}
            onDone={(next) => {
              setRenaming(false);
              if (next !== null) actions.rename(session, next.trim() || null);
            }}
          />
        ) : (
          <Link
            to="/terminals/{-$id}"
            params={{ id: session.id }}
            data-session-link=""
            data-active={active}
            aria-current={active ? 'page' : undefined}
            onClick={() => actions.open(session)}
            className="flex min-w-0 flex-1 items-start gap-2.5 rounded-xl py-2.5 pr-9 pl-4 text-foreground no-underline outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <StatusDot status={look.dot} className="mt-[5px]" />
            <span className="grid min-w-0 flex-1 gap-0.5">
              <span className="truncate font-medium leading-5">{title}</span>
              <span
                className={cn(
                  'truncate text-xs leading-4',
                  look.needsYou ? 'text-waiting-ink' : 'text-muted-foreground',
                )}
              >
                {look.needsYou
                  ? `${look.label}${session.waitingFor ? ` · ${session.waitingFor}` : ''}`
                  : `${look.label} · ${shortPath(session.cwd)}`}
              </span>
            </span>
          </Link>
        )}
        {!renaming && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`${title}: more`}
                className="absolute top-1/2 right-1 size-7 -translate-y-1/2 text-muted-foreground opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 group-data-[active=true]/row:opacity-100 max-md:opacity-100"
              >
                <Ellipsis aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-48">
              <DropdownMenuItem onSelect={() => setRenaming(true)}>
                <Pencil aria-hidden="true" /> {TERMINAL.rename}
              </DropdownMenuItem>
              {running ? (
                <DropdownMenuItem disabled={!daemon} onSelect={() => actions.stop(session)}>
                  <Square aria-hidden="true" /> {TERMINAL.stop}
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem disabled={!daemon} onSelect={() => actions.wake(session)}>
                  <Play aria-hidden="true" />{' '}
                  {session.state === 'sleeping' ? TERMINAL.wake : TERMINAL.resume}
                </DropdownMenuItem>
              )}
              {session.claudeSessionId && (
                <DropdownMenuItem asChild>
                  <Link to="/s/$id" params={{ id: session.claudeSessionId }}>
                    <ExternalLink aria-hidden="true" /> {TERMINAL.openSessionPage}
                  </Link>
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => actions.remove(session)}>
                <Trash2 aria-hidden="true" /> {TERMINAL.remove}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </li>
  );
}

/** The title in place: Enter or leaving the field saves it, Esc puts it back. */
function RenameField({
  title,
  placeholder,
  onDone,
}: {
  title: string;
  placeholder: string;
  onDone: (title: string | null) => void;
}) {
  const [value, setValue] = useState(title);
  // Once: Esc or Enter unmounts the field, which may blur it after.
  const done = useRef(false);
  const finish = (next: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(next);
  };
  return (
    <form
      className="flex-1 py-1.5 pr-1.5 pl-3"
      onSubmit={(event) => {
        event.preventDefault();
        finish(value);
      }}
    >
      <Input
        autoFocus
        aria-label={TERMINAL.rename}
        value={value}
        placeholder={placeholder}
        onChange={(event) => setValue(event.target.value)}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={() => finish(value === title ? null : value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            finish(null);
          }
        }}
        className="h-8"
      />
    </form>
  );
}
