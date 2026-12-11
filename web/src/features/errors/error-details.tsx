// The details of an error, readable and selectable, with Copy details: what every error surface
// shows under its title. Loads with the board: the full page must show when nothing else loads.
import { Check, ChevronRight, Copy } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { detailRows, detailsText, type ErrorView } from '@/lib/errors';
import { ERRORS } from '@/lib/glossary-errors';
import { cn } from '@/lib/utils';

/**
 * Puts `text` on the clipboard. Where the browser refuses (a page not served from this machine
 * has no clipboard API), it selects `node`, which holds the same text, and asks the browser to
 * copy the selection; if that fails too the text stays selected for ⌘C.
 */
async function copy(text: string, node: HTMLElement | null): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    if (!node) return false;
    const range = document.createRange();
    range.selectNodeContents(node);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    }
  }
}

function Stack({ label, text }: { label: string; text: string }): ReactNode {
  return (
    <div className="mt-4">
      <p className="font-medium text-muted-foreground text-xs">{label}</p>
      <pre
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls takes the keys to scroll
        tabIndex={0}
        className="mt-1.5 max-h-56 overflow-auto rounded-lg bg-background/80 p-3 font-mono text-[0.75rem] leading-relaxed outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-black/20"
      >
        {text}
      </pre>
    </div>
  );
}

/**
 * "Details", open or closed to start with: the error, where, the request, the server's error id,
 * when, the app's build and the browser, then the stack traces, all selectable; Copy details
 * copies them as plain text.
 */
export function ErrorDetails({
  view,
  open = false,
  className,
}: {
  view: ErrorView;
  open?: boolean;
  className?: string;
}): ReactNode {
  const [said, setSaid] = useState<'copied' | 'refused' | null>(null);
  const plain = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (said !== 'copied') return;
    const id = window.setTimeout(() => setSaid(null), 2000);
    return () => window.clearTimeout(id);
  }, [said]);
  const { details } = view;
  return (
    <div
      className={cn('relative rounded-xl bg-muted/60 text-left dark:bg-white/[0.04]', className)}
    >
      <details open={open} className="group">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-xl py-2 pr-40 pl-3 font-medium text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
          <ChevronRight
            aria-hidden="true"
            className="size-4 text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none"
          />
          {ERRORS.details}
        </summary>
        <div className="px-4 pb-4">
          <dl className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm max-sm:grid-cols-1 max-sm:gap-y-0">
            {detailRows(details).map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-muted-foreground max-sm:mt-2">{label}</dt>
                <dd className="min-w-0 select-text break-words [overflow-wrap:anywhere]">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
          {details.stack && <Stack label={ERRORS.rows.stack} text={details.stack} />}
          {details.componentStack && (
            <Stack label={ERRORS.rows.componentStack} text={details.componentStack} />
          )}
        </div>
      </details>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() =>
          void copy(detailsText(view), plain.current).then((ok) =>
            setSaid(ok ? 'copied' : 'refused'),
          )
        }
        className="absolute top-1.5 right-1.5 bg-card"
      >
        {said === 'copied' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        {said === 'copied' ? ERRORS.copied : ERRORS.copy}
      </Button>
      <p
        role="status"
        className={said === 'refused' ? 'px-4 pb-3 text-muted-foreground text-sm' : 'sr-only'}
      >
        {said === 'refused' ? ERRORS.copyRefused : said === 'copied' ? ERRORS.copied : ''}
      </p>
      {/* The text Copy details copies, for the browser's own copy where the clipboard refuses. */}
      <pre ref={plain} aria-hidden="true" className="sr-only">
        {detailsText(view)}
      </pre>
    </div>
  );
}
