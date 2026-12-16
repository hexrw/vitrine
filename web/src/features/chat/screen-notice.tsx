// Above the prompt box while the session's terminal shows a screen of Claude Code's own that the
// chat cannot draw (lib/screen-notice.ts): what it is, its keys there, Show the terminal (on the
// Sessions page) or Open the terminal (elsewhere), and Close it (Esc) where Esc leaves it without
// choosing anything. Claude Code's question dialog gets the board's answer box as well.
import { Link } from '@tanstack/react-router';
import { SquareTerminal, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SessionDialogBox } from '@/features/answers/dialog-box';
import { CHAT } from '@/lib/glossary-chat';
import type { ScreenNotice } from '@/lib/screen-notice';

const S = CHAT.screen;

export function ScreenNoticeCard({
  notice,
  sessionId,
  hostedId,
  onTerminal,
  onClose,
  closing = false,
}: {
  notice: ScreenNotice;
  sessionId: string | null;
  hostedId: string | null;
  /** Shows the terminal beside the chat (the Sessions page); without it, a link there. */
  onTerminal?: () => void;
  /** Sends Esc; offered only where Esc leaves it. */
  onClose: () => void;
  closing?: boolean;
}) {
  const title = notice.question ? S.asks : notice.name ? S.named(notice.name) : S.unnamed;
  return (
    <section
      aria-label={title}
      data-screen-notice=""
      className="grid gap-2 rounded-xl bg-waiting-wash px-3.5 py-3 text-sm"
    >
      <div role="status" className="grid gap-0.5">
        <p className="font-medium text-waiting-ink">{title}</p>
        <p className="text-waiting-ink">{notice.escCloses ? S.why : S.whyAsks}</p>
        {notice.keys && <p className="text-[0.8125rem] text-waiting-ink">{S.keys(notice.keys)}</p>}
        <p className="text-[0.8125rem] text-waiting-ink">{S.held}</p>
      </div>
      {notice.question && sessionId && (
        <SessionDialogBox sessionId={sessionId} className="text-[0.8125rem]" />
      )}
      <div className="flex flex-wrap gap-2">
        {onTerminal ? (
          <Button size="sm" variant="outline" className="bg-card" onClick={onTerminal}>
            <SquareTerminal aria-hidden="true" /> {CHAT.showTerminal}
          </Button>
        ) : hostedId ? (
          <Button asChild size="sm" variant="outline" className="bg-card">
            <Link to="/sessions/{-$id}" params={{ id: hostedId }} search={{ pane: 'terminal' }}>
              <SquareTerminal aria-hidden="true" /> {S.open}
            </Link>
          </Button>
        ) : null}
        {notice.escCloses && hostedId && (
          <Button
            size="sm"
            variant="ghost"
            title={S.closeHint}
            aria-keyshortcuts="Escape"
            disabled={closing}
            onClick={onClose}
          >
            <X aria-hidden="true" /> {S.close}
          </Button>
        )}
      </div>
    </section>
  );
}
