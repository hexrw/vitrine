// A session's terminal as the pages draw it: terminal-view.tsx, and xterm with it (130 kB gzipped),
// is fetched the first time a terminal shows, so the Sessions list, which every page has in its
// column, comes without it. Until then the terminal's place says that it connects, as it does
// afterwards, and what the person does meanwhile counts: the focus they gave or asked for.
import { type ReactNode, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { toast } from 'sonner';
import { latePart } from '@/components/late-part';
import { Spinner } from '@/components/ui/spinner';
import { loadTerminalView } from '@/lazy';
import { TERMINAL } from '@/lib/glossary-terminal';
import { cn } from '@/lib/utils';
import type { TerminalViewHandle, TerminalViewProps } from './terminal-view';
import { useAttachFocus } from './use-attach-focus';

export type { TerminalViewHandle } from './terminal-view';

const view = latePart(loadTerminalView);

/** How long a terminal nobody sees, under the chat, lets the chat's own code come first. */
const UNSEEN_MS = 1000;

export function LateTerminal({ ref, ...props }: TerminalViewProps): ReactNode {
  const screenRef = useRef<HTMLDivElement>(null);
  const askedRef = useRef(false);
  const viewRef = useRef<TerminalViewHandle>(null);
  const focus = useAttachFocus(props.sessionId, screenRef);
  const seen = props.hidden === undefined || props.hidden === false;
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (seen) return;
    const timer = window.setTimeout(() => setWaited(true), UNSEEN_MS);
    return () => window.clearTimeout(timer);
  }, [seen]);
  const code = view.usePart(seen || waited);
  // What was asked for of one session's terminal is not asked of the next one's.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each session shown
  useEffect(() => {
    askedRef.current = false;
  }, [props.sessionId]);
  useImperativeHandle(ref, (): TerminalViewHandle => {
    /** Asked for before the terminal is here: it takes the focus once it has attached. */
    const later = () => {
      askedRef.current = true;
      focus.anew();
    };
    return {
      focus: () => (viewRef.current ? viewRef.current.focus() : later()),
      ask: () => (viewRef.current ? viewRef.current.ask() : later()),
      fit: () => viewRef.current?.fit(),
      hasSelection: () => viewRef.current?.hasSelection() ?? false,
      copySelection: async (mode) => (await viewRef.current?.copySelection(mode)) ?? false,
      say: (text, error = false) => {
        if (viewRef.current) viewRef.current.say(text, error);
        else if (error) toast.error(text);
        else toast.success(text);
      },
    };
  }, [focus]);
  if (code) {
    return <code.TerminalView {...props} ref={viewRef} since={{ screenRef, focus, askedRef }} />;
  }
  return (
    <div
      className={cn(
        'grid min-h-0 flex-1 place-items-center bg-(--term-bg,var(--card)) p-4',
        props.className,
      )}
      data-terminal=""
      data-link="connecting"
    >
      <p className="flex items-center gap-2 text-muted-foreground" role="status">
        <Spinner /> {TERMINAL.connecting}
      </p>
    </div>
  );
}
