import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** Copies text; a toast says so, or that the clipboard refused (with the text to copy by hand). */
export async function copyText(text: string, what: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`Copied ${what}`);
    return true;
  } catch {
    toast.error(`The clipboard refused ${what}`, { description: text.slice(0, 400) });
    return false;
  }
}

/** A small button that copies `text`; its icon turns to a tick for a moment once it has. */
export function CopyButton({
  text,
  what,
  label = `Copy ${what}`,
  showLabel,
  className,
  tabIndex,
}: {
  text: string;
  /** What is copied, for the toast: "the cell", "the command". */
  what: string;
  label?: string;
  /** Words beside the icon, when the button has room for them. */
  showLabel?: string;
  className?: string;
  tabIndex?: number;
}) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const id = window.setTimeout(() => setDone(false), 1500);
    return () => window.clearTimeout(id);
  }, [done]);
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={showLabel ? undefined : label}
      title={label}
      tabIndex={tabIndex}
      onClick={(event) => {
        event.stopPropagation();
        void copyText(text, what).then(setDone);
      }}
      className={cn('size-7 text-muted-foreground hover:text-foreground', className)}
    >
      {done ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      {showLabel}
    </Button>
  );
}
