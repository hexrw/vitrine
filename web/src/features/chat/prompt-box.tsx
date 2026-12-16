// The chat's prompt box (docs/chat.md): what the owner writes is typed into the session's terminal
// through the daemon, as a prompt; slash commands go as typed. Enter sends, Shift+Enter adds a
// line, the up arrow steps through earlier prompts; while Claude works a message waits its turn as
// it would typed in the terminal, and Interrupt (or Esc here) sends Esc. When the terminal's own
// input holds unsent text, the box says so: what is sent from here would be added to it, unless
// Move it here takes it into this box. A message an interrupt put back comes here (`restore`).
// A file after @ and a command or skill after a / at the start are offered as typed (a menu
// above the box, composer-menu.tsx), by keys and by mouse. A file picked, pasted or dropped is
// kept by the server and shown above the box until sent, as `@path` after what is written.
// What is written, the caret and the files kept stay this session's draft in this browser until
// sent or cleared (lib/chat-draft.ts): back from the terminal, another session or a reload.
// While the terminal shows a screen of Claude Code's own (`held`, said above the box by the
// chat), nothing is sent: what is written stays here, and Enter says so.
import { ArrowDown, ArrowUp, FileText, Paperclip, Square, X } from 'lucide-react';
import {
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { attachFile, attachmentUrl, dropAttachment, readDraft, takeDraft } from '@/api/chat';
import { SkipToBox } from '@/components/skip-links';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { toastFailure } from '@/features/errors/toast-failure';
import { readStored, writeStored } from '@/hooks/use-stored';
import { closesMenu, isImageName, sizeWords, tooBig, withAttachments } from '@/lib/attachments';
import { type ChatDraft, DRAFTS_KEY, keepDraft, parseDrafts } from '@/lib/chat-draft';
import { defaultActive, insertToken, menuFor, menuPick, tokenAt } from '@/lib/composer';
import { type BoxState, canSend, historyStep } from '@/lib/conversation';
import { BOX, CHAT } from '@/lib/glossary-chat';
import { cn } from '@/lib/utils';
import { useColdConfirm } from './cold-confirm';
import { ComposerMenu, type MenuChoice, useMenuChoices } from './composer-menu';

const DRAFT_MS = 4000;
const A = BOX.attach;

interface Attached {
  key: number;
  original: string;
  bytes: number;
  /** A picture of an image, while it waits to be sent. */
  preview: string | null;
  state: 'adding' | 'ready' | 'failed';
  error?: string;
  /** Where the server keeps it, once it has. */
  path?: string;
  name?: string;
}
let attachCounter = 0;

const loadDraft = (hostedId: string): ChatDraft | null =>
  parseDrafts(readStored(DRAFTS_KEY), Date.now())[hostedId] ?? null;

function saveDraft(hostedId: string, text: string, caret: number, files: readonly Attached[]) {
  const kept = files.flatMap((f) =>
    f.state === 'ready' && f.path && f.name
      ? [{ path: f.path, name: f.name, original: f.original, bytes: f.bytes }]
      : [],
  );
  const all = parseDrafts(readStored(DRAFTS_KEY), Date.now());
  const was = all[hostedId];
  if (!was && text === '' && kept.length === 0) return;
  writeStored(
    DRAFTS_KEY,
    JSON.stringify(keepDraft(all, hostedId, { text, caret, files: kept }, Date.now())),
  );
}

/** The files of a draft read back: kept by the server, an image's picture asked of it. */
const draftFiles = (hostedId: string, draft: ChatDraft | null): Attached[] =>
  (draft?.files ?? []).map((f) => ({
    key: ++attachCounter,
    original: f.original,
    bytes: f.bytes,
    preview: isImageName(f.name) ? attachmentUrl(hostedId, f.name) : null,
    state: 'ready',
    path: f.path,
    name: f.name,
  }));

const revoke = (preview: string | null) => {
  if (preview?.startsWith('blob:')) URL.revokeObjectURL(preview);
};

/** A file above the box: its picture or mark, its name and size, Remove. */
function AttachedChip({ file, onRemove }: { file: Attached; onRemove: () => void }) {
  const failed = file.state === 'failed';
  return (
    <li
      data-attached={file.state}
      className={cn(
        'flex min-w-0 max-w-full items-center gap-2 rounded-lg border bg-card py-1 pr-1 pl-1.5 text-xs',
        failed && 'border-destructive/40',
      )}
    >
      {file.preview ? (
        <img src={file.preview} alt="" className="size-7 shrink-0 rounded object-cover" />
      ) : (
        <FileText aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      )}
      <span className="grid min-w-0 leading-tight">
        <span className="truncate font-medium">{file.original}</span>
        <span className={cn('truncate', failed ? 'text-destructive' : 'text-muted-foreground')}>
          {failed ? `${A.failed}: ${file.error ?? ''}` : sizeWords(file.bytes)}
        </span>
      </span>
      {file.state === 'adding' && <Spinner className="size-3 shrink-0" aria-label={A.adding} />}
      <Button
        variant="ghost"
        size="icon-xs"
        className="shrink-0"
        aria-label={A.remove(file.original)}
        title={A.remove(file.original)}
        onClick={onRemove}
      >
        <X aria-hidden="true" />
      </Button>
    </li>
  );
}

export function PromptBox({
  state,
  hostedId,
  history,
  onSend,
  onInterrupt,
  inputRef,
  restore = null,
  jump = null,
  cwd = null,
  held = false,
  onCloseScreen = null,
}: {
  state: BoxState;
  /** A screen of Claude Code's own shows in the terminal (the chat says so above): nothing is sent. */
  held?: boolean;
  /** While held, Esc in the box closes that screen (only where Esc leaves it choosing nothing). */
  onCloseScreen?: (() => void) | null;
  hostedId: string | null;
  /** The session's folder: files after @ are listed from it. */
  cwd?: string | null;
  /** Earlier prompts, newest first. */
  history: readonly string[];
  onSend: (text: string) => void;
  onInterrupt: () => void;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  /** Text to put back in the box, before what is typed (a new key each time). */
  restore?: { text: string; key: number } | null;
  /** The conversation is scrolled up: on a phone, the way back to its end sits beside the box. */
  jump?: (() => void) | null;
}) {
  // This session's draft, as it was left.
  const [initial] = useState(() => (hostedId ? loadDraft(hostedId) : null));
  const [text, setText] = useState(initial?.text ?? '');
  const [at, setAt] = useState<number | null>(null);
  const typed = useRef('');
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [restored, setRestored] = useState(false);
  const [moving, setMoving] = useState(false);
  /** Enter was pressed while held: say that the text stays. */
  const [heldBack, setHeldBack] = useState(false);
  if (heldBack && !held) setHeldBack(false);
  const hint = useId();

  // Files attached, kept by the server as they are added; sent as @path with the message.
  const [files, setFiles] = useState<Attached[]>(() =>
    hostedId ? draftFiles(hostedId, initial) : [],
  );
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const attach = (list: readonly File[]) => {
    if (!hostedId) return;
    for (const file of list) {
      const key = ++attachCounter;
      const preview = file.type.startsWith('image/') ? URL.createObjectURL(file) : null;
      const entry: Attached = {
        key,
        original: file.name || 'pasted',
        bytes: file.size,
        preview,
        state: 'adding',
      };
      if (tooBig(file.size)) {
        setFiles((now) => [...now, { ...entry, state: 'failed', error: A.tooBig }]);
        continue;
      }
      setFiles((now) => [...now, entry]);
      attachFile(hostedId, file).then(
        (kept) =>
          setFiles((now) =>
            now.map((f) =>
              f.key === key ? { ...f, state: 'ready', path: kept.path, name: kept.name } : f,
            ),
          ),
        (error: Error) =>
          setFiles((now) =>
            now.map((f) => (f.key === key ? { ...f, state: 'failed', error: error.message } : f)),
          ),
      );
    }
  };
  const removeFile = (file: Attached) => {
    revoke(file.preview);
    setFiles((now) => now.filter((f) => f.key !== file.key));
    if (hostedId && file.name) void dropAttachment(hostedId, file.name).catch(() => {});
    own.current?.focus();
  };
  const ready = files.filter((f) => f.state === 'ready');
  const adding = files.some((f) => f.state === 'adding');

  // The menu for the word at the caret: a file after @, a command after a / at the start.
  const own = useRef<HTMLTextAreaElement | null>(null);
  // A cache gone and a large context: the send asks first, in place (cold-confirm.tsx); never
  // while the box refuses to send (a screen of Claude Code's own is open, or it cannot send now).
  const cold = useColdConfirm(hostedId, own, held || !canSend(state));
  const [caret, setCaret] = useState(initial?.caret ?? 0);
  const [closed, setClosed] = useState<string | null>(null);
  // The entry the arrows moved to, for the word it was moved for: a key typed after puts the
  // highlight back on its start (the entry named as typed, else the first).
  const [picked, setPicked] = useState<{ for: string; key: string } | null>(null);
  const placeCaret = useRef<number | null>(initial ? initial.caret : null);
  const menuId = useId();
  const token = focused ? tokenAt(text, caret) : null;
  // Closed with Esc: until another word is typed.
  const tokenKey = token ? `${token.kind}:${token.start}:${text.slice(0, token.start)}` : null;
  const menuToken = token && tokenKey !== closed ? token : null;
  // Worked out for the text as it is: Enter, Tab and a click never take an entry worked out for
  // older text (lib/composer.ts, menuPick; docs/chat.md, "Writing").
  const menu = useMenuChoices(menuToken, cwd);
  const now = menuToken ? menuFor(menuToken) : '';
  const choices = menu.for === now ? menu.choices : null;
  const offered = menuToken && choices && choices.length > 0 ? choices : null;
  // What is typed to name an entry: the command, or a file's name after the path's last /.
  const typedName = menuToken
    ? menuToken.query.slice(menuToken.kind === 'file' ? menuToken.query.lastIndexOf('/') + 1 : 0)
    : null;
  const pickedAt =
    picked?.for === now ? (offered?.findIndex((c) => c.key === picked.key) ?? -1) : -1;
  const active =
    pickedAt >= 0 ? pickedAt : defaultActive(offered?.map((c) => c.name) ?? [], typedName);
  const pick = (key: 'Enter' | 'Tab') =>
    menuPick({
      key,
      now,
      menu: { for: menu.for, names: menu.choices?.map((c) => c.name) ?? null },
      active,
      typed: typedName,
      // Moved by hand since the last key typed (a key typed clears it).
      moved: pickedAt >= 0,
    });
  // Enter or Tab pressed while the menu for the word as it is was still being read acts once that
  // menu is in, as it would have then; a key typed meanwhile drops it.
  const [pending, setPending] = useState<{ key: 'Enter' | 'Tab'; for: string } | null>(null);
  const actPending = useRef(() => {});
  useEffect(() => actPending.current());
  useLayoutEffect(() => {
    const at = placeCaret.current;
    if (at === null || !own.current) return;
    placeCaret.current = null;
    own.current.setSelectionRange(at, at);
    setCaret(at);
  });
  const choose = (choice: MenuChoice) => {
    if (!menuToken) return;
    const next = insertToken(text, menuToken, choice.insert);
    setText(next.text);
    setAt(null);
    placeCaret.current = next.caret;
  };

  // Kept as it changes (the caret too), so it is there when the box is drawn again.
  useEffect(() => {
    if (hostedId) saveDraft(hostedId, text, caret, files);
  }, [hostedId, text, caret, files]);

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

  const sendable = canSend(state) && !held;
  const send = () => {
    if (held && (text.trim() || ready.length > 0)) setHeldBack(true);
    // The cold confirm arms last: only a send the box would make asks first.
    if ((!text.trim() && ready.length === 0) || adding || !sendable || cold.stop()) return;
    const value = closesMenu(
      withAttachments(
        text,
        ready.map((f) => f.path ?? ''),
      ),
    );
    onSend(value);
    for (const f of files) revoke(f.preview);
    setFiles([]);
    setText('');
    setAt(null);
    setRestored(false);
    typed.current = '';
  };

  actPending.current = () => {
    if (!pending) return;
    if (pending.for !== now) return setPending(null);
    const take = pick(pending.key);
    if (take === 'wait') return;
    setPending(null);
    const choice = take ? offered?.[take.take] : undefined;
    if (choice) choose(choice);
    else if (pending.key === 'Enter') send();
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
    // The menu first: Esc closes it (no interrupt), the arrows choose, Enter or Tab puts it in.
    if (menuToken && event.key === 'Escape') {
      event.preventDefault();
      setClosed(tokenKey);
      return;
    }
    const plain = !event.altKey && !event.metaKey && !event.ctrlKey;
    if (offered && plain && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      const by = event.key === 'ArrowDown' ? 1 : -1;
      const next = offered[(active + by + offered.length) % offered.length];
      if (next) setPicked({ for: now, key: next.key });
      return;
    }
    if (menuToken && plain && !event.shiftKey && (event.key === 'Enter' || event.key === 'Tab')) {
      const key = event.key === 'Tab' ? 'Tab' : 'Enter';
      const take = pick(key);
      if (take === 'wait') {
        event.preventDefault();
        setPending({ key, for: now });
        return;
      }
      const choice = take ? offered?.[take.take] : undefined;
      if (choice) {
        event.preventDefault();
        choose(choice);
        return;
      }
      // Nothing offered: Enter sends what is typed, Tab moves on.
    }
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
    } else if (event.key === 'Escape' && held && onCloseScreen) {
      event.preventDefault();
      onCloseScreen();
    } else if (event.key === 'Escape' && state === 'busy') {
      event.preventDefault();
      onInterrupt();
    }
  };

  const placeholder = held
    ? BOX.placeholderHeld
    : state === 'busy'
      ? BOX.placeholderBusy
      : state === 'asleep'
        ? BOX.placeholderAsleep
        : BOX.placeholder;
  // Waiting on a dialog: said here, unless the chat says what the terminal shows above the box.
  const blocked = state === 'waiting' && !held;
  const hasFiles = (types: readonly string[]) => types.includes('Files');
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: files dropped on the box are attached (Attach a file does it by keys)
    <div
      className={cn(
        'relative grid gap-1.5 rounded-xl',
        dragging && 'ring-2 ring-ring/50 ring-offset-4 ring-offset-card',
      )}
      data-dropping={dragging ? '' : undefined}
      onDragOver={(event) => {
        if (!hostedId || !hasFiles([...event.dataTransfer.types])) return;
        event.preventDefault();
        if (!dragging) setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(event) => {
        if (!hasFiles([...event.dataTransfer.types])) return;
        event.preventDefault();
        setDragging(false);
        attach([...event.dataTransfer.files]);
      }}
    >
      <SkipToBox />
      {menuToken && (
        <ComposerMenu
          id={menuId}
          token={menuToken}
          choices={choices}
          active={active}
          onChoose={choose}
        />
      )}
      {heldBack ? (
        <p role="status" data-chat-held="" className="px-1 text-waiting-ink text-xs leading-5">
          {BOX.notSent}
        </p>
      ) : blocked ? (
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
      {files.length > 0 && (
        <ul aria-label={A.list} className="flex flex-wrap gap-1.5">
          {files.map((file) => (
            <AttachedChip key={file.key} file={file} onRemove={() => removeFile(file)} />
          ))}
        </ul>
      )}
      <div className="flex items-end gap-2">
        {jump && (
          <Button
            variant="secondary"
            size="icon"
            className="size-10 shrink-0 rounded-xl sm:hidden"
            aria-label={CHAT.jumpToEnd}
            title={CHAT.jumpToEnd}
            onClick={jump}
          >
            <ArrowDown aria-hidden="true" />
          </Button>
        )}
        <Textarea
          ref={(el) => {
            own.current = el;
            if (inputRef) inputRef.current = el;
          }}
          rows={1}
          value={text}
          data-chat-input=""
          aria-label={BOX.label}
          aria-describedby={hint}
          // A text box still (its role and name are what people and specs find it by), with the
          // menu's list named and its option followed as the arrows choose.
          aria-autocomplete="list"
          aria-controls={offered ? menuId : undefined}
          aria-activedescendant={offered ? `${menuId}-${active}` : undefined}
          placeholder={placeholder}
          onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
          // A pasted image or file is attached; pasted text goes in as text.
          onPaste={(event) => {
            const pasted = [...event.clipboardData.files];
            if (pasted.length === 0 || !hostedId) return;
            event.preventDefault();
            attach(pasted);
          }}
          onChange={(event) => {
            setCaret(event.target.selectionStart);
            setText(event.target.value);
            setPicked(null);
            if (at !== null) setAt(null);
            if (!event.target.value.trim()) setRestored(false);
          }}
          onKeyDown={onKey}
          onFocus={() => setFocused(true)}
          onBlur={(event) => {
            setFocused(false);
            // Where the caret was left, kept with the draft (a caret moved without keys or a
            // click raises no select event).
            setCaret(event.currentTarget.selectionStart);
          }}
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
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          tabIndex={-1}
          aria-hidden="true"
          onChange={(event) => {
            attach([...(event.target.files ?? [])]);
            event.target.value = '';
          }}
        />
        <Button
          variant="ghost"
          size="icon"
          className="size-10 shrink-0 rounded-xl text-muted-foreground"
          aria-label={A.action}
          title={`${A.action}: ${A.hint}`}
          data-attach=""
          onClick={() => picker.current?.click()}
        >
          <Paperclip aria-hidden="true" />
        </Button>
        {cold.armed ? (
          cold.control(send)
        ) : (
          <Button
            size="icon"
            className="size-10 shrink-0 rounded-xl"
            aria-label={BOX.send}
            title={BOX.send}
            disabled={(!text.trim() && ready.length === 0) || adding || !sendable}
            onClick={send}
          >
            <ArrowUp aria-hidden="true" />
          </Button>
        )}
      </div>
      <p
        id={hint}
        className={cn(
          'px-1 text-muted-foreground text-[0.6875rem]',
          cold.armed
            ? 'truncate max-sm:absolute max-sm:inset-x-0 max-sm:bottom-full max-sm:mb-1 max-sm:rounded-md max-sm:bg-card max-sm:py-1'
            : 'max-sm:sr-only',
        )}
      >
        {cold.line ?? BOX.keys}
      </p>
    </div>
  );
}
