// A list setting of the owner's own words (Never accept): each word with a way to remove it, and
// a field to add one. Stock controls; saved as the list changes.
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
  onChange,
}: {
  id: string;
  label: string;
  words: readonly string[];
  max: number;
  onChange: (next: string[], word: string, added: boolean) => void;
}) {
  const [text, setText] = useState('');
  const word = text.trim();
  const add = () => {
    if (!word || words.includes(word) || words.length >= max) return;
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
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          add();
        }}
      >
        <Input
          id={id}
          value={text}
          maxLength={200}
          placeholder={SETTINGS.wordPlaceholder}
          aria-label={SETTINGS.wordAddLabel(label)}
          onChange={(event) => setText(event.target.value)}
          className="max-w-md"
        />
        <Button type="submit" variant="outline" disabled={!word || words.includes(word)}>
          {SETTINGS.wordAdd}
        </Button>
      </form>
    </div>
  );
}
