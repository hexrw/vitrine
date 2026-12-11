// Chat | Terminal in a session's pane (docs/chat.md): two views of one session. Switching never
// touches the session: the terminal keeps running under the chat with its screen and scroll. The
// choice is remembered in this browser; one this browser has not made follows the setting
// sessionDefaultView. On a phone only the other view's button shows, to leave the bar room.
import type { SessionDefaultView } from '@shared/types';
import { MessageSquare, SquareTerminal } from 'lucide-react';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useStored } from '@/hooks/use-stored';
import { CHAT } from '@/lib/glossary-chat';

export type PaneView = SessionDefaultView;

const isView = (raw: string | null): raw is PaneView => raw === 'chat' || raw === 'terminal';

/** The view the pane shows, as this browser chose it, else the owner's default. */
export function usePaneView(fallback: PaneView | undefined): [PaneView, (view: PaneView) => void] {
  const [stored, setStored] = useStored<PaneView | null>(
    'vitrine.sessions.pane',
    (raw) => (isView(raw) ? raw : null),
    (view) => view ?? '',
  );
  return [stored ?? fallback ?? 'chat', setStored];
}

export function PaneSwitch({ view, onView }: { view: PaneView; onView: (view: PaneView) => void }) {
  return (
    <ToggleGroup
      type="single"
      size="sm"
      variant="default"
      spacing={0.5}
      aria-label={CHAT.views}
      value={view}
      onValueChange={(value) => {
        if (isView(value)) onView(value);
      }}
      className="segmented grid shrink-0 grid-flow-col"
      data-pane-switch=""
    >
      <ToggleGroupItem
        value="chat"
        aria-keyshortcuts="t"
        title={`${CHAT.chat} (${CHAT.switchKey})`}
        className="h-7.5 gap-1.5 px-2.5 pointer-coarse:h-11 max-sm:data-[state=on]:hidden"
      >
        <MessageSquare aria-hidden="true" />
        <span className="max-lg:sr-only">{CHAT.chat}</span>
      </ToggleGroupItem>
      <ToggleGroupItem
        value="terminal"
        aria-keyshortcuts="t"
        title={`${CHAT.terminal} (${CHAT.switchKey})`}
        className="h-7.5 gap-1.5 px-2.5 pointer-coarse:h-11 max-sm:data-[state=on]:hidden"
      >
        <SquareTerminal aria-hidden="true" />
        <span className="max-lg:sr-only">{CHAT.terminal}</span>
      </ToggleGroupItem>
    </ToggleGroup>
  );
}
