// The New session dialog's building blocks, shared by its parts (src/features/terminal/
// new-session-dialog.tsx, github-source.tsx): control sizes, a labelled field, a path and a note
// line, and the combobox every list of the dialog opens in.
import { Check, ChevronsUpDown, type LucideIcon } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Button } from '@/components/ui/button';
import { Command, CommandInput, CommandList } from '@/components/ui/command';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { shortPath } from '@/lib/hosted';
import { cn } from '@/lib/utils';

/** A control's height, and 44 px for a finger. */
export const FIELD = 'h-9 pointer-coarse:h-11';
/** A text field: as FIELD, its text 16 px to a finger (iOS zooms into smaller text on focus). */
export const TEXT_FIELD = `${FIELD} pointer-coarse:text-base`;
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
      <Label htmlFor={id} className={cn('font-medium', small ? 'text-xs' : 'text-[0.8125rem]')}>
        {label}
      </Label>
      {children}
    </div>
  );
}

export function PathLine({ icon: Icon, path }: { icon: LucideIcon; path: string }) {
  return (
    <p className="flex min-w-0 items-center gap-2 rounded-xl bg-fill/60 px-3 py-2 text-sm">
      <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 truncate" title={path}>
        {shortPath(path)}
      </span>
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
 * search typed moves it to the first match.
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
  children: (query: string, close: (focusNext?: () => void) => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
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
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={label}
          autoFocus={autoFocus}
          data-first-focus={firstFocus ? '' : undefined}
          onKeyDown={onKeyDown}
          onClick={() => setQuery('')}
          className={cn('w-full min-w-0 justify-between gap-2 px-3 font-normal', FIELD)}
        >
          <span
            className={cn(
              'flex min-w-0 flex-1 items-center gap-2 text-left',
              !display && 'text-muted-foreground',
            )}
          >
            {display || placeholder}
          </span>
          <ChevronsUpDown aria-hidden="true" className="size-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        ref={content}
        align="start"
        // Inside the window, whatever room the field leaves: the list gives way to it.
        collisionPadding={8}
        className={cn(
          'flex max-h-(--radix-popover-content-available-height) w-(--radix-popover-trigger-width) max-w-[calc(100vw-2rem)] flex-col p-0',
          wide ? 'min-w-[min(28rem,calc(100vw-2rem))]' : 'min-w-72',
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
          defaultValue={query ? undefined : selected}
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
        </Command>
      </PopoverContent>
    </Popover>
  );
}
