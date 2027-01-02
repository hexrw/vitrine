// Asking before a send that reads the whole conversation again (src/shared/cold-send.ts): while the
// session's prompt cache is gone and its context is larger than the owner's threshold, the chat's
// send asks first, in place: the send button becomes Send anyway, and a strip over the box's top
// edge says what it costs in plain words, with Compact first (the session's own Compact) and Back.
// Enter asks the same, and a second Enter sends; Esc goes back. Nothing in the box changes, at any
// width: the send button keeps its size and the strip floats over the conversation's end, so the
// box keeps its width and height and the text, its attachments and the answers that ride along
// with it stay until it is sent. The rule, its words and the settings are shared with the
// terminal's notice (cold-notice.tsx).
import { type ColdRule, coldSend, DEFAULT_COLD_RULE } from '@shared/cold-send';
import type { HostedSession } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { FoldVertical, X } from 'lucide-react';
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import { hostedSessionsQuery } from '@/api/hosted';
import { settingsQuery } from '@/api/queries';
import { StateShape } from '@/components/state-shape';
import { Button } from '@/components/ui/button';
import { usePageActions } from '@/features/palette/page-actions';
import { useNow } from '@/hooks/use-now';
import { coldWords } from '@/lib/context';
import { COLD } from '@/lib/glossary-context';
import { sendReadsContext } from '@/lib/sends-context';

/** The owner's settings for asking (Settings, Sessions). */
export function useColdRule(): ColdRule {
  const settings = useQuery(settingsQuery).data?.settings;
  return {
    on: settings?.coldSendWarn ?? DEFAULT_COLD_RULE.on,
    overTokens: settings?.coldSendAt ?? DEFAULT_COLD_RULE.overTokens,
  };
}

/** Whether a send to this session now should be asked first, and what it costs in words. */
export function useColdSend(session: HostedSession | null | undefined): {
  ask: boolean;
  words: string | null;
} {
  const rule = useColdRule();
  const now = useNow();
  if (!session) return { ask: false, words: null };
  const cold = coldSend(session, now, rule);
  return { ask: cold.confirm, words: cold.confirm ? coldWords(cold) : null };
}

/** The hosted session as the Sessions page's list holds it. */
export function useHosted(hostedId: string | null): HostedSession | undefined {
  const list = useQuery({ ...hostedSessionsQuery, enabled: false }).data;
  return hostedId ? list?.sessions.find((s) => s.id === hostedId) : undefined;
}

/** The open session's own Compact, as its menu and the palette offer it; null when it has none. */
export function useCompactAction(): {
  label: string;
  run: () => void;
  disabled: string | null;
} | null {
  const action = usePageActions()?.actions.find((a) => a.id === 'compact');
  return action ? { label: action.label, run: action.run, disabled: action.disabled } : null;
}

export interface ColdConfirm {
  /** Asking now. */
  armed: boolean;
  /**
   * Called first by a send with its text: true stops it and asks; asked already, or a text that
   * has Claude read nothing (a command Claude Code runs itself), false (it sends).
   */
  stop: (text: string) => boolean;
  /** For the send button, which is Send anyway while asking: the focus goes to it when lost. */
  sendRef: RefObject<HTMLButtonElement | null>;
  /** The send button's name and title while asking; null otherwise. */
  send: { label: string; title: string } | null;
  /** While asking, over the box's top edge: what it costs, Compact first and Back; else null. */
  strip: ReactNode;
}

export function useColdConfirm(
  hostedId: string | null,
  box: RefObject<HTMLTextAreaElement | null>,
  /** The box refuses to send now: nothing asks, and the box's own Esc and words apply. */
  refused = false,
): ColdConfirm {
  const { ask, words } = useColdSend(useHosted(hostedId));
  const compact = useCompactAction();
  const [asking, setAsking] = useState(false);
  // Refused meanwhile (a screen of Claude Code's own opened): the question goes, and does not come
  // back by itself when the box can send again.
  if (asking && refused) setAsking(false);
  const armed = asking && ask && !refused;
  const sendRef = useRef<HTMLButtonElement | null>(null);

  // Esc goes back, before the box's own Esc (which interrupts a busy session).
  useEffect(() => {
    const el = box.current;
    if (!el || !armed) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      setAsking(false);
    };
    el.addEventListener('keydown', onKey);
    return () => el.removeEventListener('keydown', onKey);
  }, [box, armed]);

  // Asked with nothing focused: the focus goes to Send anyway. Asked from the send button, the
  // focus is already there (the same button), and from the box it stays in the box.
  useEffect(() => {
    if (!armed) return;
    const active = document.activeElement;
    if (!active || active === document.body) sendRef.current?.focus();
  }, [armed]);

  const back = () => {
    setAsking(false);
    box.current?.focus();
  };

  return {
    armed,
    stop: (text) => {
      // Sent: asked already, or nothing to ask about (the question, if any, goes with it).
      if (asking || !ask || refused || !sendReadsContext(text)) {
        if (asking) setAsking(false);
        return false;
      }
      setAsking(true);
      return true;
    },
    sendRef,
    send: armed
      ? { label: COLD.sendAnyway, title: `${COLD.sendAnyway} (${COLD.enterAgain})` }
      : null,
    strip: armed ? (
      <fieldset
        aria-label={COLD.confirmName}
        data-cold-confirm=""
        className="absolute inset-x-0 bottom-full z-10 mb-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-input bg-popover py-1.5 pr-3 text-sm shadow-(--lift-shadow)"
      >
        <span className="grid w-(--chat-gutter) shrink-0 place-items-center">
          <StateShape shape="waiting" />
        </span>
        <p role="alert" title={COLD.why} className="-ml-2 min-w-0 flex-[1_1_12rem]">
          {words} {COLD.enterAgain}.
        </p>
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          {compact && (
            <Button
              variant="outline"
              size="xs"
              className="pointer-coarse:h-11"
              disabled={compact.disabled !== null}
              title={compact.disabled ?? COLD.compactFirst}
              onClick={() => {
                setAsking(false);
                compact.run();
              }}
            >
              <FoldVertical aria-hidden="true" />
              {COLD.compactFirst}
            </Button>
          )}
          <Button
            variant="ghost"
            size="xs"
            className="pointer-coarse:h-11"
            title={`${COLD.back} (Esc)`}
            onClick={back}
          >
            <X aria-hidden="true" />
            {COLD.back}
          </Button>
        </span>
      </fieldset>
    ) : null,
  };
}
