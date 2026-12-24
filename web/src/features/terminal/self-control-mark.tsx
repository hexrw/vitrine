// The mark of a session that asked to go to sleep or to be archived once its turn has ended
// (docs/sessions.md, "A session ends itself"), on its row and in its bar: a quiet icon and a few
// words; its tooltip and accessible name say it in full, with the why it gave, and a small Cancel
// beside it takes it back, as the session's menu and its page do. Nothing when it asked for nothing.
// The words: lib/self-control.ts.
import type { HostedSession } from '@shared/types';
import { Archive, Moon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SELF_CONTROL } from '@/lib/glossary-terminal';
import { selfControlCancel, selfControlMark } from '@/lib/self-control';
import { cn } from '@/lib/utils';

function SelfControlMark({
  session,
  words,
}: {
  session: Pick<HostedSession, 'selfControl'>;
  words?: string | undefined;
}) {
  const mark = selfControlMark(session);
  if (!mark) return null;
  const Icon = mark.action === 'archive' ? Archive : Moon;
  return (
    <span
      role="img"
      aria-label={mark.label}
      title={mark.label}
      data-self-control={mark.action}
      className="inline-flex min-w-0 items-center gap-1 text-muted-foreground text-xs"
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      <span aria-hidden="true" className={cn('truncate', words)}>
        {mark.short}
      </span>
    </span>
  );
}

/** The mark with its Cancel: a row's line under its link, and the bar's. */
export function SelfControlLine({
  session,
  title,
  onCancel,
  pending,
  words,
  className,
}: {
  session: Pick<HostedSession, 'selfControl'>;
  /** The session's title, for the button's name in a list of several. */
  title?: string;
  onCancel: () => void;
  pending?: boolean;
  /** The words' own classes: the bar hides them when it is narrow. */
  words?: string;
  className?: string;
}) {
  const cancel = selfControlCancel(session, title);
  if (!cancel) return null;
  return (
    <span data-self-control-line="" className={cn('flex min-w-0 items-center gap-1', className)}>
      <SelfControlMark session={session} words={words} />
      <Button
        variant="ghost"
        size="xs"
        aria-label={cancel}
        title={cancel}
        disabled={pending}
        className="shrink-0 pointer-coarse:h-11 pointer-coarse:px-3"
        onClick={onCancel}
      >
        {SELF_CONTROL.cancelShort}
      </Button>
    </span>
  );
}
