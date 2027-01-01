// What a control does, on hover, by keyboard and by touch: the app's tooltip over the control and a
// small "i" beside it, which a phone's finger and the Tab key reach. For a control whose name alone
// leaves open what it does not do or what it costs.
import { Info } from 'lucide-react';
import { type ReactNode, useId, useRef, useState } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { EXPLAIN } from '@/lib/glossary-menus';

/** One thing said: a word or two in front of it, and the sentence. */
export type Explained = readonly (readonly [lead: string, text: string])[];

export function Explain({
  name,
  says,
  children,
}: {
  /** The control's name, for the "i". */
  name: string;
  says: Explained;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const id = useId();
  // Never over the control's own open list.
  const change = (next: boolean) =>
    setOpen(next && !box.current?.querySelector('[aria-expanded="true"]'));
  return (
    <Tooltip open={open} onOpenChange={change}>
      <TooltipTrigger asChild>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: it only hears the focus of what is in it */}
        <span
          ref={box}
          // Only the "i" opens it by focus: a list that closes gives the focus back to its control,
          // and the words would then stay over the page after a choice, or after a finger's tap.
          onFocus={(event) => {
            if (!(event.target as Element).closest('[data-explain-about]')) event.preventDefault();
          }}
          className="inline-flex max-w-full items-center gap-1.5"
          data-explain=""
        >
          {children}
          <button
            type="button"
            data-explain-about=""
            aria-label={EXPLAIN.about(name)}
            aria-describedby={id}
            // Pointed at, it opens at once, also right after the control's list was used.
            onPointerEnter={(event) => event.pointerType !== 'touch' && setOpen(true)}
            // The trigger around it closes the tooltip on a press: this one opens it.
            onClick={(event) => {
              event.stopPropagation();
              setOpen(true);
            }}
            className="relative shrink-0 rounded-full text-muted-foreground outline-none before:absolute before:-inset-1.5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:before:-inset-3.5"
          >
            <Info aria-hidden="true" className="size-4" />
          </button>
          <span id={id} className="sr-only">
            {says.map(([lead, text]) => `${lead}: ${text}`).join(' ')}
          </span>
        </span>
      </TooltipTrigger>
      <TooltipContent
        side="top"
        collisionPadding={12}
        className="grid max-w-[min(22rem,calc(100vw-1.5rem))] gap-1 text-pretty text-left"
      >
        {says.map(([lead, text]) => (
          <p key={lead}>
            <span className="font-semibold">{lead}:</span> {text}
          </p>
        ))}
      </TooltipContent>
    </Tooltip>
  );
}
