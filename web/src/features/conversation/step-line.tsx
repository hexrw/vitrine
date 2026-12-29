// One step of an answer, as one quiet line of 24 px: a tool the assistant used. Its mark stands in
// the gutter, then the verb and what it acted on, then its facts at the right edge. In a session's
// chat the line opens to what the call did (a button with a chevron); on the Master page it is the
// step's words alone.
import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { StateShape } from '@/components/state-shape';
import { cn } from '@/lib/utils';

const GRID = 'grid min-h-6 min-w-0 grid-cols-[var(--chat-gutter)_minmax(0,1fr)_auto] items-center';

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
  /** What it acted on. */
  what?: string | null;
  /** `what` is code (a command, a path): in monospace, in ink. */
  code?: boolean;
  failed?: boolean;
  /** The mark in the gutter; a tick when none is given. */
  mark?: ReactNode;
  /** At the line's end, in monospace: what it changed, how long it took. */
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
  const gutter = (
    <span className="grid place-items-center">{mark ?? <StateShape shape="done" />}</span>
  );
  if (!onToggle) {
    return (
      <div className={GRID}>
        {gutter}
        {/* A path has no place to break of its own. */}
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {verb}
          {what && <> {what}</>}
        </span>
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
        GRID,
        'group/call w-full cursor-pointer rounded-sm pr-2 text-left text-sm outline-none hover:bg-fill focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:min-h-11',
        nested && 'text-xs',
      )}
    >
      {gutter}
      <span className="flex min-w-0 items-center gap-1">
        <span data-step-words="" className="min-w-0 truncate">
          <span className={cn('text-foreground', failed && 'text-destructive')}>{verb}</span>
          {what && (
            <>
              {' '}
              {code ? (
                <code className="ml-0.5 font-mono text-foreground text-xs">{what}</code>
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
            'size-3 shrink-0 text-muted-foreground group-hover/call:text-foreground',
            open && 'rotate-90',
          )}
        />
      </span>
      <span data-step-facts="" className="fact flex items-center gap-2 pl-3">
        {trailing}
      </span>
    </button>
  );
}
