// A session's message box on the map: on its card (map-front.tsx), and in a phone's sheet
// (map-sheet.tsx). The chat's own box and its own ways of sending; what did not arrive, or came back
// by an interrupt, is put into the box again, or into the session's draft where the box is gone.
import type { HostedSession } from '@shared/types';
import { type ReactNode, type RefObject, useEffect, useState, useSyncExternalStore } from 'react';
import { interruptSession, readDraft, sendPrompt, takeDraft } from '@/api/chat';
import { sendWithImages } from '@/api/sdk';
import { putTextBack } from '@/features/conversation/change-draft';
import { PromptBox, putInDraft } from '@/features/conversation/prompt-box';
import { toastFailure } from '@/features/errors/toast-failure';
import { withImages } from '@/lib/attachments';
import { boxState, restoredPrompts } from '@/lib/conversation';
import { BOX } from '@/lib/glossary-chat';
import { MAP } from '@/lib/glossary-map';
import { CardSends } from '@/lib/map/sends';
import { sessionBox } from '@/lib/prompt-box';
import { kindOffer } from '@/lib/session-kind';

/** What is on its way to a session: the box it was typed in may be gone before it arrives. */
const sends = new CardSends();
/** The boxes drawn now, for a text that comes back. */
const drawn = new Map<string, (text: string, note: string) => void>();
/** After an interrupt, how long Claude Code takes to put the prompt back in its input, about. */
const RESTORE_MS = 700;
/** So long a message may be on its way before the card says so: most arrive before. */
const SLOW_MS = 400;

/** A text that did not arrive, or was taken back: into its box, else into the session's draft. */
async function bringBack(id: string, text: string, note: string): Promise<void> {
  const box = drawn.get(id);
  if (box) box(text, note);
  else if (!(await putTextBack(id, text))) putInDraft(id, text);
}

/**
 * Interrupted before it answered, Claude Code puts the prompt back in its own input, where the next
 * message would be added to it: what went from here comes back from there, as in the chat.
 */
async function takeBack(id: string): Promise<void> {
  const { draft } = await readDraft(id);
  const back = draft ? restoredPrompts(draft, sends.lately(id)) : [];
  if (back.length === 0) return;
  const taken = await takeDraft(id);
  if (!taken.draft || !taken.cleared) return;
  sends.cameBack(id, back);
  await bringBack(id, taken.draft, BOX.restored);
}

export function MessageBox({
  session,
  daemon,
  inputRef,
  onLeave,
}: {
  session: HostedSession;
  daemon: boolean;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  /** Escape in the box; absent: it is the sheet's round it. */
  onLeave?: () => void;
}): ReactNode {
  const kind = kindOffer(session);
  const { id } = session;
  const [restore, setRestore] = useState<{ text: string; key: number; note: string } | null>(null);
  useEffect(() => {
    const take = (text: string, note: string) => setRestore({ text, key: Date.now(), note });
    drawn.set(id, take);
    return () => {
      if (drawn.get(id) === take) drawn.delete(id);
    };
  }, [id]);
  const going = useSyncExternalStore(sends.follow, () => sends.going(id));
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!going) return;
    const timer = window.setTimeout(() => setSlow(true), SLOW_MS);
    return () => window.clearTimeout(timer);
  }, [going]);

  const go = (text: string, now = false): Promise<Error | null> => {
    const said = kind.images ? withImages(text, id) : { text, images: [] };
    return sends.send(id, text, (sendId) =>
      said.images.length > 0
        ? sendWithImages(id, said.text, said.images, sendId, now)
        : sendPrompt(id, text, sendId, now),
    );
  };
  // The box is empty at the press, as the chat's: one that sleeps answers only once it woke, and
  // this box may be gone by then. What did not arrive comes back.
  const send = (text: string, now = false): void => {
    void go(text, now).then((error) => {
      if (!error) return;
      toastFailure(MAP.notSent, error);
      void bringBack(id, text, MAP.notSent);
    });
  };
  const sendPrepared = async (text: string): Promise<boolean> => {
    const error = await go(text);
    if (!error) return true;
    toastFailure(MAP.notSent, error);
    if (drawn.has(id)) return false;
    // Its list is gone with the box: the words are kept as the session's draft.
    void bringBack(id, text, MAP.notSent);
    return true;
  };
  const interrupt = () => {
    interruptSession(id).then(
      () => {
        if (kind.screen) window.setTimeout(() => void takeBack(id).catch(() => {}), RESTORE_MS);
      },
      (error: Error) => toastFailure(BOX.interruptFailed, error),
    );
  };
  return (
    <>
      {slow && (
        <p role="status" className="bg-card px-2 pb-1 text-muted-foreground text-xs leading-4">
          {BOX.sending}
        </p>
      )}
      <PromptBox
        box={sessionBox(session.id, kind)}
        state={boxState(session, daemon)}
        hostedId={session.id}
        cwd={session.cwd}
        project={session.project ?? null}
        onSend={send}
        onSendNow={kind.sendNow ? (text) => send(text, true) : null}
        onSendPrepared={sendPrepared}
        restore={restore}
        onInterrupt={interrupt}
        inputRef={inputRef}
        onLeave={onLeave}
      />
    </>
  );
}
