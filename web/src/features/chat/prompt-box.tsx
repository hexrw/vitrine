// The chat's prompt box (docs/chat.md): what the owner writes is typed into the session's terminal
// through the daemon, as a prompt; slash commands go as typed. Enter sends, Shift+Enter adds a
// line, the up arrow steps through earlier prompts; while Claude works a message waits its turn as
// it would typed in the terminal, and Interrupt (or Esc here) sends Esc. When the terminal's own
// input holds unsent text, the box says so: what is sent from here would be added to it, unless
// Move it here takes it into this box. A message an interrupt put back comes here (`restore`).
import { ArrowUp, Square } from 'lucide-react';
import { type KeyboardEvent, type RefObject, useEffect, useId, useRef, useState } from 'react';
import { readDraft, takeDraft } from '@/api/chat';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { toastFailure } from '@/features/errors/toast-failure';
import { type BoxState, canSend, historyStep } from '@/lib/conversation';
import { BOX } from '@/lib/glossary-chat';

const DRAFT_MS = 4000;

export function PromptBox({
  state,
  hostedId,
  history,
  onSend,
  onInterrupt,
  inputRef,
  restore = null,
}: {
  state: BoxState;
  hostedId: string | null;
  /** Earlier prompts, newest first. */
  history: readonly string[];
  onSend: (text: string) => void;
  onInterrupt: () => void;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  /** Text to put back in the box, before what is typed (a new key each time). */
  restore?: { text: string; key: number } | null;
}) {
  const [text, setText] = useState('');
  const [at, setAt] = useState<number | null>(null);
  const typed = useRef('');
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [restored, setRestored] = useState(false);
  const [moving, setMoving] = useState(false);
  const hint = useId();

  const putBack = (back: string) => {
    setText((now) => (now.trim() ? `${back}\n${now}` : back));
    setAt(null);
    inputRef?.current?.focus();
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs for each text put back
  useEffect(() => {
    if (!restore) return;
    putBack(restore.text);
    setRestored(true);
  }, [restore?.key]);

  // What the terminal's own input holds, read while the box has the focus (a running session).
  const running = state === 'ready' || state === 'busy' || state === 'waiting';
  useEffect(() => {
    if (!focused || !hostedId || !running) {
      setDraft(null);
      return;
    }
    let live = true;
    const read = () =>
      readDraft(hostedId).then(
        (r) => live && setDraft(r.draft),
        () => live && setDraft(null),
      );
    void read();
    const timer = window.setInterval(read, DRAFT_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [focused, hostedId, running]);

  if (state === 'not-hosted' || state === 'no-daemon') {
    return (
      <p role="status" className="px-1 text-muted-foreground text-xs leading-5">
        {state === 'not-hosted' ? BOX.notHosted : BOX.noDaemon}
      </p>
    );
  }

  const send = () => {
    const value = text;
    if (!value.trim() || !canSend(state)) return;
    onSend(value);
    setText('');
    setAt(null);
    setRestored(false);
    typed.current = '';
  };

  const moveHere = () => {
    if (!hostedId) return;
    setMoving(true);
    takeDraft(hostedId)
      .then((r) => {
        if (r.draft && r.cleared) putBack(r.draft);
        setDraft(r.cleared ? null : r.draft);
      })
      .catch((error: Error) => toastFailure(BOX.moveFailed, error))
      .finally(() => setMoving(false));
  };

  const step = (by: 1 | -1) => {
    const next = historyStep(at, by, history.length);
    if (at === null) typed.current = text;
    setAt(next);
    setText(next === null ? typed.current : (history[next] ?? ''));
  };

  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    const box = event.currentTarget;
    if (event.key === 'Enter' && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      send();
    } else if (
      event.key === 'ArrowUp' &&
      !event.shiftKey &&
      box.selectionStart === 0 &&
      box.selectionEnd === 0
    ) {
      if (history.length === 0) return;
      event.preventDefault();
      step(-1);
    } else if (
      event.key === 'ArrowDown' &&
      !event.shiftKey &&
      at !== null &&
      box.selectionStart === box.value.length
    ) {
      event.preventDefault();
      step(1);
    } else if (event.key === 'Escape' && state === 'busy') {
      event.preventDefault();
      onInterrupt();
    }
  };

  const placeholder =
    state === 'busy'
      ? BOX.placeholderBusy
      : state === 'asleep'
        ? BOX.placeholderAsleep
        : BOX.placeholder;
  const blocked = state === 'waiting';
  return (
    <div className="grid gap-1.5">
      {blocked ? (
        <p role="status" className="px-1 text-waiting-ink text-xs leading-5">
          {BOX.waiting}
        </p>
      ) : draft ? (
        <div
          role="status"
          className="flex items-center gap-2 px-1 text-waiting-ink text-xs leading-5"
        >
          <span className="min-w-0 flex-1">{BOX.draft(draft)}</span>
          <Button
            variant="outline"
            size="xs"
            disabled={moving}
            // Pressed from the box: the focus (and so the draft's notice) stays.
            onMouseDown={(event) => event.preventDefault()}
            onClick={moveHere}
            data-draft-move=""
          >
            {BOX.moveHere}
          </Button>
        </div>
      ) : (
        restored && (
          <p role="status" className="px-1 text-muted-foreground text-xs leading-5">
            {BOX.restored}
          </p>
        )
      )}
      <div className="flex items-end gap-2">
        <Textarea
          ref={inputRef}
          rows={1}
          value={text}
          data-chat-input=""
          aria-label={BOX.label}
          aria-describedby={hint}
          placeholder={placeholder}
          onChange={(event) => {
            setText(event.target.value);
            if (at !== null) setAt(null);
            if (!event.target.value.trim()) setRestored(false);
          }}
          onKeyDown={onKey}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          className="max-h-48 min-h-10 resize-none rounded-xl bg-card py-2.5 text-[0.9375rem] md:text-[0.9375rem]"
        />
        {state === 'busy' && (
          <Button
            variant="outline"
            className="h-10 shrink-0 gap-1.5 rounded-xl"
            title={BOX.interruptHint}
            data-chat-interrupt=""
            onClick={onInterrupt}
          >
            <Square aria-hidden="true" className="size-3 fill-current" />
            <span className="max-sm:sr-only">{BOX.interrupt}</span>
          </Button>
        )}
        <Button
          size="icon"
          className="size-10 shrink-0 rounded-xl"
          aria-label={BOX.send}
          title={BOX.send}
          disabled={!text.trim() || !canSend(state)}
          onClick={send}
        >
          <ArrowUp aria-hidden="true" />
        </Button>
      </div>
      <p id={hint} className="px-1 text-muted-foreground text-[0.6875rem] max-sm:sr-only">
        {BOX.keys}
      </p>
    </div>
  );
}
