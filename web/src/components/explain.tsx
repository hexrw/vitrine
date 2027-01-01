// What a control does, on hover, by keyboard and by touch: the app's tooltip over the control and a
// small "i" beside it, which a phone's finger and the Tab key reach. For a control whose name alone
// leaves open what it does not do or what it costs.
import { Info } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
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
  const id = useId();
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <span className="inline-flex max-w-full items-center gap-1.5" data-explain="">
          {children}
          <button
            type="button"
            aria-label={EXPLAIN.about(name)}
            aria-describedby={id}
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
