// The messages that wait for Claude to read them, above the prompt box of a session through the
// Agent SDK (docs/chat.md): quiet rows with Withdraw, or only how many (lib/chat-queue.ts).
import { Hourglass, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { attachmentsIn } from '@/lib/attachments';
import type { QueueView } from '@/lib/chat-queue';
import { BOX, QUEUE } from '@/lib/glossary-chat';

const LINE =
  'grid min-h-6 min-w-0 grid-cols-[var(--chat-gutter)_minmax(0,1fr)_auto] items-center text-muted-foreground text-xs';

/** What a message says in one line: its words, else that it is files. */
const words = (text: string) => attachmentsIn(text).text.trim() || BOX.attach.sent;

export function QueuedMessages({
  view,
  onWithdraw,
}: {
  view: QueueView;
  onWithdraw: (message: { uuid: string; text: string }) => void;
}) {
  if (!view) return null;
  if (view.kind === 'count') {
    return (
      <p role="status" data-chat-queued-count="" className={LINE}>
        <Hourglass aria-hidden="true" className="size-3.5 justify-self-center" />
        <span className="min-w-0 truncate">{view.words}</span>
      </p>
    );
  }
  return (
    <ul aria-label={QUEUE.list} className="grid" data-chat-queue="">
      {view.rows.map(({ message, asking, refused }) => {
        const text = words(message.text);
        return (
          <li key={message.uuid} data-chat-queued={message.uuid} className={LINE}>
            <Hourglass aria-hidden="true" className="size-3.5 justify-self-center" />
            <span className="min-w-0 flex-1 truncate" title={message.text}>
              {text}
            </span>
            {refused ? (
              <span role="status" className="shrink-0 text-waiting-ink max-sm:shrink">
                {refused}
              </span>
            ) : (
              <Button
                variant="ghost"
                size="xs"
                className="shrink-0 pointer-coarse:h-11"
                aria-label={`${QUEUE.withdraw}: ${text}`}
                title={QUEUE.withdrawHint}
                disabled={asking}
                onClick={() => onWithdraw(message)}
              >
                {asking ? (
                  <Spinner className="size-3" aria-hidden="true" />
                ) : (
                  <Undo2 aria-hidden="true" />
                )}
                {QUEUE.withdraw}
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
