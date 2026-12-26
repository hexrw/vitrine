// One step of an answer, as one quiet line: a tool the assistant used. In a session's chat the line
// opens to what the call did (a button with a chevron, its state as the mark, what it changed and
// how long it took at the end); on the Master page it is the step's words after a dot.
import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export function StepLine({
  verb,
  what = null,
  code = false,
  failed = false,
  mark,
  trailing,
  nested = false,
  open,
  onToggle,
  label,
}: {
  verb: string;
  /** What it acted on, quieter than the verb. */
  what?: string | null;
  /** `what` is code (a command, a path). */
  code?: boolean;
  failed?: boolean;
  /** The mark before the words; a dot when none is given. */
  mark?: ReactNode;
  /** At the line's end: what it changed, how long it took. */
  trailing?: ReactNode;
  /** Inside another step (a subagent's own): smaller. */
  nested?: boolean;
  /** Given with `onToggle`: the line is a button that opens the step. */
  open?: boolean;
  onToggle?: () => void;
  /** The button's name. */
  label?: string;
}) {
  const full = [verb, what].filter(Boolean).join(' ');
  if (!onToggle) {
    return (
      <div className="flex min-w-0 items-center gap-1.5">
        {mark ?? <span aria-hidden="true" className="size-1 rounded-full bg-current opacity-60" />}
        {verb}
        {what && <> {what}</>}
        {trailing}
      </div>
    );
  }
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={label ?? full}
      onClick={onToggle}
      title={full}
      className={cn(
        'group/call flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1 text-left text-[0.8125rem] leading-5 outline-none hover:bg-fill/60 focus-visible:ring-2 focus-visible:ring-ring/50',
        nested && 'text-xs',
      )}
    >
      {mark}
      <span data-step-words="" className="min-w-0 truncate">
        <span className={cn('text-foreground/85', failed && 'text-destructive')}>{verb}</span>
        {what && (
          <>
            {' '}
            {code ? (
              <code className="font-mono text-[0.75rem] text-muted-foreground">{what}</code>
            ) : (
              <span className="text-muted-foreground">{what}</span>
            )}
          </>
        )}
      </span>
      {/* That it opens, at rest: a small chevron right after the line's words, turned when open. */}
      <ChevronRight
        aria-hidden="true"
        data-call-opens=""
        className={cn(
          '-ml-1 size-3.5 shrink-0 text-muted-foreground transition-transform group-hover/call:text-foreground',
          open && 'rotate-90',
        )}
      />
      <span className="flex-1" />
      {trailing}
    </button>
  );
}
