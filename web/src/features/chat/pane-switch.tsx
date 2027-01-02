// Overview | Chat | Terminal (docs/chat.md, docs/web.md "A session's three views"): three views of
// one session in one bar. Chat and Terminal are the Sessions page's pane; switching between them
// never touches the session: the terminal keeps running under the chat with its screen and scroll.
// Overview is the session's own page (/s/<id>), offered once its Claude session is known; the bar
// there shows the same switch, and Chat or Terminal goes back to the Sessions page. The pane's
// choice is remembered in this browser; one this browser has not made follows the setting
// sessionDefaultView. On a phone only the other view's button shows, to leave the bar room (the
// chosen one, which carries the thumb, is hidden). The two segments are equal (`auto-cols-fr`).
// One form and one place in both bars: right before the bar's menu, its words shown where the
// container `pane` (the session's pane, the page's header) is wide enough for them, so switching
// the view moves nothing under the pointer.
import type { SessionDefaultView } from '@shared/types';
import { LayoutGrid, MessageSquare, SquareTerminal } from 'lucide-react';
import type { KeyboardEvent } from 'react';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useStored } from '@/hooks/use-stored';
import { CHAT } from '@/lib/glossary-chat';
import { rovingStep } from '@/lib/keys';
import { springs } from '@/lib/spring-open';
import { cn } from '@/lib/utils';

export type PaneView = SessionDefaultView;

/** Each view's sign, on the switch and in a phone's menus. */
export const VIEW_ICONS = {
  overview: LayoutGrid,
  chat: MessageSquare,
  terminal: SquareTerminal,
} as const;

const isView = (raw: string | null): raw is PaneView => raw === 'chat' || raw === 'terminal';

/**
 * The view the pane shows, as this browser chose it, else the owner's default; last, whether that
 * is known (false while neither is, before the settings are read).
 */
export function usePaneView(
  fallback: PaneView | undefined,
): [PaneView, (view: PaneView) => void, boolean] {
  const [stored, setStored] = useStored<PaneView | null>(
    'vitrine.sessions.pane',
    (raw) => (isView(raw) ? raw : null),
    (view) => view ?? '',
  );
  const view = stored ?? fallback;
  return [view ?? 'chat', setStored, view !== undefined];
}

/**
 * An arrow key moves the focus to the next view now. Radix's roving focus moves it in a timeout,
 * so a Space pressed right after acted on the view already shown, which turned nothing on.
 */
function moveFocusNow(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.nativeEvent.isComposing) return;
  const items = [
    ...(event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
      '[data-slot="toggle-group-item"]',
    ) ?? []),
  ].filter((item) => !item.disabled && item.getClientRects().length > 0);
  const next = rovingStep(event, items.indexOf(event.currentTarget), items.length);
  const target = next === null ? undefined : items[next];
  if (!target) return;
  event.preventDefault();
  target.focus();
}

/** The words give way to the icons, which keep them as their name and tooltip. */
const WORDS = '@max-6xl/pane:sr-only';

/** What the bar's switch shows: one of the pane's two views, or the session's Overview. */
export type SessionView = PaneView | 'overview';

export function PaneSwitch({
  view,
  onView,
  onOverview = null,
  keyView = null,
  terminal = true,
  inToolbar = false,
  className,
}: {
  view: SessionView;
  onView: (view: PaneView) => void;
  /** Opens the Overview; null leaves it out (a session whose Claude session is not known yet). */
  onOverview?: (() => void) | null;
  /** On the Overview: the view T opens (as this browser left it), so it names its key. */
  keyView?: PaneView | null;
  /** False: the session has no terminal (lib/session-kind.ts), so the switch offers none. */
  terminal?: boolean;
  /** In a toolbar, whose arrows walk the views with its other buttons: the group moves nothing. */
  inToolbar?: boolean;
  className?: string;
}) {
  const onKeyDown = inToolbar ? undefined : moveFocusNow;
  const keyOf = (pane: PaneView) =>
    view === 'overview' ? (keyView === pane ? 't' : undefined) : terminal ? 't' : undefined;
  // The chat alone: nothing to switch to.
  if (!terminal && !onOverview && view !== 'overview') return null;
  return (
    <ToggleGroup
      type="single"
      rovingFocus={!inToolbar}
      size="sm"
      variant="default"
      spacing={0.5}
      aria-label={
        !terminal
          ? CHAT.viewsNoTerminal
          : onOverview || view === 'overview'
            ? CHAT.allViews
            : CHAT.views
      }
      value={view}
      onValueChange={(value) => {
        if (isView(value)) onView(value);
        else if (value === 'overview' && view !== 'overview') onOverview?.();
      }}
      className={cn('segmented grid shrink-0 auto-cols-fr grid-flow-col', className)}
      data-pane-switch=""
    >
      {(onOverview || view === 'overview') && (
        <ToggleGroupItem
          value="overview"
          onKeyDown={onKeyDown}
          aria-keyshortcuts={view === 'overview' ? undefined : 'v'}
          title={view === 'overview' ? CHAT.overview : `${CHAT.overview} (${CHAT.overviewKey})`}
          className="h-7.5 gap-1.5 px-2.5 pointer-coarse:h-11 max-sm:data-[state=on]:hidden"
        >
          <VIEW_ICONS.overview aria-hidden="true" />
          <span className={WORDS}>{CHAT.overview}</span>
        </ToggleGroupItem>
      )}
      <ToggleGroupItem
        value="chat"
        {...(view === 'chat' ? {} : springs('chat'))}
        onKeyDown={onKeyDown}
        aria-keyshortcuts={keyOf('chat')}
        title={keyOf('chat') ? `${CHAT.chat} (${CHAT.switchKey})` : CHAT.chat}
        className="h-7.5 gap-1.5 px-2.5 pointer-coarse:h-11 max-sm:data-[state=on]:hidden"
      >
        <VIEW_ICONS.chat aria-hidden="true" />
        <span className={WORDS}>{CHAT.chat}</span>
      </ToggleGroupItem>
      {terminal && (
        <ToggleGroupItem
          value="terminal"
          onKeyDown={onKeyDown}
          aria-keyshortcuts={keyOf('terminal')}
          title={keyOf('terminal') ? `${CHAT.terminal} (${CHAT.switchKey})` : CHAT.terminal}
          className="h-7.5 gap-1.5 px-2.5 pointer-coarse:h-11 max-sm:data-[state=on]:hidden"
        >
          <VIEW_ICONS.terminal aria-hidden="true" />
          <span className={WORDS}>{CHAT.terminal}</span>
        </ToggleGroupItem>
      )}
    </ToggleGroup>
  );
}
