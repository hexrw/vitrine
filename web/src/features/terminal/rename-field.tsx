// A hosted session's title edited in place, in its row or in the terminal's bar: Enter saves it,
// Esc puts it back, leaving the field saves what changed. An empty name brings back the default
// title (the placeholder shows it). The caller hears how it ended, to put the focus back.
import { useEffect, useRef, useState } from 'react';
import { Input } from '@/components/ui/input';
import { TERMINAL } from '@/lib/glossary-terminal';

export type RenameEnd = 'enter' | 'escape' | 'blur';

export function RenameField({
  title,
  placeholder,
  onDone,
  className,
  label = TERMINAL.rename,
}: {
  /** The title as stored ('' when it has none). */
  title: string;
  /** The title it gets back when emptied. */
  placeholder: string;
  /** The new title, or null when nothing changed. */
  onDone: (title: string | null, how: RenameEnd) => void;
  className?: string;
  /** The field's name for a screen reader: Rename, unless it names something else (a group). */
  label?: string;
}) {
  const [value, setValue] = useState(title);
  // Focused once the page's effects ran, not as the field is drawn: a menu that just closed holds
  // the focus inside it until its own effects let go, and would take it back from the field.
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
  }, []);
  // Once: Esc or Enter unmounts the field, which may blur it after.
  const done = useRef(false);
  // Taken back from a closing menu (below): the text typed so far stays, not selected.
  const regained = useRef(false);
  const finish = (how: RenameEnd) => {
    if (done.current) return;
    done.current = true;
    onDone(how === 'escape' || value === title ? null : value, how);
  };
  return (
    <form
      className={className}
      onSubmit={(event) => {
        event.preventDefault();
        finish('enter');
      }}
    >
      <Input
        ref={input}
        aria-label={label}
        value={value}
        placeholder={placeholder}
        onChange={(event) => setValue(event.target.value)}
        onFocus={(event) => {
          if (regained.current) regained.current = false;
          else event.currentTarget.select();
        }}
        onBlur={(event) => {
          // The menu Rename came from, closing, shrinks away from a pointer left on its entry,
          // and its entry's leave hands the menu the focus: nobody moved it, the field keeps it.
          const to = event.relatedTarget;
          if (to instanceof Element && to.closest('[role="menu"][data-state="closed"]')) {
            regained.current = true;
            event.currentTarget.focus();
            return;
          }
          finish('blur');
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            finish('escape');
          }
        }}
        className="h-8 pointer-coarse:h-11"
      />
    </form>
  );
}
