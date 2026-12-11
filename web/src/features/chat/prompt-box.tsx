// The chat's prompt box (docs/chat.md): what the owner writes is typed into the session's terminal
// through the daemon, as a prompt; slash commands go as typed. Enter sends, Shift+Enter adds a
// line, the up arrow steps through earlier prompts; while Claude works a message waits its turn as
// it would typed in the terminal, and Interrupt (or Esc here) sends Esc. When the terminal's own
// input holds unsent text, the box says so: what is sent from here would be added to it.
import { ArrowUp, Square } from 'lucide-react';
import { type KeyboardEvent, type RefObject, useEffect, useId, useRef, useState } from 'react';
import { readDraft } from '@/api/chat';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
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
}: {
  state: BoxState;
  hostedId: string | null;
  /** Earlier prompts, newest first. */
  history: readonly string[];
  onSend: (text: string) => void;
  onInterrupt: () => void;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
}) {
  const [text, setText] = useState('');
  const [at, setAt] = useState<number | null>(null);
  const typed = useRef('');
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const hint = useId();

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
    typed.current = '';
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
      {(draft || blocked) && (
        <p role="status" className="px-1 text-waiting-ink text-xs leading-5">
          {blocked ? BOX.waiting : BOX.draft(draft ?? '')}
        </p>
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
