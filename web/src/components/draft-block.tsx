import { useId } from 'react';
import { CopyButton } from '@/components/copy-button';
import { COPY_DRAFT, DRAFT } from '@/lib/glossary-todo';
import { cn } from '@/lib/utils';

/**
 * The text a session drafted for the owner to post or send, exactly as written (spaces, blank
 * lines and all), with one button that copies it as plain text. A long one scrolls.
 */
export function DraftBlock({
  text,
  what = 'the draft',
  className,
}: {
  text: string;
  /** What the toast says was copied. */
  what?: string;
  className?: string;
}) {
  const id = useId();
  return (
    <figure
      aria-labelledby={id}
      data-slot="draft"
      className={cn(
        'grid min-w-0 gap-1 rounded-xl bg-fill px-3 pt-1.5 pb-2.5 text-foreground',
        className,
      )}
    >
      <figcaption className="flex items-center justify-between gap-2">
        <span id={id} className="text-muted-foreground text-xs">
          {DRAFT}
        </span>
        <CopyButton text={text} what={what} label={COPY_DRAFT} className="-mr-1.5" />
      </figcaption>
      {/* The browser lets the keyboard into a long draft that scrolls. */}
      <div className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-sm text-sm leading-6 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
        {text}
      </div>
    </figure>
  );
}
