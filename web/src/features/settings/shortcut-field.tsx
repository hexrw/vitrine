// The Settings page's field for a shortcut: it shows the combination and, while it has the focus,
// takes the next one pressed (lib/shortcut-keys.ts says what a key means).
import { PANEL_SHORTCUT, shortcutWords } from '@shared/shortcut';
import { type KeyboardEvent, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SHORTCUT_FIELD } from '@/lib/glossary-settings';
import { heldKeys, recordKey } from '@/lib/shortcut-keys';
import { cn } from '@/lib/utils';
import { onMac } from '../shortcuts/keys-view';

export function ShortcutField({
  id,
  value,
  onSave,
  onReset,
}: {
  id: string;
  /** Empty for the default. */
  value: string;
  onSave: (shortcut: string) => void;
  onReset: () => void;
}) {
  const mac = onMac();
  const [focused, setFocused] = useState(false);
  const [held, setHeld] = useState('');
  const [why, setWhy] = useState<string | null>(null);
  const usual = shortcutWords(PANEL_SHORTCUT, mac);
  const noteId = `${id}-note`;
  const note = why ? SHORTCUT_FIELD.refused(why) : focused ? SHORTCUT_FIELD.recording : null;

  const press = (event: KeyboardEvent<HTMLInputElement>) => {
    const pressed = recordKey(event, mac);
    if (pressed.kind === 'pass') return;
    // Neither the browser's nor the page's: these keys are only being named here.
    event.preventDefault();
    event.stopPropagation();
    setHeld(pressed.kind === 'held' ? pressed.held : '');
    setWhy(pressed.kind === 'refused' ? pressed.why : null);
    if (pressed.kind === 'full' && pressed.shortcut !== value) onSave(pressed.shortcut);
    if (pressed.kind === 'clear' && value !== '') onReset();
  };

  return (
    <div className="grid justify-items-end gap-1">
      <div className="flex items-center gap-2">
        {value !== '' && (
          <Button
            variant="outline"
            size="sm"
            aria-label={SHORTCUT_FIELD.resetLabel(usual)}
            title={SHORTCUT_FIELD.resetLabel(usual)}
            // The field keeps the focus: without it the line below goes, the row closes up, and the
            // button is no longer under the pointer when the press ends.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              setWhy(null);
              onReset();
            }}
          >
            {SHORTCUT_FIELD.reset}
          </Button>
        )}
        <Input
          id={id}
          readOnly
          value={held ? SHORTCUT_FIELD.held(held) : shortcutWords(value, mac)}
          placeholder={usual}
          autoComplete="off"
          aria-invalid={why !== null}
          aria-describedby={note ? noteId : undefined}
          onKeyDown={press}
          onKeyUp={(event) => setHeld((was) => was && heldKeys(event, mac))}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            setHeld('');
            setWhy(null);
          }}
          className="h-8 w-56 max-w-full"
        />
      </div>
      {note && (
        <p
          id={noteId}
          role={why ? 'alert' : undefined}
          className={cn(
            'max-w-72 text-right text-xs',
            why ? 'text-destructive' : 'text-muted-foreground',
          )}
        >
          {note}
        </p>
      )}
    </div>
  );
}
