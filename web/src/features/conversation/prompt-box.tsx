// The prompt box of a conversation: a session's chat and the Master page draw this one box, with
// what differs set by `box` (lib/prompt-box.ts) and the page's own words and actions as props.
//
// In a session's chat (docs/chat.md) what the owner writes is typed into the session's terminal
// through the daemon, as a prompt; slash commands go as typed. Enter sends, Shift+Enter adds a
// line, the up arrow steps through earlier prompts; while Claude works a message waits its turn as
// it would typed in the terminal, and Interrupt (or Esc here) sends Esc. When the terminal's own
// input holds unsent text, the box says so: what is sent from here is added to it and both are
// sent together. A message an interrupt put back comes here (`restore`).
// A file after @ and a command or skill after a / at the start are offered as typed (a menu
// above the box, composer-menu.tsx), by keys and by mouse. A file picked, pasted or dropped is
// kept by the server and shown above the box until sent, as `@path` after what is written.
// What is written, the caret and the files kept stay this session's draft in this browser until
// sent or cleared (lib/chat-draft.ts): back from the terminal, another session or a reload.
// While the terminal shows a screen of Claude Code's own (`held`, said above the box by the
// chat), nothing is sent: what is written stays here, and Enter says so.
//
// Prepared prompts (docs/chat.md, "Prepared and saved prompts"): Set aside (⌘⇧Enter) moves what is
// written, with its files, into this session's prepared prompts, kept with the draft; each is sent
// only when asked (Send now, through the send below), put back with Edit, moved or deleted (Undo).
// Saved prompts: the picker (⌘⇧S) puts one's text in at the caret; Save keeps one on the server.
// The picker and the save dialog load on demand (saved-prompts.tsx).
//
// On the Master page (docs/master.md) @ picks a session as a chip (session-picker.tsx), nothing is
// attached, the draft keeps the chips, and ⌥Enter runs the page's extra action (Send as mine),
// which the costly-send confirm guards there instead of the send.
import type { ProjectRef } from '@shared/types';
import { ArrowUp, Bookmark, FileText, ListPlus, Paperclip, Square, X } from 'lucide-react';
import {
  type KeyboardEvent,
  lazy,
  type RefObject,
  Suspense,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { toast } from 'sonner';
import { attachFile, attachmentUrl, dropAttachment, readDraft } from '@/api/chat';
import { SkipToBox } from '@/components/skip-links';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { useColdConfirm } from '@/features/chat/cold-confirm';
import { ComposerMenu, type MenuChoice, useMenuChoices } from '@/features/chat/composer-menu';
import { readStored, writeStored } from '@/hooks/use-stored';
import { loadSavedPrompts } from '@/lazy';
import { closesMenu, isImageName, sizeWords, tooBig, withAttachments } from '@/lib/attachments';
import {
  type ChatDraft,
  DRAFTS_KEY,
  type DraftFile,
  keepDraft,
  type PreparedPrompt,
  parseDrafts,
} from '@/lib/chat-draft';
import { defaultActive, insertToken, menuFor, menuPick, tokenAt } from '@/lib/composer';
import { type BoxState, canSend, historyStep } from '@/lib/conversation';
import { BOX, PREPARED, SAVED } from '@/lib/glossary-chat';
import {
  type BoxContent,
  firstLine,
  move,
  type PreparedAction,
  putBack as putBackPrepared,
  remove,
  setAside,
  swapIntoBox,
  takeOut,
} from '@/lib/prepared-prompts';
import { type BoxConfig, mentionAt, pickMatches, withoutMention } from '@/lib/prompt-box';
import { keyHint } from '@/lib/row-menu';
import { insertAtCaret } from '@/lib/saved-prompts';
import { cn } from '@/lib/utils';
import { useOfferBoxActions } from './box-actions';
import { JumpToEnd } from './follow-end';
import { PreparedList } from './prepared-list';
import { PickButton, PickedChips, SessionMenu, type SessionPick } from './session-picker';

// The saved prompts' picker and save dialog: their own chunk, loaded when first opened.
const SavedPicker = lazy(() => loadSavedPrompts().then((m) => ({ default: m.SavedPicker })));
const SaveDialog = lazy(() => loadSavedPrompts().then((m) => ({ default: m.SaveDialog })));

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
let preparedCounter = 0;
/** A prepared prompt's id: unique in this browser (no secure context needed, as randomUUID is). */
const newPreparedId = () => `p${Date.now().toString(36)}${(++preparedCounter).toString(36)}`;

/** What a send returns: nothing empties the box at once; a promise empties it once it says true. */
// biome-ignore lint/suspicious/noConfusingVoidType: a page's send that returns nothing is a send done
export type Sent = void | Promise<boolean>;

const NONE: readonly string[] = [];
const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent);

/** A conversation's draft as it was left (the Master page reads its chips from it too). */
export const loadDraft = (key: string): ChatDraft | null =>
  parseDrafts(readStored(DRAFTS_KEY), Date.now())[key] ?? null;

/**
 * Writes a conversation's draft; says whether this browser kept it, and the prepared prompts as
 * written (with `known`, those another tab set aside on the same session added: keepDraft).
 */
function saveDraft(
  key: string,
  text: string,
  caret: number,
  files: readonly Attached[],
  picks: readonly string[],
  prepared: readonly PreparedPrompt[],
  known?: ReadonlySet<string>,
): { kept: boolean; prepared: PreparedPrompt[] } {
  const kept = keptFiles(files);
  const all = parseDrafts(readStored(DRAFTS_KEY), Date.now());
  const was = all[key];
  if (!was && text === '' && kept.length === 0 && picks.length === 0 && prepared.length === 0)
    return { kept: true, prepared: [...prepared] };
  const next = keepDraft(
    all,
    key,
    { text, caret, files: kept, picks, prepared, known },
    Date.now(),
  );
  return {
    kept: writeStored(DRAFTS_KEY, JSON.stringify(next)),
    prepared: next[key]?.prepared ?? [],
  };
}

/** The files the server keeps, as a draft holds them. */
const keptFiles = (files: readonly Attached[]): DraftFile[] =>
  files.flatMap((f) =>
    f.state === 'ready' && f.path && f.name
      ? [{ path: f.path, name: f.name, original: f.original, bytes: f.bytes }]
      : [],
  );

/** The files of a draft read back: kept by the server, an image's picture asked of it. */
const draftFiles = (hostedId: string, files: readonly DraftFile[]): Attached[] =>
  files.map((f) => ({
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

/** The page's own words where they are not a session chat's. */
export interface BoxWords {
  label: string;
  placeholder: string;
  keys: string;
  stop: string;
  stopHint: string;
}

/** An action beside Send (Send as mine): a button under the box, and ⌥Enter. */
export interface BoxExtra {
  label: string;
  hint: string;
  disabled?: boolean;
  /** Like `onSend`: the box empties once it is sent (a promise: once it says true). */
  onSend: (text: string) => Sent;
}

export function PromptBox({
  box,
  state,
  hostedId,
  history = NONE,
  onSend,
  onSendPrepared,
  onInterrupt,
  inputRef,
  restore = null,
  jump = null,
  cwd = null,
  held = false,
  onCloseScreen = null,
  words,
  sessions,
  extra = null,
  coldFor = null,
  refuse,
  onText,
  fill = null,
  project = null,
}: {
  /** What this page's box offers (lib/prompt-box.ts). */
  box: BoxConfig;
  state: BoxState;
  /** A screen of Claude Code's own shows in the terminal (the chat says so above): nothing is sent. */
  held?: boolean;
  /** While held, Esc in the box closes that screen (only where Esc leaves it choosing nothing). */
  onCloseScreen?: (() => void) | null;
  hostedId: string | null;
  /** The session's folder: files after @ are listed from it. */
  cwd?: string | null;
  /** Earlier prompts, newest first. */
  history?: readonly string[];
  /** Sends what is written; the box empties at once, or for a promise once it says true. */
  onSend: (text: string) => Sent;
  /**
   * Sends a prepared prompt (default: `onSend`); false when the server refused it, which puts it
   * back into the list. A send whose answer was lost may have gone, so it stays out.
   */
  onSendPrepared?: (text: string) => Promise<boolean>;
  onInterrupt: () => void;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  /** Text to put back in the box, before what is typed (a new key each time). */
  restore?: { text: string; key: number } | null;
  /** The conversation is scrolled up: on a phone, the way back to its end sits beside the box. */
  jump?: (() => void) | null;
  words?: Partial<BoxWords>;
  /** With `box.at` 'sessions': what @ offers and the chips picked. */
  sessions?: SessionPick;
  extra?: BoxExtra | null;
  /** With `box.cold` 'extra': the session the extra action types into. */
  coldFor?: string | null;
  /** Why the page cannot send what is written now ('' says nothing); null when it can. */
  refuse?: (text: string) => string | null;
  /** Told what is written as it changes. */
  onText?: (text: string) => void;
  /** Text to put in the box in place of what is there (a new key each time). */
  fill?: { text: string; key: number } | null;
  /** The session's project: its saved prompts come first in the picker, Save offers it. */
  project?: Pick<ProjectRef, 'id' | 'name'> | null;
}) {
  // This conversation's draft, as it was left.
  const [initial] = useState(() => (box.draft ? loadDraft(box.draft) : null));
  const [text, setText] = useState(initial?.text ?? '');
  const [at, setAt] = useState<number | null>(null);
  const typed = useRef('');
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [restored, setRestored] = useState(false);
  /** Enter was pressed while held: say that the text stays. */
  const [heldBack, setHeldBack] = useState(false);
  if (heldBack && !held) setHeldBack(false);
  const hint = useId();

  // Files attached, kept by the server as they are added; sent as @path with the message.
  const [files, setFiles] = useState<Attached[]>(() =>
    hostedId ? draftFiles(hostedId, initial?.files ?? []) : [],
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
  const cold = useColdConfirm(
    box.cold === 'send' ? hostedId : box.cold === 'extra' ? coldFor : null,
    own,
    held || (box.cold === 'send' && !canSend(state)),
  );
  const [caret, setCaret] = useState(initial?.caret ?? 0);
  const [closed, setClosed] = useState<string | null>(null);
  // The entry the arrows moved to, for the word it was moved for: a key typed after puts the
  // highlight back on its start (the entry named as typed, else the first).
  const [picked, setPicked] = useState<{ for: string; key: string } | null>(null);
  const placeCaret = useRef<number | null>(initial ? initial.caret : null);
  const menuId = useId();
  const found = focused && box.at === 'files' ? tokenAt(text, caret) : null;
  const token = found && (found.kind === 'file' || box.slash) ? found : null;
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

  // A session after @ (the Master page): picked, it leaves the text and shows as a chip.
  const mention = focused && sessions ? mentionAt(text, caret) : null;
  const mentionKey = mention ? `@:${mention.start}:${text.slice(0, mention.start)}` : null;
  const listed = mention && mentionKey !== closed ? mention : null;
  const matches =
    listed && sessions ? pickMatches(sessions.choices, listed.query, sessions.picks) : [];
  const [onMatch, setOnMatch] = useState(0);
  const current = matches[Math.min(onMatch, matches.length - 1)];
  const pickSession = (id: string) => {
    if (!sessions) return;
    if (listed) {
      const next = withoutMention(text, listed);
      setText(next.text);
      placeCaret.current = next.caret;
    }
    if (!sessions.picks.includes(id)) sessions.onPicks([...sessions.picks, id]);
    setOnMatch(0);
  };
  const pressAt = () => {
    const el = own.current;
    const from = el?.selectionStart ?? text.length;
    const before = text.slice(0, from);
    const add = before === '' || /\s$/.test(before) ? '@' : ' @';
    setText(`${before}${add}${text.slice(from)}`);
    setClosed(null);
    setOnMatch(0);
    placeCaret.current = from + add.length;
    el?.focus();
  };

  const choose = (choice: MenuChoice) => {
    if (!menuToken) return;
    const next = insertToken(text, menuToken, choice.insert);
    setText(next.text);
    setAt(null);
    placeCaret.current = next.caret;
  };

  // This session's prepared prompts, kept with its draft (lib/chat-draft.ts).
  const [prepared, setPrepared] = useState<PreparedPrompt[]>(() =>
    box.prepare ? (initial?.prepared ?? []) : [],
  );
  const preparedNow = useRef(prepared);
  preparedNow.current = prepared;
  // Every prepared prompt this page has had: one in the store it never had came from another tab.
  const known = useRef(new Set<string>());
  for (const p of prepared) known.current.add(p.id);
  const [preparedOpen, setPreparedOpen] = useState(false);
  const preparedList = useRef<HTMLUListElement | null>(null);
  const [focusPrepared, setFocusPrepared] = useState(0);
  useEffect(() => {
    if (focusPrepared === 0) return;
    preparedList.current?.querySelector<HTMLElement>('[data-prepared-action="sendNow"]')?.focus();
  }, [focusPrepared]);
  // The saved prompts' picker and save dialog (loaded when first opened), and where the caret was.
  const [picking, setPicking] = useState(false);
  const pickAt = useRef<{ from: number; to: number } | null>(null);
  const [saving, setSaving] = useState<{ text: string; files: number } | null>(null);

  // Kept as it changes (the caret too), so it is there when the box is drawn again.
  const picks = sessions?.picks ?? NONE;
  useEffect(() => {
    if (!box.draft) return;
    const out = saveDraft(
      box.draft,
      text,
      caret,
      files,
      picks,
      prepared,
      box.prepare ? known.current : undefined,
    );
    // Prepared prompts another tab set aside on this session: kept by the write, shown here too.
    if (box.prepare && out.prepared.length !== prepared.length) setPrepared(out.prepared);
  }, [box.draft, box.prepare, text, caret, files, picks, prepared]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: told each time the text changes
  useEffect(() => onText?.(text), [text]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs for each text filled in
  useEffect(() => {
    if (!fill) return;
    setText(fill.text);
    setAt(null);
    placeCaret.current = fill.text.length;
    own.current?.focus();
  }, [fill?.key]);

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
    if (!box.terminal || !focused || !hostedId || !running) {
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
  }, [box.terminal, focused, hostedId, running]);

  // The palette's entries for this box (box-actions.ts), run through the same functions as its
  // buttons and keys; offered while the box is drawn.
  const boxActions = useRef({ setAside: () => {}, showPrepared: () => {}, openPicker: () => {} });
  const drawn = state !== 'not-hosted' && state !== 'no-daemon';
  useOfferBoxActions(
    drawn && (box.prepare || box.saved)
      ? {
          setAside: box.prepare
            ? {
                label: PREPARED.setAsideThis,
                words: 'prepared prompt later next queue chat box',
                run: () => boxActions.current.setAside(),
              }
            : null,
          prepared:
            box.prepare && prepared.length > 0
              ? {
                  label: PREPARED.list,
                  words: `${PREPARED.count(prepared.length)} queue next chat box`,
                  run: () => boxActions.current.showPrepared(),
                }
              : null,
          saved: box.saved
            ? {
                label: SAVED.picker,
                words: 'saved prompt template snippet bookmark chat box',
                run: () => boxActions.current.openPicker(),
              }
            : null,
        }
      : null,
  );

  if (state === 'not-hosted' || state === 'no-daemon') {
    return (
      <p role="status" className="px-1 text-muted-foreground text-xs leading-5">
        {state === 'not-hosted' ? BOX.notHosted : BOX.noDaemon}
      </p>
    );
  }

  const refusal = refuse ? refuse(text) : null;
  const sendable = canSend(state) && !held && refusal === null;
  const sent = (result: Sent) => {
    const empty = () => {
      for (const f of files) revoke(f.preview);
      setFiles([]);
      setText('');
      setAt(null);
      setRestored(false);
      typed.current = '';
    };
    if (result instanceof Promise) void result.then((ok) => ok && empty());
    else empty();
  };
  const send = () => {
    if (held && (text.trim() || ready.length > 0)) setHeldBack(true);
    // The cold confirm arms last: only a send the box would make asks first.
    if ((!text.trim() && ready.length === 0) || adding || !sendable) return;
    if (box.cold === 'send' && cold.stop(text)) return;
    // Into a terminal, the files go as @path and a menu Claude Code would open is closed.
    const value = box.terminal
      ? closesMenu(
          withAttachments(
            text,
            ready.map((f) => f.path ?? ''),
          ),
        )
      : text;
    sent(onSend(value));
  };
  const sendExtra = () => {
    if (!extra || extra.disabled || !text.trim()) return;
    if (box.cold === 'extra' && cold.stop(text)) return;
    sent(extra.onSend(text));
  };

  // ---------------------------------------------------------- prepared prompts
  // What the box holds, as a prepared prompt would keep it: its text and the files kept.
  const content = (): BoxContent => ({ text, files: keptFiles(files) });
  /** The box emptied for a prepared prompt: its files go with that prompt, so none is dropped. */
  const fillBox = (next: { text: string; files: readonly DraftFile[] } | null) => {
    for (const f of files) revoke(f.preview);
    setFiles(next && hostedId ? draftFiles(hostedId, next.files) : []);
    setText(next?.text ?? '');
    setAt(null);
    setRestored(false);
    typed.current = '';
    placeCaret.current = next ? next.text.length : 0;
    own.current?.focus();
  };
  const setAsideNow = () => {
    if (!box.prepare) return;
    // Kept with the draft before the box empties: a list this browser cannot keep is refused.
    const out = setAside(prepared, content(), newPreparedId(), Date.now(), adding, (next) =>
      box.draft ? saveDraft(box.draft, '', 0, [], picks, next, known.current).kept : true,
    );
    if (out.refused) {
      toast(PREPARED.refused[out.refused]);
      own.current?.focus();
      return;
    }
    setPrepared(out.list);
    fillBox(null);
  };
  // Why Send now is refused: exactly when the box's own send would be, in its words.
  const sendRefusal = held
    ? BOX.notSent
    : state === 'waiting'
      ? BOX.waiting
      : !canSend(state)
        ? PREPARED.cannotSend
        : null;
  const editPrepared = (item: PreparedPrompt): boolean => {
    const out = swapIntoBox(prepared, item.id, content(), newPreparedId(), Date.now(), adding);
    if (out.refused) {
      toast(PREPARED.refused[out.refused]);
      return false;
    }
    if (!out.box) return false;
    setPrepared(out.list);
    fillBox(out.box);
    return true;
  };
  const sendPrepared = (item: PreparedPrompt) => {
    const why = sendRefusal ?? (refuse ? refuse(item.text) : null);
    if (why !== null) {
      if (held) setHeldBack(true);
      else if (why) toast(why);
      return;
    }
    // A costly send asks first, in place: the prompt goes into the box (what the box held set
    // aside in its place), where Send anyway sends it as any prompt written there.
    if (box.cold === 'send') {
      const swap = swapIntoBox(prepared, item.id, content(), 'probe', Date.now(), adding);
      if (swap.refused) {
        toast(PREPARED.refused[swap.refused]);
        return;
      }
      if (cold.stop(item.text)) {
        editPrepared(item);
        return;
      }
    }
    const value = box.terminal
      ? closesMenu(
          withAttachments(
            item.text,
            item.files.map((f) => f.path),
          ),
        )
      : item.text;
    const result = (onSendPrepared ?? onSend)(value);
    if (!(result instanceof Promise)) {
      setPrepared((now) => takeOut(now, item.id));
      return;
    }
    // Out of the list while it goes (so it cannot go twice); back in its place if it fails.
    const out = remove(preparedNow.current, item.id);
    const removed = out.removed;
    setPrepared(out.list);
    void result.then((ok) => {
      if (ok || !removed) return;
      setPrepared((now) => putBackPrepared(now, removed).list);
      toast(PREPARED.notSent);
    });
  };
  const deletePrepared = (item: PreparedPrompt) => {
    const out = remove(prepared, item.id);
    const removed = out.removed;
    if (!removed) return;
    setPrepared(out.list);
    let undone = false;
    // Its files are dropped from the server once Undo can no longer bring it back.
    const drop = () => {
      if (undone || !hostedId) return;
      for (const f of item.files) void dropAttachment(hostedId, f.name).catch(() => {});
    };
    toast(PREPARED.deleted, {
      description: firstLine(item),
      action: {
        label: PREPARED.undo,
        onClick: () => {
          undone = true;
          const back = putBackPrepared(preparedNow.current, removed);
          if (back.back) setPrepared(back.list);
          else toast(PREPARED.undoFull);
        },
      },
      onAutoClose: drop,
      onDismiss: drop,
    });
  };
  const preparedAction = (action: PreparedAction, item: PreparedPrompt) => {
    if (action === 'sendNow') sendPrepared(item);
    else if (action === 'edit') editPrepared(item);
    else if (action === 'save') setSaving({ text: item.text, files: item.files.length });
    else if (action === 'moveUp' || action === 'moveDown')
      setPrepared((now) => move(now, item.id, action === 'moveUp' ? -1 : 1));
    else if (action === 'delete') deletePrepared(item);
  };
  const showPrepared = () => {
    setPreparedOpen(true);
    setFocusPrepared((n) => n + 1);
  };

  // ------------------------------------------------------------- saved prompts
  const openPicker = () => {
    if (!box.saved) return;
    const el = own.current;
    pickAt.current = el
      ? { from: el.selectionStart, to: el.selectionEnd }
      : { from: caret, to: caret };
    setPicking(true);
  };
  /** A saved prompt's text put in at the caret: ordinary box text, never sent by itself. */
  const insertSaved = (insert: string) => {
    const where = pickAt.current ?? { from: text.length, to: text.length };
    const next = insertAtCaret(text, insert, where.from, where.to);
    setText(next.text);
    setAt(null);
    placeCaret.current = next.caret;
    own.current?.focus();
  };
  boxActions.current = { setAside: setAsideNow, showPrepared, openPicker };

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

  const earlier = box.history ? history : NONE;
  const step = (by: 1 | -1) => {
    const next = historyStep(at, by, earlier.length);
    if (at === null) typed.current = text;
    setAt(next);
    setText(next === null ? typed.current : (earlier[next] ?? ''));
  };

  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    const el = event.currentTarget;
    // ⌘⇧Enter (Ctrl+Shift+Enter off a Mac) sets the prompt aside; ⌘⇧S opens the saved prompts.
    const mod = (event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey;
    if (mod && box.prepare && event.key === 'Enter') {
      event.preventDefault();
      setAsideNow();
      return;
    }
    if (mod && box.saved && event.key.toLowerCase() === 's') {
      event.preventDefault();
      openPicker();
      return;
    }
    // The sessions' list first: the arrows choose, Enter or Tab picks, Esc closes it.
    if (listed && matches.length > 0) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const by = event.key === 'ArrowDown' ? 1 : -1;
        const from = current ? matches.indexOf(current) : 0;
        setOnMatch((from + by + matches.length) % matches.length);
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        const chosen = current ?? matches[0];
        if (chosen) pickSession(chosen.id);
        return;
      }
    }
    if (listed && event.key === 'Escape') {
      event.preventDefault();
      setClosed(mentionKey);
      return;
    }
    if (sessions && event.key === 'Backspace' && text === '' && sessions.picks.length > 0) {
      sessions.onPicks(sessions.picks.slice(0, -1));
    }
    // ⌥Enter runs the extra action; so does Enter while the confirm asks before it.
    if (
      extra &&
      event.key === 'Enter' &&
      !event.shiftKey &&
      (event.altKey || (box.cold === 'extra' && cold.armed))
    ) {
      event.preventDefault();
      sendExtra();
      return;
    }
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
      el.selectionStart === 0 &&
      el.selectionEnd === 0
    ) {
      if (earlier.length === 0) return;
      event.preventDefault();
      step(-1);
    } else if (
      event.key === 'ArrowDown' &&
      !event.shiftKey &&
      at !== null &&
      el.selectionStart === el.value.length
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

  const placeholder = words?.placeholder
    ? words.placeholder
    : held
      ? BOX.placeholderHeld
      : state === 'busy'
        ? BOX.placeholderBusy
        : state === 'asleep'
          ? BOX.placeholderAsleep
          : BOX.placeholder;
  // Waiting on a dialog: said here, unless the chat says what the terminal shows above the box.
  const blocked = state === 'waiting' && !held;
  const hasFiles = (types: readonly string[]) => types.includes('Files');
  const keysLine = (
    <p id={hint} className="px-1 text-[0.6875rem] text-muted-foreground max-sm:sr-only">
      {words?.keys ?? BOX.keys}
    </p>
  );
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: files dropped on the box are attached (Attach a file does it by keys)
    <div
      className={cn(
        'relative grid gap-1.5 rounded-xl',
        dragging && 'ring-2 ring-ring/50 ring-offset-4 ring-offset-card',
      )}
      data-dropping={dragging ? '' : undefined}
      onDragOver={(event) => {
        if (!box.attach || !hostedId || !hasFiles([...event.dataTransfer.types])) return;
        event.preventDefault();
        if (!dragging) setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(event) => {
        if (!box.attach || !hasFiles([...event.dataTransfer.types])) return;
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
      {sessions && listed && (
        <SessionMenu
          id={menuId}
          matches={matches}
          active={current ? matches.indexOf(current) : 0}
          label={sessions.words.pick}
          none={sessions.words.pickNone}
          onPick={pickSession}
          onActive={setOnMatch}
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
        <p role="status" data-terminal-draft="" className="px-1 text-waiting-ink text-xs leading-5">
          {BOX.draft(draft)}
        </p>
      ) : (
        restored && (
          <p role="status" className="px-1 text-muted-foreground text-xs leading-5">
            {BOX.restored}
          </p>
        )
      )}
      {box.prepare && (
        <PreparedList
          list={prepared}
          open={preparedOpen}
          onOpen={setPreparedOpen}
          sendRefusal={sendRefusal}
          saved={box.saved}
          onAction={preparedAction}
          listRef={preparedList}
        />
      )}
      {files.length > 0 && (
        <ul aria-label={A.list} className="flex flex-wrap gap-1.5">
          {files.map((file) => (
            <AttachedChip key={file.key} file={file} onRemove={() => removeFile(file)} />
          ))}
        </ul>
      )}
      {sessions && <PickedChips sessions={sessions} />}
      <div className="flex items-end gap-2">
        {jump && (
          <JumpToEnd onJump={jump} className="size-10 shrink-0 rounded-xl shadow-none sm:hidden" />
        )}
        {sessions && <PickButton label={sessions.words.pick} onPress={pressAt} />}
        <Textarea
          ref={(el) => {
            own.current = el;
            if (inputRef) inputRef.current = el;
          }}
          rows={1}
          value={text}
          data-chat-input=""
          aria-label={words?.label ?? BOX.label}
          aria-describedby={hint}
          aria-keyshortcuts={extra ? 'Alt+Enter' : undefined}
          // A text box still (its role and name are what people and specs find it by), with the
          // menu's list named and its option followed as the arrows choose.
          aria-autocomplete="list"
          aria-controls={offered || listed ? menuId : undefined}
          aria-activedescendant={
            offered
              ? `${menuId}-${active}`
              : listed && current
                ? `${menuId}-${current.id}`
                : undefined
          }
          placeholder={placeholder}
          onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
          // A pasted image or file is attached; pasted text goes in as text.
          onPaste={(event) => {
            const pasted = [...event.clipboardData.files];
            if (pasted.length === 0 || !hostedId || !box.attach) return;
            event.preventDefault();
            attach(pasted);
          }}
          onChange={(event) => {
            setCaret(event.target.selectionStart);
            setText(event.target.value);
            setPicked(null);
            setOnMatch(0);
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
            title={words?.stopHint ?? BOX.interruptHint}
            data-chat-interrupt=""
            onClick={onInterrupt}
          >
            <Square aria-hidden="true" className="size-3 fill-current" />
            <span className="max-sm:sr-only">{words?.stop ?? BOX.interrupt}</span>
          </Button>
        )}
        {box.attach && (
          <>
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
          </>
        )}
        {box.saved && (
          <Button
            variant="ghost"
            size="icon"
            className="size-10 shrink-0 rounded-xl text-muted-foreground"
            aria-label={SAVED.picker}
            aria-keyshortcuts="Meta+Shift+S Control+Shift+S"
            aria-haspopup="dialog"
            title={`${SAVED.picker}: ${SAVED.pickerHint} (${keyHint({ shortcut: 'terminals.savedPrompts' }, mac)})`}
            data-saved-prompts=""
            onClick={openPicker}
          >
            <Bookmark aria-hidden="true" />
          </Button>
        )}
        {box.prepare && (
          <Button
            variant="ghost"
            size="icon"
            className="size-10 shrink-0 rounded-xl text-muted-foreground"
            aria-label={PREPARED.setAside}
            aria-keyshortcuts="Meta+Shift+Enter Control+Shift+Enter"
            title={`${PREPARED.setAside}: ${PREPARED.setAsideHint} (${keyHint({ shortcut: 'terminals.setAside' }, mac)})`}
            data-set-aside=""
            disabled={!text.trim() && ready.length === 0}
            onClick={setAsideNow}
          >
            <ListPlus aria-hidden="true" />
          </Button>
        )}
        {/* Send anyway while the cold confirm asks: the same button, the same size. */}
        <Button
          ref={box.cold === 'send' ? cold.sendRef : undefined}
          size="icon"
          className="size-10 shrink-0 rounded-xl"
          aria-label={(box.cold === 'send' && cold.send?.label) || BOX.send}
          title={(box.cold === 'send' && cold.send?.title) || BOX.send}
          disabled={(!text.trim() && ready.length === 0) || adding || !sendable}
          onClick={send}
        >
          <ArrowUp aria-hidden="true" />
        </Button>
      </div>
      {extra ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {keysLine}
          {/* Send anyway while the cold confirm asks before it: the same button. */}
          <Button
            ref={box.cold === 'extra' ? cold.sendRef : undefined}
            size="sm"
            variant="outline"
            className="h-7"
            aria-keyshortcuts="Alt+Enter"
            title={(box.cold === 'extra' && cold.send?.title) || extra.hint}
            disabled={extra.disabled || !text.trim()}
            onClick={sendExtra}
          >
            {(box.cold === 'extra' && cold.send?.label) || extra.label}
          </Button>
        </div>
      ) : (
        keysLine
      )}
      {cold.strip}
      {picking && (
        <Suspense fallback={null}>
          <SavedPicker
            project={project}
            onPick={(saved) => insertSaved(saved.text)}
            onSaveBox={() => setSaving({ text, files: keptFiles(files).length })}
            canSaveBox={text.trim() !== ''}
            onClose={() => {
              setPicking(false);
              own.current?.focus();
            }}
          />
        </Suspense>
      )}
      {saving && (
        <Suspense fallback={null}>
          <SaveDialog
            text={saving.text}
            files={saving.files}
            project={project}
            onClose={() => {
              setSaving(null);
              own.current?.focus();
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
