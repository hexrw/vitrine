// Back in a page's bar on a phone, as iOS has it: a chevron and the name of the page it leads to,
// first in the bar, 44 px tall, in the colour of links. There is one kind: `BarBack` where Back does
// something (a detail put away, the history's own step), and `BackFace` in a link that wears
// `BACK_LOOK` where it only leads somewhere. The words give way in a bar too narrow for them and
// stay its name.
import { ChevronLeft } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** What Back looks like, on a stock ghost button. */
export const BACK_LOOK =
  'h-7 max-w-36 shrink-0 gap-0 px-1 font-normal text-link hover:text-link pointer-coarse:h-11';

/** The chevron and the page's name. */
export function BackFace({ name }: { name?: string }): ReactNode {
  return (
    <>
      <ChevronLeft aria-hidden="true" className="size-5 phone:size-6" />
      {name && <span className="min-w-0 truncate pr-1 @max-[19rem]/pane:sr-only">{name}</span>}
    </>
  );
}

export function BarBack({
  name,
  label,
  onBack,
  className,
  ...rest
}: {
  /** The page it leads to, by its name: shown beside the chevron. */
  name?: string;
  /** Its name for a screen reader, where the words shown do not say it. */
  label?: string;
  onBack: () => void;
} & Omit<ComponentProps<typeof Button>, 'name' | 'onClick'>): ReactNode {
  return (
    <Button
      variant="ghost"
      size="sm"
      data-bar-back=""
      aria-label={label}
      onClick={onBack}
      {...rest}
      className={cn(BACK_LOOK, !name && 'w-7 justify-center pointer-coarse:w-11', className)}
    >
      <BackFace name={name} />
    </Button>
  );
}
