// A row's menu (docs/web.md, "Where an action lives"): one menu per list, opened on a row by a
// right-click (at the pointer), the menu key or Shift+F10 (under the row) or a long press on a
// touch screen (at the finger), as the stock context menu, or by the row's visible "more" button,
// as the stock dropdown menu under it. Both draw the entries of lib/row-menu.ts the same way, in
// their groups, each with the key that does the same at its right, a disabled one still reachable
// and saying why, the destructive one last.
import { Ellipsis, type LucideIcon } from 'lucide-react';
import {
  type ComponentProps,
  createContext,
  Fragment,
  type ReactElement,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui/button';
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuPortal,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { usePhoneLayout } from '@/hooks/use-phone';
import { ROW_MENU } from '@/lib/glossary-menus';
import { opensMenu } from '@/lib/menu-keys';
import { menuOpenedOn } from '@/lib/return-focus';
import { grouped, keyHint, keyShortcut, type MenuEntry } from '@/lib/row-menu';
import { cn } from '@/lib/utils';
import {
  type MenuOpening,
  type MenuPlace,
  menuTriggers,
  openingOf,
  type RowMenuTriggers,
} from './menu-triggers';
import { SheetEntries, SheetMenu, useInSheet } from './sheet-menu';

const onMac = () => /Mac|iPhone|iPad/.test(navigator.userAgent);

export interface RowMenuState<T> extends MenuOpening {
  target: T;
  /** Each opening anew, so a menu moved to another row is placed afresh. */
  seq: number;
  /** A phone's menu closed with no entry chosen. */
  onLeft?: () => void;
}

/** What a menu shows and where: a list's own (useRowMenu), or one kept in a store (the board's). */
export interface RowMenuControl<T> {
  state: RowMenuState<T> | null;
  /** Opens it for `target`, at `place`, from `el` (a row or its button). */
  openAt(target: T, el: HTMLElement | null, place: MenuPlace, onLeft?: () => void): void;
  close(): void;
  /** The handlers a row takes so every way of asking opens its menu. */
  triggers(target: T): RowMenuTriggers;
  /** Whether the menu is open for this target (for the "more" button's aria-expanded). */
  isOpenFor(target: T): boolean;
}

/** A list's menu: which row it is open for and where. `same` tells two targets apart (by id). */
export function useRowMenu<T>(same: (a: T, b: T) => boolean): RowMenuControl<T> {
  const [state, setState] = useState<RowMenuState<T> | null>(null);
  const seq = useRef(0);
  const openAt: RowMenuControl<T>['openAt'] = (target, el, place, onLeft) => {
    seq.current += 1;
    const opening = openingOf(el, place);
    menuOpenedOn(opening.from);
    setState({ target, seq: seq.current, onLeft, ...opening });
  };
  return {
    state,
    openAt,
    close: () => setState(null),
    isOpenFor: (target) => state !== null && same(state.target, target),
    triggers: (target) => menuTriggers((el, place) => openAt(target, el, place)),
  };
}

/** The parts a menu is drawn with: the context menu's, or the dropdown menu's. */
interface MenuKit {
  Item: typeof DropdownMenuItem | typeof ContextMenuItem;
  CheckboxItem: typeof DropdownMenuCheckboxItem | typeof ContextMenuCheckboxItem;
  Group: typeof DropdownMenuGroup | typeof ContextMenuGroup;
  Label: typeof DropdownMenuLabel | typeof ContextMenuLabel;
  Separator: typeof DropdownMenuSeparator | typeof ContextMenuSeparator;
  Shortcut: typeof DropdownMenuShortcut | typeof ContextMenuShortcut;
  Sub: typeof DropdownMenuSub | typeof ContextMenuSub;
  SubTrigger: typeof DropdownMenuSubTrigger | typeof ContextMenuSubTrigger;
  SubContent: typeof DropdownMenuSubContent | typeof ContextMenuSubContent;
  Portal: typeof DropdownMenuPortal | typeof ContextMenuPortal;
}

const DROPDOWN: MenuKit = {
  Item: DropdownMenuItem,
  CheckboxItem: DropdownMenuCheckboxItem,
  Group: DropdownMenuGroup,
  Label: DropdownMenuLabel,
  Separator: DropdownMenuSeparator,
  Shortcut: DropdownMenuShortcut,
  Sub: DropdownMenuSub,
  SubTrigger: DropdownMenuSubTrigger,
  SubContent: DropdownMenuSubContent,
  Portal: DropdownMenuPortal,
};

const CONTEXT: MenuKit = {
  Item: ContextMenuItem,
  CheckboxItem: ContextMenuCheckboxItem,
  Group: ContextMenuGroup,
  Label: ContextMenuLabel,
  Separator: ContextMenuSeparator,
  Shortcut: ContextMenuShortcut,
  Sub: ContextMenuSub,
  SubTrigger: ContextMenuSubTrigger,
  SubContent: ContextMenuSubContent,
  Portal: ContextMenuPortal,
};

/** Which menu the entries are drawn in; a dropdown menu unless a context menu says so. */
const Kit = createContext<MenuKit>(DROPDOWN);

/**
 * When the menu closes, an entry that opened a dialog or a field, or a menu opened anew, keeps
 * the focus where it went; only a focus left with nowhere to be goes back to what opened it.
 */
const returnFocus = (from: HTMLElement | null) => (event: Event) => {
  event.preventDefault();
  const active = document.activeElement;
  if (active && active !== document.body) return;
  if (from?.isConnected) from.focus();
};

const SIZE = 'min-w-56 max-w-[min(22rem,calc(100vw-1rem))]';
/**
 * As tall as the window, less room to spare, rather than the room below where it opened: a long
 * menu then moves up to fit instead of scrolling its last entries (Remove) to the window's edge.
 */
const TALL = 'max-h-[calc(100dvh-2rem)]';
/** The dropdown's width, capped by the room Radix finds beside its anchor. */
const FITS =
  'max-w-[min(22rem,calc(100vw-1rem),var(--radix-dropdown-menu-content-available-width))]';
/** Room to spare between a row's menu and the window's edges. */
const EDGE = 16;

/**
 * The menu itself, for whichever row it is open on. `label` names it for a screen reader; the
 * focus goes back to what opened it, unless an entry handed it on (a dialog, a field).
 */
export function RowMenu<T>({
  menu,
  label,
  children,
  className,
}: {
  menu: RowMenuControl<T>;
  label: (target: T) => string;
  children: (target: T) => ReactNode;
  className?: string;
}) {
  // On a phone every way of asking opens the same entries as a bottom sheet (docs/web.md, "On a
  // phone").
  const phone = usePhoneLayout();
  const state = menu.state;
  if (!state) return null;
  const close = (open: boolean) => {
    if (!open) menu.close();
  };
  if (phone) {
    return (
      <SheetMenu
        key={state.seq}
        open
        onOpenChange={close}
        onLeft={state.onLeft}
        label={label(state.target)}
        ofRow
      >
        {children(state.target)}
      </SheetMenu>
    );
  }
  if (state.kind === 'context') {
    return (
      <ContextAt
        key={state.seq}
        x={state.anchor.left}
        y={state.anchor.top}
        label={label(state.target)}
        onOpenChange={close}
        onCloseAutoFocus={returnFocus(state.from)}
        className={className}
      >
        {children(state.target)}
      </ContextAt>
    );
  }
  const { anchor } = state;
  return (
    <DropdownMenu key={state.seq} open modal={false} onOpenChange={close}>
      {createPortal(
        <DropdownMenuTrigger asChild>
          <span
            aria-hidden="true"
            data-row-menu-anchor=""
            className="pointer-events-none fixed"
            style={{
              left: anchor.left,
              top: anchor.top,
              width: anchor.width,
              height: anchor.height,
            }}
          >
            <span className="sr-only">{label(state.target)}</span>
          </span>
        </DropdownMenuTrigger>,
        document.body,
      )}
      <DropdownMenuContent
        // Beside its button, from the button's top: there it can move up to fit (under the
        // button it could only shrink and scroll), as the context menu does.
        align="start"
        side={anchor.align === 'end' ? 'left' : 'right'}
        sideOffset={4}
        collisionPadding={EDGE}
        data-row-menu=""
        // Never wider than the room beside its button: on a phone the "more" button sits at the
        // right edge and a menu as wide as SIZE allows would start past the left one.
        className={cn(SIZE, TALL, FITS, className)}
        onCloseAutoFocus={returnFocus(state.from)}
      >
        {children(state.target)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The stock context menu, opened at a point the way a right-click there opens it: its trigger is
 * an invisible anchor that receives the contextmenu as soon as it is drawn, so the menu takes its
 * place, its keys and its closing from the stock component.
 */
function ContextAt({
  x,
  y,
  label,
  onOpenChange,
  onCloseAutoFocus,
  className,
  children,
}: {
  x: number;
  y: number;
  label: string;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus: (event: Event) => void;
  className?: string;
  children: ReactNode;
}) {
  const anchor = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    anchor.current?.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
        button: 2,
      }),
    );
  }, [x, y]);
  return (
    <ContextMenu modal={false} onOpenChange={onOpenChange}>
      {createPortal(
        <ContextMenuTrigger asChild>
          <span
            ref={anchor}
            aria-hidden="true"
            data-row-menu-anchor=""
            className="pointer-events-none fixed top-0 left-0 size-0"
          />
        </ContextMenuTrigger>,
        document.body,
      )}
      <ContextMenuContent
        aria-label={label}
        collisionPadding={EDGE}
        data-row-menu=""
        className={cn(SIZE, TALL, className)}
        onCloseAutoFocus={onCloseAutoFocus}
        // The right button that opened it is let go over it: that release chooses nothing.
        onPointerUpCapture={(event) => {
          if (event.button === 2) event.stopPropagation();
        }}
      >
        <Kit.Provider value={CONTEXT}>{children}</Kit.Provider>
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** A touch-sized item on a coarse pointer. */
const ITEM = 'pointer-coarse:min-h-11';

/**
 * The entries in their groups, separated, each with its key at the right. A disabled entry stays
 * reachable and says why; choosing it does nothing. An entry with `sub` opens a submenu of its
 * own entries (Move to group's groups), each run with its `arg`.
 */
export function MenuEntries<Id extends string>({
  entries,
  run,
  heading,
  about,
  icons,
}: {
  entries: readonly MenuEntry<Id>[];
  run: (id: Id, arg?: string) => void;
  /** Said above the entries: "3 chosen". */
  heading?: string;
  /** What is known of the row, one line each, above the entries (a session's row, by touch). */
  about?: readonly string[];
  icons?: Partial<Record<Id, LucideIcon>>;
}) {
  const mac = onMac();
  const kit = useContext(Kit);
  // The menu follows its row, so an entry may come or go above the pointer. The one whose submenu is
  // open would move from under it, and the menu closes a submenu whose entry the pointer has left:
  // while one is open the entries stay as they were when it opened.
  const [held, setHeld] = useState<{
    id: string;
    entries: readonly MenuEntry<Id>[];
    about?: readonly string[] | undefined;
  } | null>(null);
  // In a sheet (a phone's menus): the same entries as the sheet's buttons.
  const inSheet = useInSheet();
  if (inSheet) {
    return (
      <SheetEntries entries={entries} run={run} heading={heading} about={about} icons={icons} />
    );
  }
  const groups = grouped(held?.entries ?? entries);
  const known = held ? held.about : about;
  const onSub = (id: string, open: boolean) =>
    setHeld((now) => (open ? { entries, about, ...now, id } : now?.id === id ? null : now));
  return (
    <>
      {heading && <kit.Label className="text-muted-foreground text-xs">{heading}</kit.Label>}
      {known && known.length > 0 && (
        <kit.Label
          data-row-about=""
          className="max-w-80 whitespace-pre-line font-normal text-muted-foreground text-xs"
        >
          {known.join('\n')}
        </kit.Label>
      )}
      {groups.map((group, i) => (
        <Fragment key={group[0]?.group ?? i}>
          {(i > 0 || heading || known) && <kit.Separator />}
          <kit.Group>
            {group.map((entry) => (
              <Entry
                key={`${entry.id}:${entry.arg ?? ''}`}
                entry={entry}
                run={run}
                icon={icons?.[entry.id]}
                icons={icons}
                mac={mac}
                kit={kit}
                onSub={onSub}
              />
            ))}
          </kit.Group>
        </Fragment>
      ))}
    </>
  );
}

/** An entry with what it does and does not do beside it, while it is pointed at or has the focus. */
function About({ text, children }: { text: string; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent
        side="right"
        sideOffset={6}
        collisionPadding={12}
        className="max-w-64 text-pretty text-left"
      >
        {text}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * Whether a line stands between two entries of a submenu: after those run with an argument (the
 * groups by name), and where the kind of entry changes (More's switches, then what organises).
 */
const apart = (before: MenuEntry | undefined, entry: MenuEntry): boolean =>
  before !== undefined &&
  ((!entry.arg && before.arg !== undefined) || before.group !== entry.group);

function Entry<Id extends string>({
  entry,
  run,
  icon: Icon,
  icons,
  mac,
  kit,
  onSub,
}: {
  entry: MenuEntry<Id>;
  run: (id: Id, arg?: string) => void;
  icon?: LucideIcon;
  /** For a submenu's entries. */
  icons?: Partial<Record<Id, LucideIcon>>;
  mac: boolean;
  kit: MenuKit;
  /** Its submenu opened or closed, by the entry's id. */
  onSub?: (id: string, open: boolean) => void;
}) {
  const hint = keyHint(entry, mac);
  const off = Boolean(entry.disabled);
  const below = entry.disabled || entry.note;
  const props: ComponentProps<typeof DropdownMenuItem> = {
    className: cn(ITEM, below && 'items-start'),
    'aria-keyshortcuts': hint ? keyShortcut(entry, mac) : undefined,
    // Disabled the way a screen reader still reaches: dimmed, saying why, doing nothing.
    'aria-disabled': off || undefined,
    ...(off ? { 'data-disabled': '' } : {}),
    onSelect: (event: Event) => {
      if (off) {
        event.preventDefault();
        return;
      }
      run(entry.id, entry.arg);
    },
  };
  const shortcut = hint && (
    <kit.Shortcut aria-hidden="true" className="pl-4 tracking-normal pointer-coarse:hidden">
      {hint}
    </kit.Shortcut>
  );
  // Beside its label: what stands under the two has the entry's whole width.
  const words = (
    <span className="grid min-w-0 flex-1">
      <span className="flex min-w-0">
        <span className="min-w-0 flex-1 truncate">{entry.label}</span>
        {below && shortcut}
      </span>
      {below && (
        <span className="text-muted-foreground text-xs leading-4">
          {entry.disabled ?? entry.note}
        </span>
      )}
    </span>
  );
  // A submenu, unless the entry cannot run now: then it is an entry saying why, like any other.
  if (entry.sub && !off) {
    return (
      <kit.Sub onOpenChange={(open) => onSub?.(entry.id, open)}>
        {/* gap-2 as every other entry has it (the stock context menu's trigger lacks one). */}
        <kit.SubTrigger className={cn(ITEM, 'gap-2')}>
          {Icon ? <Icon aria-hidden="true" /> : <span className="w-4" />}
          <span className="min-w-0 flex-1 truncate">{entry.label}</span>
        </kit.SubTrigger>
        <kit.Portal>
          <kit.SubContent
            collisionPadding={EDGE}
            data-row-menu=""
            className={cn(SIZE, TALL, 'overflow-y-auto')}
          >
            {entry.sub.map((sub, i) => (
              <Fragment key={`${sub.id}:${sub.arg ?? ''}`}>
                {apart(entry.sub?.[i - 1], sub) && <kit.Separator />}
                <Entry
                  entry={sub}
                  run={run}
                  // A group by name needs no icon; what makes a new one has its own.
                  icon={sub.arg ? undefined : icons?.[sub.id]}
                  mac={mac}
                  kit={kit}
                />
              </Fragment>
            ))}
          </kit.SubContent>
        </kit.Portal>
      </kit.Sub>
    );
  }
  const explained = (item: ReactElement) =>
    entry.about ? <About text={entry.about}>{item}</About> : item;
  if (entry.checked !== undefined) {
    return explained(
      <kit.CheckboxItem {...props} checked={entry.checked}>
        {/* In the tick's place while there is none, on the line of the other entries' icons. */}
        {Icon && !entry.checked && (
          <Icon
            aria-hidden="true"
            className={cn(
              'absolute left-2 text-muted-foreground',
              below ? 'top-2' : 'top-1/2 -translate-y-1/2',
            )}
          />
        )}
        {words}
        {!below && shortcut}
      </kit.CheckboxItem>,
    );
  }
  return explained(
    <kit.Item
      {...props}
      variant={entry.group === 'danger' || entry.group === 'erase' ? 'destructive' : 'default'}
    >
      {Icon ? (
        <Icon aria-hidden="true" className={below ? 'mt-0.5' : undefined} />
      ) : (
        <span className="w-4" />
      )}
      {words}
      {!below && shortcut}
    </kit.Item>,
  );
}

/**
 * A row's visible "more" button: quiet until the row is hovered or has the focus, always there on
 * a touch screen. It opens the same menu as a right-click.
 */
export function MoreButton({
  name,
  expanded,
  onOpen,
  className,
}: {
  name: string;
  expanded: boolean;
  onOpen: (button: HTMLElement) => void;
  className?: string;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={ROW_MENU.moreFor(name)}
      title={ROW_MENU.moreFor(name)}
      aria-haspopup="menu"
      aria-expanded={expanded}
      data-state={expanded ? 'open' : 'closed'}
      data-row-more=""
      onClick={(event) => onOpen(event.currentTarget)}
      onKeyDown={(event) => {
        // The menu key on the button itself opens it too.
        if (!opensMenu(event)) return;
        event.preventDefault();
        onOpen(event.currentTarget);
      }}
      className={cn('text-muted-foreground', className)}
    >
      <Ellipsis aria-hidden="true" />
    </Button>
  );
}
