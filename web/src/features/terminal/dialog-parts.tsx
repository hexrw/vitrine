// The New session dialog's building blocks, shared by its parts (src/features/terminal/
// new-session-dialog.tsx, github-source.tsx): control sizes, a labelled field, a path and a note
// line, and the combobox every list of the dialog opens in.
import { Check, ChevronsUpDown, type LucideIcon, X } from 'lucide-react';
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { Button } from '@/components/ui/button';
import { Command, CommandInput, CommandList } from '@/components/ui/command';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { shortPath } from '@/lib/hosted';
import { cn } from '@/lib/utils';

/** A control's height, and 44 px for a finger. */
export const FIELD = 'h-9 pointer-coarse:h-11';
/** A text field: as FIELD, its text 16 px to a finger (iOS zooms into smaller text on focus). */
export const TEXT_FIELD = `${FIELD} pointer-coarse:text-base`;
/**
 * A row of a group (`grouped`, styles/app.css) that is one button: what it sets at its left, what is
 * set and an arrow at its right, and the whole row to press.
 */
export const ROW =
  // A button's spacing is smaller than a select's at a desk: in a row their icons and edges agree.
  '[--spacing:0.25rem]! h-(--group-row-h) w-full min-w-0 justify-start gap-2 rounded-none px-(--group-pad) has-[>svg]:px-(--group-pad) py-0 font-normal text-foreground text-sm shadow-none focus-visible:ring-2 focus-visible:ring-inset';
/** What is set, in a ROW: the second ink, cut before it reaches the name. */
export const ROW_VALUE =
  'ml-auto flex min-w-0 items-center justify-end gap-1.5 text-right text-muted-foreground';

/** A ROW's name. The button's own label says it to a screen reader. */
export function RowName({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden="true" className="shrink-0">
      {children}
    </span>
  );
}

/** A row still waiting for what it shows, as high as it will be. */
export function RowWaits() {
  return (
    <div className="flex h-(--group-row-h) items-center justify-between px-(--group-pad)">
      <Skeleton className="h-4 w-16" />
      <Skeleton className="h-4 w-28" />
    </div>
  );
}
/** A list's search field (cmdk's), likewise. */
export const SEARCH_FIELD = 'pointer-coarse:h-11 pointer-coarse:text-base';

export function Field({
  id,
  label,
  small,
  children,
}: {
  id: string;
  label: string;
  small?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-1.5">
      <Label htmlFor={id} className={cn('font-medium', small ? 'text-xs' : 'text-sm')}>
        {label}
      </Label>
      {children}
    </div>
  );
}

/** A path in one line: where it is too long its beginning is cut, never the folder it names. */
export function PathText({ path }: { path: string }) {
  // The stroke goes with the folder: beside a beginning that is cut the two read as one name.
  const at = Math.max(0, path.lastIndexOf('/'));
  return (
    <span className="flex min-w-0">
      <span className="min-w-0 truncate">{path.slice(0, at)}</span>
      <span className="max-w-full shrink-0 truncate">{path.slice(at)}</span>
    </span>
  );
}

export function PathLine({ icon: Icon, path }: { icon: LucideIcon; path: string }) {
  return (
    <p
      title={path}
      className="flex min-w-0 items-center gap-2 rounded-md bg-fill px-3 py-2 text-sm"
    >
      <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <PathText path={shortPath(path)} />
    </p>
  );
}

export function Note({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <p className="flex min-w-0 items-start gap-1.5 text-muted-foreground text-xs">
      <Icon aria-hidden="true" className="mt-px size-3.5 shrink-0" />
      <span className="min-w-0 break-words">{children}</span>
    </p>
  );
}

/** Whether every word typed is in one of the texts. */
export const matches = (query: string, ...texts: (string | null | undefined)[]) => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const text = texts.filter(Boolean).join(' ').toLowerCase();
  return words.every((w) => text.includes(w));
};

/** The mark of the entry chosen in a list, in a slot every entry has (the rows stay aligned). */
export function Chosen({ on }: { on: boolean }) {
  return (
    <Check
      aria-hidden="true"
      className={cn('size-4 shrink-0 text-primary', on ? 'opacity-100' : 'opacity-0')}
    />
  );
}

/**
 * A combobox: a button that opens a searchable list (stock popover + command). The arrow keys or
 * typing open it, what is typed going into its search (keys typed while it opens are kept); Enter
 * on it, closed, starts the session. `children` draws the list for the search typed; `close` may
 * name where the focus goes next (else back to the button). That field takes the focus at once,
 * not when the list has faded out, so keys typed right after choosing land in it. Opened, the
 * list's highlight starts on the entry chosen (`selected`, its item value), scrolled into view; a
 * search typed moves it to the first match. With `onClear`, a choice made can be cleared: a button
 * on the field, and Backspace or Delete on the field or in an empty search. `footer` sits under the
 * list, outside it (what the list comes from, a link); `onSearch` and `onOpen` tell the owner what
 * is typed and whether the list is open, for a list it fetches as it is typed.
 */
export function Combo({
  id,
  label,
  autoFocus,
  firstFocus,
  display,
  placeholder,
  search,
  selected,
  wide,
  onEnter,
  onClear,
  clearLabel,
  footer,
  onSearch,
  onOpen,
  first,
  fact = false,
  children,
}: {
  id?: string;
  label?: string;
  autoFocus?: boolean;
  /** The field the dialog opens on. */
  firstFocus?: boolean;
  display: ReactNode;
  placeholder: string;
  search: string;
  /** The item value of the entry chosen; undefined when none is. */
  selected?: string;
  /** Its list wider than the button (28rem at most): room for whole titles. */
  wide?: boolean;
  onEnter: () => void;
  /** Clears the choice; given, a choice shows a clear button and Backspace or Delete clear it. */
  onClear?: () => void;
  /** The clear button's name. */
  clearLabel?: string;
  /** Under the list, outside it. */
  footer?: ReactNode;
  onSearch?: (query: string) => void;
  onOpen?: (open: boolean) => void;
  /**
   * For a list whose entries arrive after the search is typed: the item value of its first entry
   * now. The highlight follows it until the person moves it (keys, pointer) or opens on the entry
   * chosen, so Enter takes the first entry shown, not the one first before the answers came.
   */
  first?: string;
  /** Drawn as a row of a group (ROW), its label at the left, rather than a field. */
  fact?: boolean;
  children: (query: string, close: (focusNext?: () => void) => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const trigger = useRef<HTMLButtonElement>(null);
  const clearable = !!onClear && !!display;
  const clear = (event: KeyboardEvent) => {
    if (!clearable || (event.key !== 'Backspace' && event.key !== 'Delete')) return false;
    event.preventDefault();
    onClear?.();
    return true;
  };
  useEffect(() => onSearch?.(query), [query, onSearch]);
  useEffect(() => onOpen?.(open), [open, onOpen]);
  // The highlight, held by the list (`first` given) or left to cmdk; `held`: the person put it
  // where it is (or it starts on the entry chosen), so arriving entries do not move it.
  const following = first !== undefined;
  const [active, setActive] = useState('');
  const held = useRef(false);
  /** Where the pointer last was over the list: only a real move holds the highlight. */
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const typed = useRef(query);
  typed.current = query;
  // biome-ignore lint/correctness/useExhaustiveDependencies: what it starts on, read as it opens
  useLayoutEffect(() => {
    if (!open || !following) return;
    pointer.current = null;
    held.current = !typed.current && !!selected;
    setActive(held.current && selected ? selected : '');
  }, [open, following]);
  useEffect(() => {
    if (query) held.current = false;
  }, [query]);
  // Before the entries are painted, so a key pressed as they show takes the one highlighted.
  useLayoutEffect(() => {
    if (open && following && !held.current && first) setActive(first);
  }, [open, following, first]);

  // Opened by typing, until its search has the focus: later keys add to what was typed.
  const opening = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const focusNext = useRef<(() => void) | null>(null);
  /** The next field took the focus as the list closed: its fading out must not take it back. */
  const handedOff = useRef(false);
  const show = (next: boolean) => {
    if (!next) opening.current = false;
    setOpen(next);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (open && !opening.current) return;
    if (!open && clear(event)) return;
    if (event.key === 'Enter' && !open) {
      event.preventDefault();
      onEnter();
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !open) {
      event.preventDefault();
      setQuery('');
      show(true);
    } else if (event.key.length === 1 && event.key !== ' ') {
      event.preventDefault();
      const key = event.key;
      setQuery((q) => (opening.current ? q + key : key));
      opening.current = true;
      setOpen(true);
    }
  };
  return (
    <Popover open={open} onOpenChange={show} modal>
      {/* The clear button sits over the field's right end, beside the chevron, not inside it: a
          button holds no button. */}
      <div className="relative min-w-0">
        <PopoverTrigger asChild>
          <Button
            ref={trigger}
            id={id}
            type="button"
            variant={fact ? 'ghost' : 'outline'}
            role="combobox"
            aria-expanded={open}
            aria-label={label}
            autoFocus={autoFocus}
            data-first-focus={firstFocus ? '' : undefined}
            onKeyDown={onKeyDown}
            onClick={() => setQuery('')}
            className={
              fact ? ROW : cn('w-full min-w-0 justify-between gap-2 px-3 font-normal', FIELD)
            }
          >
            {fact && <RowName>{label}</RowName>}
            {/* Its text stops short of the clear button, which sits before the chevron. */}
            <span
              className={cn(
                fact ? ROW_VALUE : 'flex min-w-0 flex-1 items-center gap-2 text-left',
                !display && 'text-muted-foreground',
                clearable && (fact ? 'mr-5 pointer-coarse:mr-10' : 'mr-6 pointer-coarse:mr-10'),
              )}
            >
              {display || placeholder}
            </span>
            <ChevronsUpDown
              aria-hidden="true"
              className={cn(
                'shrink-0',
                fact ? 'size-3.5 text-muted-foreground' : 'size-4 opacity-50',
              )}
            />
          </Button>
        </PopoverTrigger>
        {clearable && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={clearLabel}
                data-combo-clear=""
                onClick={() => {
                  onClear?.();
                  trigger.current?.focus();
                }}
                className={cn(
                  'absolute top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground pointer-coarse:size-9',
                  fact
                    ? 'right-[1.875rem] size-5 pointer-coarse:right-8'
                    : 'right-8 pointer-coarse:right-9',
                )}
              >
                <X aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{clearLabel}</TooltipContent>
          </Tooltip>
        )}
      </div>
      <PopoverContent
        ref={content}
        // A row's list opens under what is set, at the row's right end.
        align={fact ? 'end' : 'start'}
        // Inside the window, whatever room the field leaves: the list gives way to it.
        collisionPadding={8}
        className={cn(
          'flex max-h-(--radix-popover-content-available-height) max-w-[calc(100vw-2rem)] flex-col p-0',
          fact
            ? wide
              ? 'w-[28rem]'
              : 'w-[22rem]'
            : cn(
                'w-(--radix-popover-trigger-width)',
                wide ? 'min-w-[min(28rem,calc(100vw-2rem))]' : 'min-w-72',
              ),
        )}
        // The search takes the focus with the caret after what was typed (not all of it selected,
        // which the next key would replace).
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          const el = input.current;
          el?.focus();
          el?.setSelectionRange(el.value.length, el.value.length);
        }}
        onCloseAutoFocus={(event) => {
          const next = focusNext.current;
          focusNext.current = null;
          if (handedOff.current) {
            handedOff.current = false;
            event.preventDefault();
            return;
          }
          if (!next) return;
          event.preventDefault();
          next();
        }}
      >
        {/* Each list filters itself, in its own order (the most recent, the open ones first). */}
        <Command
          loop
          shouldFilter={false}
          {...(following
            ? { value: active, onValueChange: setActive }
            : { defaultValue: query ? undefined : selected })}
          onKeyDownCapture={(event) => {
            if (/^(Arrow(Up|Down)|Home|End|Page(Up|Down))$/.test(event.key)) held.current = true;
          }}
          onPointerMove={(event) => {
            const was = pointer.current;
            pointer.current = { x: event.clientX, y: event.clientY };
            if (was && (was.x !== event.clientX || was.y !== event.clientY)) held.current = true;
          }}
          className="min-h-0 pointer-coarse:**:data-[slot=command-input-wrapper]:h-11"
        >
          <CommandInput
            ref={input}
            value={query}
            onValueChange={setQuery}
            className={SEARCH_FIELD}
            onFocus={() => {
              opening.current = false;
            }}
            onKeyDown={(event) => {
              if (query === '') clear(event);
            }}
            placeholder={search}
          />
          <CommandList className="max-h-[min(18rem,45dvh)] min-h-0 flex-1 overscroll-contain">
            {children(query, (next) => {
              focusNext.current = next ?? null;
              if (!next) {
                show(false);
                return;
              }
              // Closed now, with the chooser's own state changes (the field it shows), so the list
              // no longer holds the focus; then the field takes it before the next key comes.
              // When it is not there yet, it takes it once the list has gone, as before.
              flushSync(() => show(false));
              next();
              const now = document.activeElement;
              if (now && now !== document.body && !content.current?.contains(now)) {
                handedOff.current = true;
                focusNext.current = null;
              }
            })}
          </CommandList>
          {footer}
        </Command>
      </PopoverContent>
    </Popover>
  );
}
