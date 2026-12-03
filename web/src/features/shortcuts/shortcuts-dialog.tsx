import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { SHORTCUT_GROUPS, type ShortcutScope } from '@/lib/shortcuts';
import { Keys, onMac } from './keys-view';
import { activeScopes } from './registry';

/** The ? overlay: every shortcut, by screen, the ones that work here marked. */
export default function ShortcutsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const mac = onMac();
  const scopes: ShortcutScope[] = open ? activeScopes() : [];
  const here = (scope: ShortcutScope) =>
    scope !== 'everywhere' &&
    (scopes.includes(scope) ||
      ((scope === 'player' || scope === 'lightbox') && scopes.includes('session')));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="gap-5 sm:max-w-3xl"
        onKeyDown={(event) => {
          if (event.key === '?' && !event.metaKey && !event.ctrlKey && !event.altKey) {
            event.preventDefault();
            onOpenChange(false);
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription className="text-glass-ink-soft">
            They never fire while you type, with a dialog open, or with {mac ? '⌘' : 'Ctrl'} or Alt
            held.
          </DialogDescription>
        </DialogHeader>
        <div className="gap-x-10 sm:columns-2">
          {SHORTCUT_GROUPS.map((group) => (
            <section
              key={group.scope}
              aria-labelledby={`keys-${group.scope}`}
              className="mb-6 break-inside-avoid last:mb-0"
            >
              <h3
                id={`keys-${group.scope}`}
                className="mb-1.5 flex items-center gap-2 font-semibold text-[15px] tracking-[-0.01em]"
              >
                {group.title}
                {here(group.scope) && (
                  <span className="rounded-full bg-primary/12 px-2 py-0.5 font-medium text-[11px] text-link">
                    On this page
                  </span>
                )}
              </h3>
              {group.note && <p className="mb-1.5 text-glass-ink-soft text-xs">{group.note}</p>}
              <dl className="grid">
                {group.shortcuts.map((shortcut) => (
                  <div
                    key={shortcut.id}
                    className="flex items-center justify-between gap-4 border-glass-ink/8 border-b py-1.5 last:border-b-0"
                  >
                    <dt className="min-w-0 text-sm">{shortcut.label}</dt>
                    <dd className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                      <Keys keys={shortcut.keys} mac={mac} />
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
