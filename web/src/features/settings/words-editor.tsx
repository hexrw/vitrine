// A list setting of the owner's own words (Never accept): each word with a way to remove it, and
// a field to add one. Stock controls; saved as the list changes. A word it cannot take (the list
// full, or one `check` refuses) is not saved, and the line under the field says why.
import { X } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SETTINGS } from '@/lib/glossary-settings';

export function WordsEditor({
  id,
  label,
  words,
  max,
  placeholder,
  check,
  onChange,
}: {
  id: string;
  label: string;
  words: readonly string[];
  max: number;
  /** What the field shows while empty; the Never accept words' by default. */
  placeholder?: string;
  /** Why a word cannot be added, in plain words, or null when it can. */
  check?: (word: string) => string | null;
  onChange: (next: string[], word: string, added: boolean) => void;
}) {
  const [text, setText] = useState('');
  const [refused, setRefused] = useState<string | null>(null);
  const word = text.trim();
  const add = () => {
    if (!word || words.includes(word)) return;
    const why = words.length >= max ? SETTINGS.wordsFull(max) : (check?.(word) ?? null);
    setRefused(why);
    if (why) return;
    onChange([...words, word], word, true);
    setText('');
  };
  return (
    <div className="grid w-full gap-2">
      {words.length === 0 ? (
        <p className="text-muted-foreground text-sm">{SETTINGS.wordsNone}</p>
      ) : (
        <ul className="flex flex-wrap gap-1.5" aria-label={label}>
          {words.map((w) => (
            <li
              key={w}
              className="flex items-center gap-1 rounded-full bg-fill py-0.5 pr-0.5 pl-2.5 font-mono text-[0.8125rem]"
            >
              {w}
              <Button
                variant="ghost"
                size="icon-xs"
                className="size-5 rounded-full"
                aria-label={SETTINGS.wordRemove(w)}
                title={SETTINGS.wordRemove(w)}
                onClick={() =>
                  onChange(
                    words.filter((x) => x !== w),
                    w,
                    false,
                  )
                }
              >
                <X aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {/* No form of its own: it also sits inside another (the New session dialog's), where Enter
          must add the word, never submit that form. */}
      <div className="flex gap-2">
        <Input
          id={id}
          value={text}
          maxLength={200}
          placeholder={placeholder ?? SETTINGS.wordPlaceholder}
          aria-label={SETTINGS.wordAddLabel(label)}
          aria-invalid={refused ? true : undefined}
          aria-describedby={refused ? `${id}-refused` : undefined}
          onChange={(event) => {
            setText(event.target.value);
            setRefused(null);
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
            event.preventDefault();
            add();
          }}
          className="max-w-md pointer-coarse:h-11"
        />
        <Button
          type="button"
          variant="outline"
          className="pointer-coarse:h-11"
          disabled={!word || words.includes(word)}
          onClick={add}
        >
          {SETTINGS.wordAdd}
        </Button>
      </div>
      {refused && (
        <p id={`${id}-refused`} role="alert" className="text-destructive text-xs">
          {refused}
        </p>
      )}
    </div>
  );
}
