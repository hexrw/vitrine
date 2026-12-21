// The lines of what an answer changed (settings, Inbox marks, a reminder), each before and after,
// with Undo while one can still be put back: under the helper's answers and the master's alike.
import { SETTINGS as REGISTRY_WORDS } from '@shared/settings-registry';
import type { HelperChange } from '@shared/types';
import { Button } from '@/components/ui/button';
import { HELPER_TEXT } from '@/lib/glossary-helper';
import { SETTINGS as SETTINGS_WORDS } from '@/lib/glossary-settings';
import { valueText } from '@/lib/settings-page';
import { cn } from '@/lib/utils';

const VALUE_WORDS = { on: SETTINGS_WORDS.on, off: SETTINGS_WORDS.off, none: '—' };

export function ChangeList({
  changes,
  undo,
}: {
  changes: HelperChange[];
  undo: (() => void) | null;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-card px-3 py-2 text-xs shadow-card">
      <ul className="min-w-0 flex-1">
        {changes.map((c) => {
          const def = REGISTRY_WORDS.find((d) => d.key === c.key);
          const before = def ? valueText(def, c.before, VALUE_WORDS) : c.beforeText;
          const after = def ? valueText(def, c.after, VALUE_WORDS) : c.afterText;
          return (
            <li
              key={`${c.key}-${c.revert ? 'r' : 'c'}`}
              className={cn(c.undone && 'text-muted-foreground line-through')}
            >
              {HELPER_TEXT.changed(def?.label ?? c.label, before, after)}
            </li>
          );
        })}
      </ul>
      {undo ? (
        <Button variant="outline" size="sm" className="h-7" onClick={undo}>
          {HELPER_TEXT.undo}
        </Button>
      ) : (
        changes.some((c) => c.undone) && (
          <span className="text-muted-foreground">{HELPER_TEXT.undone}</span>
        )
      )}
    </div>
  );
}
