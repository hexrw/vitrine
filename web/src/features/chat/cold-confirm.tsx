// Asking before a send that reads the whole conversation again (src/shared/cold-send.ts): while the
// session's prompt cache is gone and its context is larger than the owner's threshold, the chat's
// send turns, in place, into a confirm: what it costs in plain words on the line under the box,
// and Send anyway, Compact first (the session's own Compact) and Back where the send button was.
// Enter asks the same, and a second Enter sends; Esc goes back. Nothing in the box changes: the
// text, its attachments and the answers that ride along with it stay until it is sent. The rule,
// its words and the settings are shared with the terminal's notice (cold-notice.tsx).
import { type ColdRule, coldSend, DEFAULT_COLD_RULE } from '@shared/cold-send';
import type { HostedSession } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { ArrowUp, FoldVertical, X } from 'lucide-react';
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import { hostedSessionsQuery } from '@/api/hosted';
import { settingsQuery } from '@/api/queries';
import { Button } from '@/components/ui/button';
import { usePageActions } from '@/features/palette/page-actions';
import { useNow } from '@/hooks/use-now';
import { coldWords } from '@/lib/context';
import { COLD } from '@/lib/glossary-context';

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
  /** The confirm shows in place of the send button. */
  armed: boolean;
  /** Called first by a send: true stops it and asks; asked already, false (it sends). */
  stop: () => boolean;
  /** Where the send button was, while asking. */
  control: (send: () => void) => ReactNode;
  /** The line under the box while asking; null otherwise. */
  line: ReactNode;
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
  const armed = asking && ask && !refused;
  const first = useRef<HTMLButtonElement | null>(null);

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

  // Asked from the send button, which the confirm takes the place of: the focus goes to Send anyway.
  useEffect(() => {
    if (!armed) return;
    const active = document.activeElement;
    if (active === box.current) return;
    if (!active || active === document.body) first.current?.focus();
  }, [armed, box]);

  const back = () => {
    setAsking(false);
    box.current?.focus();
  };

  return {
    armed,
    stop: () => {
      if (!ask || refused) return false;
      if (asking) {
        setAsking(false);
        return false;
      }
      setAsking(true);
      return true;
    },
    control: (send) => (
      <fieldset
        aria-label={COLD.confirmName}
        data-cold-confirm=""
        className="flex h-10 shrink-0 items-center gap-1.5"
      >
        <Button
          ref={first}
          className="h-10 shrink-0 gap-1.5 rounded-xl"
          title={`${COLD.sendAnyway} (${COLD.enterAgain})`}
          onClick={send}
        >
          <ArrowUp aria-hidden="true" />
          <span className="max-sm:sr-only">{COLD.sendAnyway}</span>
        </Button>
        {compact && (
          <Button
            variant="outline"
            className="h-10 shrink-0 gap-1.5 rounded-xl"
            disabled={compact.disabled !== null}
            title={compact.disabled ?? COLD.compactFirst}
            onClick={() => {
              setAsking(false);
              compact.run();
            }}
          >
            <FoldVertical aria-hidden="true" />
            <span className="max-sm:sr-only">{COLD.compactFirst}</span>
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon"
          className="size-10 shrink-0 rounded-xl"
          aria-label={COLD.back}
          title={`${COLD.back} (Esc)`}
          onClick={back}
        >
          <X aria-hidden="true" />
        </Button>
      </fieldset>
    ),
    line: armed ? (
      <span role="alert" title={COLD.why} className="font-medium text-waiting-ink">
        {words} {COLD.enterAgain}.
      </span>
    ) : null,
  };
}
