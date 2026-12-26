// A menu drawn as a bottom sheet, on a phone (docs/web.md, "On a phone"): the same entries of
// lib/row-menu.ts, in the same groups and under the same names, run by the same functions, each a
// button at least 44 px tall; a submenu's entries listed under its name; a disabled entry still
// there and saying why. The stock Sheet (components/ui/sheet.tsx), which the first load already
// carries for the sidebar's drawer. Inside it MenuEntries (row-menu.tsx) draws these buttons in
// place of menu items, so every menu built from MenuEntries becomes a sheet with nothing else.
import { Check, type LucideIcon } from 'lucide-react';
import { createContext, type ReactNode, useContext } from 'react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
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
  label,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  label: string;
  children: ReactNode;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        data-sheet-menu=""
        aria-describedby={undefined}
        className="max-h-[85dvh] gap-0 overflow-y-auto rounded-t-2xl pb-[max(0.5rem,env(safe-area-inset-bottom))]"
        onCloseAutoFocus={(event) => {
          // An entry that handed the focus on (a dialog, a field) keeps it there.
          const active = document.activeElement;
          if (active && active !== document.body && !active.closest('[data-sheet-menu]')) {
            event.preventDefault();
          }
        }}
      >
        <SheetHeader className="pb-1">
          <SheetTitle className="truncate pr-8">{label}</SheetTitle>
        </SheetHeader>
        <div className="grid px-2 pb-2">
          <InSheet.Provider value={() => onOpenChange(false)}>{children}</InSheet.Provider>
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
}: {
  entries: readonly MenuEntry<Id>[];
  run: (id: Id, arg?: string) => void;
  /** Said above the entries: "3 chosen", "View". */
  heading?: string;
  /** What is known of the row, one line each, above the entries. */
  about?: readonly string[];
  icons?: Partial<Record<Id, LucideIcon>>;
}) {
  const close = useContext(InSheet);
  const choose = (entry: MenuEntry<Id>) => {
    if (entry.disabled) return;
    close?.();
    run(entry.id, entry.arg);
  };
  return (
    <div className="grid border-b py-1 last:border-b-0">
      {heading && <p className="px-3 pt-1 pb-1 text-muted-foreground text-xs">{heading}</p>}
      {about && about.length > 0 && (
        <p
          data-row-about=""
          className="mb-1 whitespace-pre-line border-b px-3 pb-2 text-muted-foreground text-xs"
        >
          {about.join('\n')}
        </p>
      )}
      {grouped(entries).map((group, i) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: the groups keep their order
          key={i}
          className={cn('grid', i > 0 && 'mt-1 border-t pt-1')}
        >
          {group.map((entry) =>
            entry.sub && !entry.disabled ? (
              <div key={`${entry.id}:${entry.arg ?? ''}`} className="grid">
                <p className="px-3 pt-2 pb-1 font-medium text-muted-foreground text-xs">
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
  onChoose,
}: {
  entry: MenuEntry<Id>;
  icon?: LucideIcon;
  onChoose: () => void;
}) {
  const off = Boolean(entry.disabled);
  const below = entry.disabled || entry.note;
  const danger = entry.group === 'danger' || entry.group === 'erase';
  return (
    <Button
      variant="ghost"
      data-sheet-entry={entry.id}
      aria-disabled={off || undefined}
      aria-pressed={entry.checked}
      className={cn(
        'h-auto min-h-11 w-full justify-start gap-3 whitespace-normal px-3 py-2 text-left font-normal text-base',
        off && 'opacity-60',
        danger && 'text-destructive hover:text-destructive',
      )}
      onClick={onChoose}
    >
      {Icon ? <Icon aria-hidden="true" className="size-5" /> : <span className="w-5 shrink-0" />}
      <span className="grid min-w-0 flex-1">
        <span className="break-words">{entry.label}</span>
        {below && <span className="text-muted-foreground text-xs leading-4">{below}</span>}
      </span>
      {entry.checked && <Check aria-hidden="true" className="size-4" />}
    </Button>
  );
}
