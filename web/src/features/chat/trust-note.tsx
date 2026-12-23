// In place of an empty conversation while Claude Code asks whether to trust the folder (asksTrust
// in lib/hosted.ts): what it asks, and the way to the terminal, where the owner answers it. Vitrine
// does not answer from here.
import { Link } from '@tanstack/react-router';
import { SquareTerminal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CHAT } from '@/lib/glossary-chat';

export function TrustNote({
  hostedId,
  onTerminal,
}: {
  hostedId: string;
  /** Shows the terminal beside the chat (the Sessions page); without it, a link there. */
  onTerminal?: () => void;
}) {
  return (
    <section
      aria-label={CHAT.trust.title}
      data-chat-trust=""
      className="grid gap-2 rounded-xl bg-waiting-wash px-3.5 py-3 text-sm"
    >
      <div role="status" className="grid gap-0.5 text-waiting-ink">
        <p className="font-medium">{CHAT.trust.title}</p>
        <p>{CHAT.trust.why}</p>
      </div>
      <div className="flex">
        {onTerminal ? (
          <Button
            size="sm"
            variant="outline"
            className="bg-card pointer-coarse:h-11"
            onClick={onTerminal}
          >
            <SquareTerminal aria-hidden="true" /> {CHAT.showTerminal}
          </Button>
        ) : (
          <Button asChild size="sm" variant="outline" className="bg-card pointer-coarse:h-11">
            <Link to="/sessions/{-$id}" params={{ id: hostedId }} search={{ pane: 'terminal' }}>
              <SquareTerminal aria-hidden="true" /> {CHAT.showTerminal}
            </Link>
          </Button>
        )}
      </div>
    </section>
  );
}
