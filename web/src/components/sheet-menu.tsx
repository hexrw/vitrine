// A menu drawn as a bottom sheet, on a phone (docs/web.md, "On a phone"): the same entries of
// lib/row-menu.ts, in the same groups and under the same names, run by the same functions, each a
// button 48 px tall, on a card a group, and Cancel on one of its own under them, which stays in view
// while they scroll; a submenu's entries listed under its name; a disabled entry still there and
// saying why. The stock Sheet (components/ui/sheet.tsx), which the first load already
// carries for the sidebar's drawer. Inside it MenuEntries (row-menu.tsx) draws these buttons in
// place of menu items, so every menu built from MenuEntries becomes a sheet with nothing else.
import { Check, type LucideIcon } from 'lucide-react';
import { createContext, type ReactNode, useContext } from 'react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { PHONE } from '@/lib/glossary';
import { grouped, type MenuEntry } from '@/lib/row-menu';
import { cn } from '@/lib/utils';

/** Inside a menu drawn as a sheet: closes it. Null outside one. */
const InSheet = createContext<(() => void) | null>(null);

/** Whether this is drawn inside a sheet menu (MenuEntries asks). */
export const useInSheet = (): boolean => useContext(InSheet) !== null;

/**
 * The sheet. `label` names it (the row or the session it is for). When it closes, the focus goes
 * back to what had it before, unless an entry handed it on (a dialog, a rename field).
 */
export function SheetMenu({
  open,
  onOpenChange,
  onLeft,
  label,
  ofRow = false,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Closed with no entry chosen. */
  onLeft?: () => void;
  label: string;
  /** A row's menu (row-menu.tsx): a dialog an entry opens gives the focus back to that row. */
  ofRow?: boolean;
  children: ReactNode;
}) {
  const leave = (next: boolean) => {
    onOpenChange(next);
    if (!next) onLeft?.();
  };
  return (
    <Sheet open={open} onOpenChange={leave}>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        data-sheet-menu=""
        data-row-menu={ofRow ? '' : undefined}
        aria-describedby={undefined}
        className="grouped-float outline-none [--group-words:2.75rem] max-h-[85dvh] gap-0 rounded-t-2xl bg-(--group-ground) pb-[max(0.75rem,env(safe-area-inset-bottom))]"
        // The sheet itself has the focus, not its first entry: after a message box the browser would
        // draw that one's ring, as if it were chosen. Tab goes to it.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus();
        }}
        onCloseAutoFocus={(event) => {
          // An entry that handed the focus on (a dialog, a field) keeps it there.
          const active = document.activeElement;
          if (active && active !== document.body && !active.closest('[data-sheet-menu]')) {
            event.preventDefault();
          }
        }}
      >
        <SheetHeader className="px-3 pt-4 pb-2.5">
          <SheetTitle className="grouped-head truncate">{label}</SheetTitle>
        </SheetHeader>
        <div className="grid min-h-0 grid-cols-[minmax(0,1fr)] gap-3 overflow-y-auto overscroll-contain px-3">
          <InSheet.Provider value={() => onOpenChange(false)}>{children}</InSheet.Provider>
        </div>
        <div className="shrink-0 px-3 pt-3">
          <div className="grouped">
            <Button
              variant="ghost"
              data-sheet-cancel=""
              className="grouped-row h-(--group-row-h) w-full font-semibold text-base focus-visible:ring-inset"
              onClick={() => leave(false)}
            >
              {PHONE.cancel}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** The entries as the sheet's buttons, in their groups; choosing one closes the sheet, then runs it. */
export function SheetEntries<Id extends string>({
  entries,
  run,
  heading,
  about,
  icons,
  mark,
}: {
  entries: readonly MenuEntry<Id>[];
  run: (id: Id, arg?: string) => void;
  /** Said above the entries: "3 chosen", "View". */
  heading?: string;
  /** What is known of the row, one line each, above the entries. */
  about?: readonly string[];
  icons?: Partial<Record<Id, LucideIcon>>;
  /** What stands in the icon's place: a session's state. Null: its icon. */
  mark?: (entry: MenuEntry<Id>) => ReactNode;
}) {
  const close = useContext(InSheet);
  const choose = (entry: MenuEntry<Id>) => {
    if (entry.disabled) return;
    close?.();
    run(entry.id, entry.arg);
  };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      {heading && (
        <p className="grouped-head -mb-1.5 font-semibold text-muted-foreground text-xs">
          {heading}
        </p>
      )}
      {about && about.length > 0 && (
        <p
          data-row-about=""
          className="grouped-head -mb-1 whitespace-pre-line text-muted-foreground text-xs"
        >
          {about.join('\n')}
        </p>
      )}
      {grouped(entries).map((group, i) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: the groups keep their order
          key={i}
          className="grouped grid"
        >
          {group.map((entry) =>
            entry.sub && !entry.disabled ? (
              <div key={`${entry.id}:${entry.arg ?? ''}`} className="grouped-row grid">
                <p className="px-3 pt-2 pb-1 font-semibold text-muted-foreground text-xs">
                  {entry.label}
                </p>
                {entry.sub.map((sub) => (
                  <SheetItem
                    key={`${sub.id}:${sub.arg ?? ''}`}
                    entry={sub}
                    icon={sub.arg ? undefined : icons?.[sub.id]}
                    onChoose={() => choose(sub)}
                  />
                ))}
              </div>
            ) : (
              <SheetItem
                key={`${entry.id}:${entry.arg ?? ''}`}
                entry={entry}
                icon={icons?.[entry.id]}
                mark={mark?.(entry)}
                onChoose={() => choose(entry)}
              />
            ),
          )}
        </div>
      ))}
    </div>
  );
}

function SheetItem<Id extends string>({
  entry,
  icon: Icon,
  mark = null,
  onChoose,
}: {
  entry: MenuEntry<Id>;
  icon?: LucideIcon;
  mark?: ReactNode;
  onChoose: () => void;
}) {
  const off = Boolean(entry.disabled);
  const below = entry.disabled || entry.note || entry.about;
  const danger = entry.group === 'danger' || entry.group === 'erase';
  return (
    <Button
      variant="ghost"
      data-sheet-entry={entry.id}
      aria-disabled={off || undefined}
      aria-pressed={entry.checked}
      className={cn(
        'grouped-row h-auto min-h-(--group-row-h) w-full justify-start gap-3 whitespace-normal px-3 py-2 text-left font-normal text-base focus-visible:ring-inset',
        off && 'opacity-60',
        danger && 'text-destructive hover:text-destructive',
      )}
      onClick={onChoose}
    >
      {Icon ? (
        <Icon aria-hidden="true" className="size-5" />
      ) : (
        <span className="grid w-5 shrink-0 place-items-center">{mark}</span>
      )}
      <span className="grid min-w-0 flex-1">
        <span className="break-words">{entry.label}</span>
        {below && <span className="text-muted-foreground text-xs leading-4">{below}</span>}
      </span>
      {entry.checked && <Check aria-hidden="true" className="size-4" />}
    </Button>
  );
}
