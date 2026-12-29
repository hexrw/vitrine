import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useMode } from '@/hooks/use-mode';
import { keyAnswers, keyShows } from '@/lib/modes';
import { listedHere, SHORTCUT_GROUPS, type Shortcut, type ShortcutScope } from '@/lib/shortcuts';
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
  // A key whose control only some views have (x: the Evidence view's Expand all) is listed on its
  // page only while that control is there; every page is the page of what works everywhere (f).
  const present = (selector: string) => document.querySelector(selector) !== null;
  // The simple mode lists what answers in it: a hidden screen's keys only while it is open, and
  // never the way to a hidden page (lib/modes.ts).
  const { ctx } = useMode();
  const listed = (scope: ShortcutScope, shortcut: Shortcut) =>
    here(scope) ? keyAnswers(shortcut.id, ctx) : keyShows(shortcut.id, scope, ctx);
  const groups = SHORTCUT_GROUPS.map((group) => ({
    ...group,
    shortcuts: group.shortcuts.filter(
      (shortcut) =>
        listed(group.scope, shortcut) &&
        listedHere(shortcut, here(group.scope) || group.scope === 'everywhere', present),
    ),
  })).filter((group) => group.shortcuts.length > 0);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] gap-5 overflow-y-auto sm:max-w-3xl"
        onKeyDown={(event) => {
          if (event.key === '?' && !event.metaKey && !event.ctrlKey && !event.altKey) {
            event.preventDefault();
            onOpenChange(false);
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>
            They never fire while you type, with a dialog open, or with {mac ? '⌘' : 'Ctrl'} or Alt
            held.
          </DialogDescription>
        </DialogHeader>
        <div className="gap-x-10 sm:columns-2">
          {groups.map((group) => (
            <section
              key={group.scope}
              aria-labelledby={`keys-${group.scope}`}
              className="mb-6 break-inside-avoid last:mb-0"
            >
              <h3
                id={`keys-${group.scope}`}
                className="mb-1.5 flex items-center gap-2 type-section"
              >
                {group.title}
                {here(group.scope) && (
                  <Badge variant="secondary" className="bg-tint text-tint-ink">
                    On this page
                  </Badge>
                )}
              </h3>
              {group.note && <p className="mb-1.5 text-muted-foreground text-xs">{group.note}</p>}
              <dl className="grid">
                {group.shortcuts.map((shortcut) => (
                  <div
                    key={shortcut.id}
                    className="flex items-center justify-between gap-4 border-b py-1.5 last:border-b-0"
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
