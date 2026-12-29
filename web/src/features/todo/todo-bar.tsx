// To do's bar: its name and count, then at the right the search in the list, its filters, Remind me
// and the page's menu. The views (Open, Closed) stand over the list, once another than the open one
// holds something.
import { Link } from '@tanstack/react-router';
import {
  BellPlus,
  BookOpen,
  CalendarDays,
  Check,
  CheckCheck,
  Ellipsis,
  Hourglass,
  ListChecks,
  MessageCircleQuestion,
  Search,
  Undo2,
  X,
} from 'lucide-react';
import type { RefObject } from 'react';
import { FilterMenu } from '@/components/filter-menu';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Chips } from '@/features/session/insights/parts';
import { escapes } from '@/lib/composing';
import { type FilterGroup, filtersOn } from '@/lib/filter-menu';
import { FILTERS, TODO_PAGE } from '@/lib/glossary';
import { PANEL } from '@/lib/glossary-panel';
import { REMINDERS } from '@/lib/glossary-reminders';
import {
  DEFAULTS,
  DROP,
  LATER,
  MARK_DONE,
  NOTHING_TO_ANSWER,
  TODO_FILTER,
  TODO_PAGE_WORDS,
  TODO_VIEW,
} from '@/lib/glossary-todo';
import { keyHint } from '@/lib/row-menu';
import type { TodoPlace } from '@/lib/todo';
import { cn } from '@/lib/utils';
import { openRemind } from '../reminders/remind-store';
import { LaterButton } from './later-button';
import { ActButton } from './todo-parts';

const ICON = 'shrink-0 text-glass-ink-soft hover:text-glass-ink pointer-coarse:size-11';
const ENTRY = 'text-foreground no-underline pointer-coarse:min-h-11';

/** The page's name, its one h1, and how many lines wait. */
export function BarName({ count }: { count: number | undefined }) {
  return (
    <>
      <h1
        data-page-name=""
        tabIndex={-1}
        className="min-w-0 truncate font-semibold text-sm outline-none"
      >
        {TODO_PAGE}
      </h1>
      {count !== undefined && (
        <span data-todo-count="" className="fact shrink-0">
          {count}
        </span>
      )}
    </>
  );
}

export function BarActions({
  place,
  groups,
  noneToAnswer,
  noneOpen,
  onFind,
  onCloseOlder,
}: {
  place: TodoPlace;
  groups: readonly FilterGroup[];
  noneToAnswer: boolean;
  /** No open item, so none is old either. */
  noneOpen: boolean;
  onFind: () => void;
  onCloseOlder: () => void;
}) {
  const on = filtersOn(groups) > 0;
  return (
    <>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={TODO_FILTER.find}
        title={`${TODO_FILTER.find} (${keyHint({ shortcut: 'todo.find' })})`}
        aria-keyshortcuts="/"
        className={ICON}
        onClick={onFind}
      >
        <Search aria-hidden="true" />
      </Button>
      {/* The filters as an icon: the menu's own button, its words cut at the icon's edge; a dot
          while one is on. */}
      <span
        data-todo-filters=""
        title={`${FILTERS.name} (${keyHint({ shortcut: 'todo.filters' })})`}
        className="relative flex"
      >
        <FilterMenu
          groups={groups}
          className="size-8 justify-start gap-2 overflow-hidden bg-transparent px-2 text-glass-ink-soft hover:bg-fill hover:text-glass-ink pointer-coarse:size-11 pointer-coarse:gap-3.5 pointer-coarse:px-3.5"
        />
        {on && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-1 right-1 size-1.5 rounded-full bg-link pointer-coarse:top-2.5 pointer-coarse:right-2.5"
          />
        )}
      </span>
      <Button
        size="sm"
        variant="outline"
        className="phone:size-11 phone:border-0 phone:bg-transparent phone:px-0"
        onClick={() => openRemind()}
      >
        <BellPlus aria-hidden="true" className="sm:hidden" />
        <span className="max-sm:sr-only">{REMINDERS.remindMe}</span>
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={TODO_PAGE_WORDS.menu}
            title={TODO_PAGE_WORDS.menu}
            className={ICON}
          >
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-56">
          {/* On a phone To do is where it is answered. */}
          <DropdownMenuItem
            asChild
            disabled={noneToAnswer}
            title={noneToAnswer ? NOTHING_TO_ANSWER : undefined}
            className={cn(ENTRY, 'phone:hidden')}
          >
            <Link to="/panel">
              <MessageCircleQuestion aria-hidden="true" />
              {PANEL.from}
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild className={ENTRY}>
            <Link to="/calendar">
              <CalendarDays aria-hidden="true" />
              {REMINDERS.openCalendar}
            </Link>
          </DropdownMenuItem>
          {place === 'open' && (
            <DropdownMenuItem disabled={noneOpen} onSelect={onCloseOlder} className={ENTRY}>
              <ListChecks aria-hidden="true" />
              {TODO_PAGE_WORDS.closeOlder}
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild className={ENTRY}>
            <Link to="/settings" search={{ group: 'retention' }}>
              <Hourglass aria-hidden="true" />
              {TODO_PAGE_WORDS.expiry}
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild className={ENTRY}>
            <Link to="/guide" search={{ page: 'todo/to-do-and-questions' }}>
              <BookOpen aria-hidden="true" />
              {TODO_PAGE_WORDS.about}
            </Link>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

/** The list's views, over it, each with how many it holds where that says something. */
export function Views({
  view,
  views,
  onChange,
  className,
}: {
  view: TodoPlace;
  views: readonly { value: TodoPlace; count?: number }[];
  onChange: (view: TodoPlace) => void;
  className?: string;
}) {
  return (
    <div className={cn('shrink-0 items-center', className)}>
      <Chips
        label={TODO_FILTER.view}
        value={view}
        options={views.map(({ value, count }) => ({
          value,
          title: `${TODO_VIEW[value]} (${keyHint({ shortcut: 'todo.view' })})`,
          label: (
            <>
              {TODO_VIEW[value]}
              {count !== undefined && count > 0 && <span className="fact ml-1">{count}</span>}
            </>
          ),
        }))}
        onChange={onChange}
        className="flex-nowrap"
      />
    </div>
  );
}

/** The field over the list; Escape empties it, then gives the list back. */
export function FindField({
  value,
  field,
  onChange,
  onDone,
  onLeave,
}: {
  value: string;
  field: RefObject<HTMLInputElement | null>;
  onChange: (value: string) => void;
  /** Enter: on to the first line found. */
  onDone: () => void;
  /** The field goes, and with it what it keeps out. */
  onLeave: () => void;
}) {
  return (
    <div className="flex shrink-0 items-center gap-1 px-2 py-1">
      <Input
        ref={field}
        autoFocus
        value={value}
        enterKeyHint="search"
        aria-label={TODO_FILTER.find}
        placeholder={TODO_FILTER.findHint}
        className="h-7 phone:h-11"
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') onDone();
          else if (escapes(event.nativeEvent)) {
            if (value) onChange('');
            else onLeave();
          } else return;
          event.preventDefault();
        }}
      />
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={TODO_FILTER.clear}
        title={TODO_FILTER.clear}
        className="size-7 text-muted-foreground pointer-coarse:size-11"
        onClick={onLeave}
      >
        <X aria-hidden="true" />
      </Button>
    </div>
  );
}

/** What acts on the selected items, over the list while any is selected. */
export function SelectionBar({
  chosen,
  all,
  pending,
  onAll,
  onClose,
  onLater,
  onBack,
  defaults,
  onDefaults,
  onClear,
}: {
  chosen: number;
  /** How many items the list shows. */
  all: number;
  pending: boolean;
  onAll: (on: boolean) => void;
  onClose: (state: 'done' | 'dropped') => void;
  onLater: (arg: string) => void;
  /** Brings them back, in the view of what was put off. */
  onBack: (() => void) | null;
  /** How many of them are questions with a default. */
  defaults: number;
  onDefaults: () => void;
  onClear: () => void;
}) {
  return (
    <div
      role="toolbar"
      aria-label={TODO_PAGE_WORDS.selected}
      className="flex shrink-0 flex-wrap items-center gap-1.5 border-b px-2 py-1"
    >
      <Checkbox
        checked={chosen === all ? true : 'indeterminate'}
        onCheckedChange={(on) => onAll(on === true)}
        aria-label={TODO_PAGE_WORDS.selectAll}
      />
      <span className="mr-auto pl-1 text-muted-foreground text-sm" aria-live="polite">
        {TODO_PAGE_WORDS.chosen(chosen)}
      </span>
      <ActButton
        act="close-many"
        label={`${MARK_DONE} (${chosen})`}
        shortcut="todo.close"
        icon={Check}
        disabled={pending}
        onClick={() => onClose('done')}
      />
      <ActButton
        act="drop-many"
        label={`${DROP} (${chosen})`}
        shortcut="todo.drop"
        icon={X}
        disabled={pending}
        onClick={() => onClose('dropped')}
      />
      {defaults > 0 && (
        <ActButton
          act="default-many"
          label={`${DEFAULTS.goMany} (${defaults})`}
          shortcut="todo.default"
          icon={CheckCheck}
          disabled={pending}
          onClick={onDefaults}
        />
      )}
      <LaterButton act="later-many" count={chosen} disabled={pending} onChoose={onLater} />
      {onBack && (
        <ActButton
          act="back-many"
          label={`${LATER.back} (${chosen})`}
          icon={Undo2}
          disabled={pending}
          onClick={onBack}
        />
      )}
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={TODO_PAGE_WORDS.clear}
        title={TODO_PAGE_WORDS.clear}
        className="text-muted-foreground pointer-coarse:size-11"
        onClick={onClear}
      >
        <X aria-hidden="true" />
      </Button>
    </div>
  );
}
