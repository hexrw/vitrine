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
// What is written, the caret and the files kept stay this session's draft until sent or cleared,
// back from the terminal, another session or a reload (lib/chat-draft.ts) and on another device
// (use-kept-draft.ts).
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
//
// At a desk the text has the box's whole width and its buttons a row of their own under it, whose
// words shorten by the box's own width (a container, `Facts` below).
//
// On a phone (docs/web.md, "On a phone"; lib/phone-box.ts) the row holds three things, each 44 px
// high: "+" opening a bottom sheet of what sits in the desk's row (the same functions, under the
// same names), the text box taking the rest of the width, and Send, or Interrupt while Claude works
// and nothing is written. One state line above it (`phoneLine`, else the page's word while it
// works) carries Interrupt once something is written; attached files and the prepared prompts'
// count share one strip that scrolls sideways. What is written goes past one line: the text takes
// the whole width and the buttons stand in a row under it (`useTall`).
import { imagesRefusal } from '@shared/sdk-control';
import type { KeptDraft, ProjectRef } from '@shared/types';
import {
  AppWindow,
  ArrowUp,
  AtSign,
  Bookmark,
  ChevronsUp,
  FileText,
  ImagePlus,
  ListOrdered,
  ListPlus,
  type LucideIcon,
  Paperclip,
  Plus,
  RotateCw,
  Square,
  X,
} from 'lucide-react';
import {
  type KeyboardEvent,
  lazy,
  type MouseEvent,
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
import { MenuEntries } from '@/components/row-menu';
import { SheetEntries, SheetMenu } from '@/components/sheet-menu';
import { SkipToBox } from '@/components/skip-links';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Progress } from '@/components/ui/progress';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { useColdConfirm } from '@/features/chat/cold-confirm';
import { ComposerMenu, type MenuChoice, useMenuChoices } from '@/features/chat/composer-menu';
import { toastFailure } from '@/features/errors/toast-failure';
import { dialogOpen } from '@/features/shortcuts/registry';
import { DropHere } from '@/features/spring/drop-here';
import { useBoxDrops } from '@/features/spring/spring-store';
import { VoiceButton } from '@/features/voice/voice-button';
import { usePhoneLayout } from '@/hooks/use-phone';
import { readStored, writeStored } from '@/hooks/use-stored';
import { loadSavedPrompts } from '@/lazy';
import {
  attachRefusal,
  closesMenu,
  goesAsImage,
  isImageName,
  PICKED_IMAGES,
  sizeWords,
  turned,
  uploadAgain,
  withAttachments,
} from '@/lib/attachments';
import {
  type ChatDraft,
  DRAFTS_KEY,
  type DraftFile,
  type DraftLevel,
  keepDraft,
  type PreparedPrompt,
  parseDrafts,
} from '@/lib/chat-draft';
import { defaultActive, insertToken, menuFor, menuPick, tokenAt } from '@/lib/composer';
import { composing } from '@/lib/composing';
import { type BoxState, canSend, historyStep } from '@/lib/conversation';
import { canCapture, captureWindow, type DroppedFile, droppedFiles } from '@/lib/desktop-app';
import { canCopy, pathWords, spaced, taken, without } from '@/lib/drops';
import { BOX, CHAT, PREPARED, SAVED } from '@/lib/glossary-chat';
import {
  deskPlusEntries,
  goesTall,
  lineRoom,
  type PlusId,
  phonePlaceholder,
  plusEntries,
  rightControl,
  stopOnLine,
  waitsNote,
} from '@/lib/phone-box';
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
import {
  type BoxConfig,
  type BoxFacts,
  boxEscape,
  boxOffer,
  mentionAt,
  pickMatches,
  withoutMention,
} from '@/lib/prompt-box';
import { insertAtCaret } from '@/lib/saved-prompts';
import { InFlight } from '@/lib/send-once';
import { cn } from '@/lib/utils';
import { useOfferBoxActions } from './box-actions';
import { JumpToEnd } from './follow-end';
import { PreparedList } from './prepared-list';
import { PickButton, PickedChips, SessionMenu, type SessionPick } from './session-picker';
import { useKeptDraft } from './use-kept-draft';

// The saved prompts' picker and save dialog: their own chunk, loaded when first opened.
const SavedPicker = lazy(() => loadSavedPrompts().then((m) => ({ default: m.SavedPicker })));
const SaveDialog = lazy(() => loadSavedPrompts().then((m) => ({ default: m.SaveDialog })));

const DRAFT_MS = 4000;
const A = BOX.attach;

/** The "+" sheet's entries' icons on a phone: the desk's buttons' own. */
const PLUS_ICONS: Record<PlusId, LucideIcon> = {
  sendNow: ChevronsUp,
  pick: AtSign,
  attachImage: ImagePlus,
  attach: Paperclip,
  window: AppWindow,
  saved: Bookmark,
  setAside: ListPlus,
  prepared: ListOrdered,
};

interface Attached {
  key: number;
  original: string;
  bytes: number;
  /** A picture of an image, while it waits to be sent. */
  preview: string | null;
  state: 'adding' | 'ready' | 'failed';
  /** The share sent while it is added, in whole percent. */
  sent?: number;
  error?: string;
  /** The file of an upload that failed on the way, kept for Try again. */
  again?: File;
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
/** The key of the box's own send in its InFlight. */
const OWN_SEND = 'own';
const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent);

/** A conversation's draft as it was left (the Master page reads its chips from it too). */
export const loadDraft = (key: string): ChatDraft | null =>
  parseDrafts(readStored(DRAFTS_KEY), Date.now())[key] ?? null;

/**
 * Writes a conversation's draft; says whether this browser kept it, and the prepared prompts as
 * written (with `known`, those another tab set aside on the same session added: keepDraft).
 * `level`: how it stands to the server's draft (use-kept-draft.ts).
 */
function saveDraft(
  key: string,
  text: string,
  caret: number,
  files: readonly Attached[],
  picks: readonly string[],
  prepared: readonly PreparedPrompt[],
  known?: ReadonlySet<string>,
  level?: DraftLevel,
): { kept: boolean; prepared: PreparedPrompt[] } {
  const kept = keptFiles(files);
  const all = parseDrafts(readStored(DRAFTS_KEY), Date.now());
  const was = all[key];
  if (!was && text === '' && kept.length === 0 && picks.length === 0 && prepared.length === 0)
    return { kept: true, prepared: [...prepared] };
  const next = keepDraft(
    all,
    key,
    { text, caret, files: kept, picks, prepared, known, level },
    Date.now(),
  );
  return {
    kept: writeStored(DRAFTS_KEY, JSON.stringify(next)),
    prepared: next[key]?.prepared ?? [],
  };
}

/** Puts a text before a conversation's draft, for the box that is drawn next. */
export function putInDraft(key: string, text: string): void {
  const all = parseDrafts(readStored(DRAFTS_KEY), Date.now());
  const was = all[key];
  const whole = was?.text.trim() ? `${text}\n${was.text}` : text;
  const next = keepDraft(
    all,
    key,
    {
      text: whole,
      caret: whole.length,
      files: was?.files ?? [],
      picks: was?.picks,
      prepared: was?.prepared,
    },
    Date.now(),
  );
  writeStored(DRAFTS_KEY, JSON.stringify(next));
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

/** The sizes of the images attached, those still on their way included. */
const imageSizes = (files: readonly Attached[]): number[] =>
  files
    .filter((f) => f.state !== 'failed' && (f.name ? isImageName(f.name) : f.preview !== null))
    .map((f) => f.bytes);

const revoke = (preview: string | null) => {
  if (preview?.startsWith('blob:')) URL.revokeObjectURL(preview);
};

/** Another device changed this session's draft while a text stands under the caret here. */
function OtherText({
  other,
  onUse,
  onKeep,
}: {
  other: KeptDraft;
  onUse: () => void;
  onKeep: () => void;
}) {
  const gone = other.text === '' && other.files.length === 0;
  const words = BOX.elsewhere;
  return (
    <div
      role="status"
      data-other-draft=""
      className="flex min-w-0 flex-wrap items-center gap-x-2 px-1 text-muted-foreground text-xs leading-5"
    >
      <span className="min-w-0 truncate" title={gone ? undefined : other.text}>
        {gone ? words.gone : words.changed}
      </span>
      <Button
        variant="link"
        size="sm"
        className="h-auto min-h-6 px-0 text-xs pointer-coarse:min-h-11"
        data-use-other=""
        onClick={onUse}
      >
        {gone ? words.empty : words.use}
      </Button>
      <Button
        variant="link"
        size="sm"
        className="h-auto min-h-6 px-0 text-muted-foreground text-xs pointer-coarse:min-h-11"
        data-keep-own=""
        onClick={onKeep}
      >
        {words.keep}
      </Button>
    </div>
  );
}

/** A file above the box: its picture or mark, its name and size, the share sent, Try again if it failed, Remove. */
function AttachedChip({
  file,
  onRemove,
  onAgain,
  className,
}: {
  file: Attached;
  onRemove: () => void;
  onAgain: () => void;
  className?: string;
}) {
  const failed = file.state === 'failed';
  const adding = file.state === 'adding';
  const sent = file.sent ?? 0;
  return (
    <li
      data-attached={file.state}
      className={cn(
        'flex min-w-0 max-w-full items-center gap-2 rounded-lg border bg-card py-1 pr-1 pl-1.5 text-xs',
        failed && 'border-destructive/40',
        className,
      )}
    >
      {file.preview ? (
        <img src={file.preview} alt="" className="size-7 shrink-0 rounded object-cover" />
      ) : (
        <FileText aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      )}
      <span className="grid min-w-0 leading-tight">
        <span className="truncate font-semibold">{file.original}</span>
        <span className={cn('truncate', failed ? 'text-destructive' : 'text-muted-foreground')}>
          {failed
            ? `${A.failed}: ${file.error ?? ''}`
            : adding
              ? A.share(sent, sizeWords(file.bytes))
              : sizeWords(file.bytes)}
        </span>
        {adding && (
          <Progress
            value={sent}
            aria-label={A.sending(file.original)}
            aria-valuenow={sent}
            aria-valuetext={A.share(sent, sizeWords(file.bytes))}
            className="mt-0.5 h-0.5"
          />
        )}
      </span>
      {file.again && (
        <Button
          variant="outline"
          size="xs"
          className="shrink-0"
          aria-label={A.againFor(file.original)}
          onClick={onAgain}
        >
          <RotateCw aria-hidden="true" /> {A.again}
        </Button>
      )}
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
  /** In place of `keys` while the box holds nothing: what ⌘Enter does then. */
  keysEmpty: string;
  stop: string;
  stopHint: string;
  /** On a phone: the placeholder, one line (at most 28 characters). */
  phonePlaceholder: string;
  /** On a phone: the state line's word while the page works and gives no line of its own. */
  working: string;
}

/** An action beside Send (Send as mine): a button under the box, and ⌥Enter. */
export interface BoxExtra {
  label: string;
  hint: string;
  disabled?: boolean;
  /** Like `onSend`: the box empties once it is sent (a promise: once it says true). */
  onSend: (text: string) => Sent;
}

/** The focus from the box to the page's main region, where Skip to content lands too. */
function toPage(from: HTMLElement): void {
  document.getElementById('main')?.focus({ preventScroll: true });
  if (document.activeElement === from) from.blur();
}

/** A button in the row under the text at a desk: 28 px. */
const BOX_BUTTON = 'size-8 shrink-0';
/** Over the field's first and last 8 px, clear of its corners, in the field's own colour. */
const BOX_EDGE = 'pointer-events-none absolute inset-x-3.5 h-2 bg-card';

let ruler: CanvasRenderingContext2D | null = null;
/** How wide a line of text stands in this field (px). */
function widthIn(field: HTMLElement, text: string): number {
  ruler ??= document.createElement('canvas').getContext('2d');
  if (!ruler) return 0;
  // From its parts: the shorthand reads as empty where a part has no place in it, and the canvas
  // would then measure in its own 10 px type.
  const { fontStyle, fontWeight, fontSize, fontFamily, letterSpacing } = getComputedStyle(field);
  ruler.font = `${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`;
  return ruler.measureText(text).width + text.length * (Number.parseFloat(letterSpacing) || 0);
}

/** On a phone: what is written goes past one line, so the buttons stand under it (goesTall). */
function useTall(
  field: RefObject<HTMLTextAreaElement | null>,
  row: RefObject<HTMLDivElement | null>,
  text: string,
  phone: boolean,
): boolean {
  const [tall, setTall] = useState(false);
  const was = useRef(false);
  useLayoutEffect(() => {
    if (!phone) return;
    const look = () => {
      const el = field.current;
      if (!el || !row.current) return;
      const plus = row.current.querySelector('[data-phone-plus]') !== null;
      was.current = goesTall(was.current, {
        text,
        height: el.scrollHeight,
        // Longer than any line of a phone: nothing to measure.
        width: text.length > 120 ? Number.POSITIVE_INFINITY : widthIn(el, text),
        room: lineRoom(row.current.clientWidth, plus),
      });
      setTall(was.current);
    };
    look();
    window.addEventListener('resize', look);
    return () => window.removeEventListener('resize', look);
  }, [field, row, text, phone]);
  return phone && tall;
}

/**
 * How the session runs, in the row under the text at a desk. As the box narrows (its own width, not
 * the window's) the model goes to family and version first, then the mode to one word; the whole
 * names stay in the title and for a screen reader. The model never takes over a quarter of the box.
 */
function Facts({ model, mode }: BoxFacts) {
  return (
    <span
      data-box-facts=""
      title={[model?.name, mode?.name].filter(Boolean).join(' · ')}
      className="fact relative flex min-w-0 items-center gap-1 px-1"
    >
      {model && (
        <span data-box-model="" className="max-w-[25cqi] shrink-0 truncate">
          {model.short === model.name ? (
            model.name
          ) : (
            <>
              <span className="@max-xl/box:sr-only">{model.name}</span>
              <span aria-hidden="true" className="@xl/box:hidden">
                {model.short}
              </span>
            </>
          )}
        </span>
      )}
      {model && mode && <span aria-hidden="true">·</span>}
      {mode && (
        <span data-box-mode="" className="min-w-0 truncate">
          {mode.short === mode.name ? (
            mode.name
          ) : (
            <>
              <span className="@max-[26rem]/box:sr-only">{mode.name}</span>
              <span aria-hidden="true" className="@[26rem]/box:hidden">
                {mode.short}
              </span>
            </>
          )}
        </span>
      )}
    </span>
  );
}

export function PromptBox({
  box,
  state,
  hostedId,
  history = NONE,
  onSend,
  onSendNow = null,
  onSendPrepared,
  onInterrupt,
  inputRef,
  restore = null,
  jump = null,
  facts = null,
  carded = false,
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
  phoneLine = null,
  commands = null,
  onLeave = null,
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
  /** With `box.now`: sends what is written at once, interrupting the turn that runs. */
  onSendNow?: ((text: string) => Sent) | null;
  /**
   * Sends a prepared prompt (default: `onSend`); false when the server refused it, which puts it
   * back into the list. A send whose answer was lost may have gone, so it stays out.
   */
  onSendPrepared?: (text: string) => Promise<boolean>;
  onInterrupt: () => void;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  /**
   * Text to put back in the box, before what is typed (a new key each time), and why it is back
   * (default: an interrupt before Claude answered).
   */
  restore?: { text: string; key: number; note?: string } | null;
  /** The conversation is scrolled up: on a phone, the way back to its end sits beside the box. */
  jump?: (() => void) | null;
  /** At a desk, in the row under the text: the model and the mode. */
  facts?: BoxFacts | null;
  /** A card right above says what waits: the box's own line on it is for a screen reader alone. */
  carded?: boolean;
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
  /** On a phone: the one state line above the row (what Claude does, its subagents); null: none. */
  phoneLine?: string | null;
  /** The / menu's commands where the session says them itself (useMenuChoices); null: Claude Code's. */
  commands?: readonly string[] | null;
  /** Esc leaves the box for what it lies on (the map) in place of interrupting the turn. */
  onLeave?: (() => void) | null;
}) {
  // This conversation's draft, as it was left.
  const [initial] = useState(() => (box.draft ? loadDraft(box.draft) : null));
  const [text, setText] = useState(initial?.text ?? '');
  const [at, setAt] = useState<number | null>(null);
  const typed = useRef('');
  // The box's own send in flight until its answer: a second press meanwhile starts nothing.
  const flight = useRef(new InFlight<boolean>());
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [restored, setRestored] = useState(false);
  /** Enter was pressed while held: say that the text stays. */
  const [heldBack, setHeldBack] = useState(false);
  if (heldBack && !held) setHeldBack(false);
  const hint = useId();
  // The phone's row (lib/phone-box.ts) and its "+" sheet.
  const phone = usePhoneLayout();
  const phoneRowRef = useRef<HTMLDivElement>(null);
  const [plusOpen, setPlusOpen] = useState(false);
  /** An entry of the desk's "+" menu was chosen: the menu closes onto the message. */
  const plusRan = useRef(false);

  // Files attached, kept by the server as they are added; sent as @path with the message.
  const [files, setFiles] = useState<Attached[]>(() =>
    hostedId ? draftFiles(hostedId, initial?.files ?? []) : [],
  );
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const imagePicker = useRef<HTMLInputElement>(null);
  /** The uploads under way, by their chip's key: Remove stops one. */
  const uploads = useRef(new Map<number, AbortController>());
  const changeFile = (key: number, change: Partial<Attached>) =>
    setFiles((now) => now.map((f) => (f.key === key ? { ...f, ...change } : f)));
  /** Sends a chip's file to the server; `images`: the sizes of the message's images, this one's too. */
  const upload = (
    to: string,
    { key, preview }: Pick<Attached, 'key' | 'preview'>,
    file: File,
    images: number[] | null,
  ) => {
    const stop = new AbortController();
    uploads.current.set(key, stop);
    const percent = (sent: number) => changeFile(key, { sent });
    attachFile(to, file, stop.signal, percent).then(
      (kept) => {
        // Removed just as its answer came: the server keeps nothing of it.
        if (!uploads.current.delete(key)) {
          void dropAttachment(to, kept.name).catch(() => {});
          return;
        }
        const photo = turned(file, kept);
        // A photo the server turned into a JPEG has its size, and its picture, only now.
        const tooMuch = photo && images ? imagesRefusal([...images, kept.bytes]) : null;
        if (tooMuch) {
          void dropAttachment(to, kept.name).catch(() => {});
          changeFile(key, { state: 'failed', error: tooMuch });
          return;
        }
        if (photo) {
          images?.push(kept.bytes);
          revoke(preview);
        }
        const jpeg = photo ? { bytes: kept.bytes, preview: attachmentUrl(to, kept.name) } : {};
        changeFile(key, { ...jpeg, state: 'ready', path: kept.path, name: kept.name });
      },
      (error: Error & { status?: number }) => {
        // Not there: stopped by Remove, and its chip is gone.
        if (!uploads.current.delete(key)) return;
        changeFile(key, {
          state: 'failed',
          error: error.message,
          again: uploadAgain(error) ? file : undefined,
        });
      },
    );
  };
  /** Attaches them; the keys of their chips. */
  const attach = (list: readonly File[]): number[] => {
    if (!hostedId) return [];
    const keys: number[] = [];
    // Where images go to Claude as images, what one message takes counts those here already.
    const images = box.images ? imageSizes(files) : null;
    for (const file of list) {
      const key = ++attachCounter;
      keys.push(key);
      const preview = file.type.startsWith('image/') ? URL.createObjectURL(file) : null;
      const entry: Attached = {
        key,
        original: file.name || 'pasted',
        bytes: file.size,
        preview,
        state: 'adding',
      };
      const refusal = attachRefusal(file, images);
      if (refusal) {
        setFiles((now) => [...now, { ...entry, state: 'failed', error: refusal }]);
        continue;
      }
      if (goesAsImage(file.type)) images?.push(file.size);
      setFiles((now) => [...now, entry]);
      upload(hostedId, { key, preview }, file, images);
    }
    return keys;
  };
  const tryAgain = (chip: Attached) => {
    const file = chip.again;
    if (!hostedId || !file) return;
    // Others may have been attached since: what one message takes is asked again.
    const images = box.images ? imageSizes(files) : null;
    const refusal = attachRefusal(file, images);
    if (refusal) changeFile(chip.key, { error: refusal });
    else {
      if (goesAsImage(file.type)) images?.push(file.size);
      changeFile(chip.key, { state: 'adding', sent: 0, error: undefined, again: undefined });
      upload(hostedId, chip, file, images);
    }
    own.current?.focus();
  };
  const removeFile = (file: Attached) => {
    const under = uploads.current.get(file.key);
    uploads.current.delete(file.key);
    under?.abort();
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
  const menu = useMenuChoices(menuToken, cwd, commands);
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

  // Files dropped on the box in the desktop app, which knows their paths (lib/drops.ts): each a path
  // in the message or a copy attached, with a button that makes it the other. The app is asked for
  // them, so the drop, and that button, act on the box as it is then.
  const writePaths = (dropped: readonly DroppedFile[]): string => {
    const words = pathWords(dropped, cwd);
    const from = own.current?.selectionStart ?? text.length;
    const to = own.current?.selectionEnd ?? from;
    const next = insertAtCaret(text, spaced(text, words, from, to), from, to);
    setText(next.text);
    placeCaret.current = next.caret;
    own.current?.focus();
    return words;
  };
  const dropActions = useRef({
    attach,
    writePaths,
    toCopies: (_words: string) => {},
    unattach: (_keys: readonly number[]) => {},
  });
  dropActions.current = {
    attach,
    writePaths,
    toCopies: (words) => setText(without(text, words)),
    unattach: (keys) => {
      for (const chip of files) if (keys.includes(chip.key)) removeFile(chip);
    },
  };
  /** `known`: those of the files `given` whose paths the app saw; the others are copies. */
  const takeDrop = (given: readonly File[], known: readonly DroppedFile[]) => {
    const { paths, copies } = taken(known, cwd);
    const filesOf = (dropped: readonly DroppedFile[]) =>
      given.filter((_, n) => dropped.some((f) => f.n === n));
    if (paths.length > 0) {
      const words = dropActions.current.writePaths(paths);
      const n = paths.length;
      toast(BOX.attach.droppedPath(n), {
        action: paths.every(canCopy)
          ? {
              label: BOX.attach.makeCopy(n),
              onClick: () => {
                dropActions.current.toCopies(words);
                dropActions.current.attach(filesOf(paths));
              },
            }
          : undefined,
      });
    }
    const rest = given.filter((_, n) => !paths.some((f) => f.n === n));
    if (rest.length === 0) return;
    const keys = dropActions.current.attach(rest);
    if (keys.length === 0 || copies.length < rest.length) return;
    toast(BOX.attach.droppedCopy(keys.length), {
      action: {
        label: BOX.attach.makePath(copies.length),
        onClick: () => {
          dropActions.current.unattach(keys);
          dropActions.current.writePaths(copies);
        },
      },
    });
  };

  // Let go on this session's card in the list (features/spring/): the same as on the box.
  useBoxDrops(box.attach ? hostedId : null, {
    take: ({ given, known }) => takeDrop(given, known),
    takeOut: (names, words) => {
      for (const chip of files) if (chip.name && names.includes(chip.name)) removeFile(chip);
      if (words) dropActions.current.toCopies(words);
    },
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

  // A draft is the server's too, the same on every device (use-kept-draft.ts), the Master page's with
  // the sessions picked in it: another device's text goes into a box nobody writes in, and is offered
  // in a line beside a text under the caret.
  const picks = sessions?.picks ?? NONE;
  const following = useKeptDraft(
    box.draft,
    { box: { text, caret, files: keptFiles(files), prepared, picks }, copy: initial },
    {
      cursor: () => document.hasFocus() && document.activeElement === own.current,
      take: (kept) => {
        for (const f of files) if (f.state === 'ready') revoke(f.preview);
        // A file still on its way to the server stays: it is in no draft yet.
        setFiles([
          ...(hostedId ? draftFiles(hostedId, kept.files) : []),
          ...files.filter((f) => f.state !== 'ready'),
        ]);
        sessions?.onPicks(kept.picks ?? []);
        setText(kept.text);
        setAt(null);
        setRestored(false);
        typed.current = '';
        // Setting the selection of a box that is not in use would bring the caret into it.
        if (document.activeElement === own.current) placeCaret.current = kept.caret;
        else setCaret(kept.caret);
      },
      prepare: (list) => {
        if (box.prepare) setPrepared(list);
      },
    },
  );
  const tell = useRef(following.changed);
  tell.current = following.changed;

  // Kept as it changes (the caret too), so it is there when the box is drawn again.
  useEffect(() => {
    if (!box.draft) return;
    const level = tell.current({ text, caret, files: keptFiles(files), prepared, picks });
    const out = saveDraft(
      box.draft,
      text,
      caret,
      files,
      picks,
      prepared,
      box.prepare ? known.current : undefined,
      level,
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
  const boxActions = useRef({
    sendNow: () => {},
    setAside: () => {},
    showPrepared: () => {},
    openPicker: () => {},
  });
  const drawn = state !== 'not-hosted' && state !== 'no-daemon';
  const empty = !text.trim() && ready.length === 0;
  // What Send, Send now and Interrupt do in this state (lib/prompt-box.ts).
  const offer = boxOffer(box, { state, held, empty });
  useOfferBoxActions(
    drawn && (box.prepare || box.saved)
      ? {
          sendNow:
            offer.now === 'ready'
              ? {
                  label: BOX.sendNow,
                  words: 'message prompt interrupt urgent chat box',
                  run: () => boxActions.current.sendNow(),
                }
              : null,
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

  const tall = useTall(own, phoneRowRef, text, phone);

  // Not in Vitrine: the chat says why in the box's place (features/chat/cannot-type.tsx).
  if (state === 'not-hosted') return null;
  if (state === 'no-daemon') {
    return (
      <p role="status" className="px-1 text-muted-foreground text-xs leading-5">
        {BOX.noDaemon}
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
  /** The files go as @path; into a terminal, a menu Claude Code would open is closed. */
  const asSent = (words: string, with_: readonly { path?: string }[]): string => {
    const whole = box.attach
      ? withAttachments(
          words,
          with_.map((f) => f.path ?? ''),
        )
      : words;
    return box.terminal ? closesMenu(whole) : whole;
  };
  const holding = (result: Sent): Sent => {
    if (result instanceof Promise) flight.current.hold(OWN_SEND, result);
    return result;
  };
  const send = () => {
    if (flight.current.going(OWN_SEND)) return;
    if (held && (text.trim() || ready.length > 0)) setHeldBack(true);
    // The cold confirm arms last: only a send the box would make asks first.
    if ((!text.trim() && ready.length === 0) || adding || !sendable) return;
    if (box.cold === 'send' && cold.stop(text)) return;
    sent(holding(onSend(asSent(text, ready))));
  };
  // Never asked about a cold cache first: the turn it interrupts keeps the cache warm.
  const sendNow = () => {
    if (!onSendNow || offer.now !== 'ready' || adding || flight.current.going(OWN_SEND)) return;
    sent(holding(onSendNow(asSent(text, ready))));
  };
  const sendExtra = () => {
    if (!extra || extra.disabled || !text.trim() || flight.current.going(OWN_SEND)) return;
    if (box.cold === 'extra' && cold.stop(text)) return;
    sent(holding(extra.onSend(text)));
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
      : state === 'trust'
        ? BOX.trust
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
    const result = (onSendPrepared ?? onSend)(asSent(item.text, item.files));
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
  boxActions.current = { sendNow, setAside: setAsideNow, showPrepared, openPicker };
  const openFiles = () => picker.current?.click();
  const openImages = () => imagePicker.current?.click();
  // The "+" menu, at a desk and in a phone's sheet, runs these. The file picker opens from the
  // press itself (a browser opens it only then); the others once the menu has let the focus go, so
  // what they focus (the box, a dialog, the prepared prompts) keeps it.
  const runPlus = (id: PlusId) => {
    if (id === 'attach' || id === 'attachImage') {
      if (id === 'attach') openFiles();
      else openImages();
      return;
    }
    if (id === 'window') {
      captureWindow(window).then(
        (picture) => {
          if (picture) dropActions.current.attach([picture]);
        },
        (error) => toastFailure(A.windowFailed, error),
      );
      return;
    }
    window.setTimeout(() => {
      if (id === 'sendNow') sendNow();
      else if (id === 'pick') pressAt();
      else if (id === 'saved') openPicker();
      else if (id === 'setAside') setAsideNow();
      else showPrepared();
    }, 0);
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

  const earlier = box.history ? history : NONE;
  const step = (by: 1 | -1) => {
    const next = historyStep(at, by, earlier.length);
    if (at === null) typed.current = text;
    setAt(next);
    setText(next === null ? typed.current : (earlier[next] ?? ''));
  };

  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (composing(event.nativeEvent)) return;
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
    // ⌥Enter is Send now while a turn runs; with nothing written it does nothing.
    if (offer.now && event.key === 'Enter' && event.altKey && !event.shiftKey) {
      event.preventDefault();
      sendNow();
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
    } else if (event.key === 'Escape' && onLeave && !event.defaultPrevented && !dialogOpen()) {
      event.preventDefault();
      onLeave();
    } else if (event.key === 'Escape') {
      const does = boxEscape({
        screen: held && onCloseScreen !== null,
        state,
        empty: !text.trim() && files.length === 0 && !sessions?.picks.length,
        open: event.defaultPrevented || dialogOpen(),
      });
      if (does === null) return;
      event.preventDefault();
      if (does === 'screen') onCloseScreen?.();
      else if (does === 'interrupt') onInterrupt();
      else toPage(el);
    }
  };

  /** What the keys do now: the box's description and tooltip, and while a card waits its placeholder. */
  const keysSaid =
    (text.trim() || files.length > 0 ? null : words?.keysEmpty) ?? words?.keys ?? BOX.keys;
  const pageSays = words?.keysEmpty ?? words?.placeholder;
  const placeholder = phone
    ? phonePlaceholder({ held, state, page: words?.phonePlaceholder ?? words?.placeholder })
    : pageSays
      ? pageSays
      : held
        ? BOX.placeholderHeld
        : state === 'busy'
          ? BOX.placeholderBusy
          : state === 'asleep'
            ? BOX.placeholderAsleep
            : state === 'trust'
              ? BOX.placeholderTrust
              : BOX.placeholderDesk;
  // Waiting on a dialog: said here, unless the chat says what the terminal shows above the box.
  const blocked = held
    ? null
    : state === 'waiting'
      ? BOX.waiting
      : state === 'trust'
        ? BOX.trust
        : null;
  const hasFiles = (types: readonly string[]) => types.includes('Files');
  const keysLine = (
    <p
      id={hint}
      className={
        extra ? 'px-1 text-muted-foreground text-xs max-sm:sr-only phone:sr-only' : 'sr-only'
      }
    >
      {keysSaid}
    </p>
  );
  const input = (
    <Textarea
      ref={(el) => {
        own.current = el;
        if (inputRef) inputRef.current = el;
      }}
      rows={1}
      value={text}
      disabled={state === 'trust'}
      data-chat-input=""
      data-box-files={files.length > 0 ? '' : undefined}
      aria-label={words?.label ?? BOX.label}
      aria-describedby={hint}
      aria-keyshortcuts={extra || offer.now ? 'Alt+Enter' : undefined}
      // A text box still (its role and name are what people and specs find it by), with the
      // menu's list named and its option followed as the arrows choose.
      aria-autocomplete="list"
      aria-controls={offered || listed ? menuId : undefined}
      aria-activedescendant={
        offered ? `${menuId}-${active}` : listed && current ? `${menuId}-${current.id}` : undefined
      }
      placeholder={placeholder}
      title={phone || text ? undefined : keysSaid}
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
      className={cn(
        // The placeholder stays on one line: Safari and the desktop app do not make a field tall
        // enough for one that wraps, and its last line is cut or falls out of the box.
        'resize-none rounded-none border-0 bg-transparent shadow-none placeholder:truncate focus-visible:ring-0 dark:bg-transparent',
        phone
          ? cn('max-h-[164px] min-h-11 py-2.5 leading-6', tall ? 'px-3.5' : 'pr-11 pl-1.5')
          : // The box's whole width, one line up to eight; the box around it has the edge.
            'max-h-48 min-h-[2.375rem] px-3 pt-2.5 pb-1.5 text-base md:text-base',
      )}
    />
  );
  // Speak into the box: in the row under the text at a desk; on a phone at the text's end inside it,
  // and beside Send while the buttons stand under it (44 px below the text).
  const voice = (
    <VoiceButton
      field={own}
      text={text}
      disabled={state === 'trust'}
      className={
        phone
          ? cn('absolute size-11', tall ? 'right-11 -bottom-11' : 'right-0 bottom-0')
          : BOX_BUTTON
      }
    />
  );
  const fileInput = [
    { key: 'files', ref: picker },
    // On a phone, images alone: its photos and camera, from the "+" sheet.
    ...(phone && box.images
      ? [{ key: 'images', ref: imagePicker, accept: PICKED_IMAGES.join(',') }]
      : []),
  ].map(({ key, ...picks }) => (
    <input
      key={key}
      {...picks}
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
  ));

  // ------------------------------------------------------------------ a phone
  // A press on the row's buttons leaves the focus in the text box: the keyboard stays up, and the
  // bar, which shows again once the box loses the focus, does not move the row under the finger
  // between the press and its click.
  const keepFocus = (event: MouseEvent<HTMLButtonElement>) => event.preventDefault();
  const row = { busy: state === 'busy', empty };
  const stopWord = words?.stop ?? BOX.interrupt;
  const stopHint = words?.stopHint ?? BOX.interruptHint;
  /** Interrupt at a desk: its button goes as Claude stops, so the text box takes the focus. */
  const stopHere = () => {
    onInterrupt();
    own.current?.focus();
  };
  const plus = phone
    ? plusEntries(box, {
        empty,
        prepared: box.prepare ? prepared.length : 0,
        pick: sessions ? sessions.words.pick : null,
        now: offer.now,
      })
    : [];
  const deskPlus = phone
    ? []
    : deskPlusEntries(box, {
        empty,
        prepared: box.prepare ? prepared.length : 0,
        capture: canCapture(window),
      });
  const lineText = phoneLine ?? (row.busy ? (words?.working ?? CHAT.working) : null);
  const lineStop = stopOnLine(row);
  const note = waitsNote({ ...row, queues: box.terminal || box.now });
  // Attached files and the prepared prompts' count: one strip that scrolls sideways, when either.
  const phoneStrip = (files.length > 0 || (box.prepare && prepared.length > 0)) && (
    <div
      data-phone-strip=""
      className="-mx-1 flex min-w-0 gap-1.5 overflow-x-auto overscroll-x-contain px-1 [scrollbar-width:none]"
    >
      {box.prepare && prepared.length > 0 && (
        <Button
          variant="outline"
          size="sm"
          className="h-11 shrink-0 gap-1.5 px-3 text-muted-foreground text-xs"
          aria-expanded={preparedOpen}
          data-prepared-count={prepared.length}
          onClick={() => (preparedOpen ? setPreparedOpen(false) : showPrepared())}
        >
          <ListOrdered aria-hidden="true" />
          {PREPARED.count(prepared.length)}
        </Button>
      )}
      {files.length > 0 && (
        <ul aria-label={A.list} className="flex shrink-0 gap-1.5">
          {files.map((file) => (
            <AttachedChip
              key={file.key}
              file={file}
              onRemove={() => removeFile(file)}
              onAgain={() => tryAgain(file)}
              className="max-w-60 shrink-0"
            />
          ))}
        </ul>
      )}
    </div>
  );
  // The one state line (Interrupt at its end once something is written), then the quiet note.
  const phoneLines = (
    <>
      {(lineText || lineStop) && (
        <div
          data-phone-state=""
          className="flex min-h-6 min-w-0 items-center gap-2 px-1 text-muted-foreground text-xs"
        >
          {row.busy && <Spinner className="size-3 shrink-0 text-mark-busy" aria-hidden="true" />}
          <span role="status" className="min-w-0 flex-1 truncate" title={lineText ?? undefined}>
            {lineText}
          </span>
          {lineStop && (
            <Button
              variant="ghost"
              size="sm"
              className="-my-2.5 h-11 shrink-0 px-2.5 font-semibold text-foreground text-xs"
              title={stopHint}
              data-chat-interrupt=""
              data-phone-line-stop=""
              onMouseDown={keepFocus}
              onClick={onInterrupt}
            >
              {stopWord}
            </Button>
          )}
        </div>
      )}
      {note && (
        <p data-phone-note="" className="truncate px-1 text-muted-foreground text-xs leading-5">
          {note}
        </p>
      )}
    </>
  );
  // The row is the field: "+", the text box, and Send or Interrupt inside its one edge; 44 px each.
  const phoneRow = (
    <div
      ref={phoneRowRef}
      data-phone-row=""
      data-tall={tall ? '' : undefined}
      // The same elements in both forms, moved by their order alone: the field keeps the focus and
      // the caret, and words being spoken go on.
      className={cn('message-field flex items-end rounded-2xl', tall && 'flex-wrap')}
    >
      {plus.length > 0 && (
        <Button
          variant="ghost"
          size="icon"
          className="size-11 shrink-0 text-muted-foreground"
          aria-label={BOX.phone.plus}
          title={BOX.phone.plus}
          aria-haspopup="dialog"
          aria-expanded={plusOpen}
          data-phone-plus=""
          onMouseDown={keepFocus}
          onClick={() => setPlusOpen(true)}
        >
          <Plus aria-hidden="true" className="size-5" />
        </Button>
      )}
      <div
        className={cn(
          'relative min-w-0',
          // The field's edge is drawn in its first pixel: no line scrolled past prints on it. Under
          // the text Speak stands 44 px below, which is not clipped.
          tall ? 'order-first basis-full [clip-path:inset(1px_0_-2.75rem)]' : 'flex-1',
          // With no "+" before it the text starts further in from the field's corner.
          !tall && plus.length === 0 && 'pl-2',
        )}
      >
        {input}
        {/* Past six lines the text scrolls: it ends this far from the field's edge, not at it. */}
        {tall && (
          <>
            <span aria-hidden="true" className={cn(BOX_EDGE, 'top-px')} />
            <span aria-hidden="true" className={cn(BOX_EDGE, 'bottom-0')} />
          </>
        )}
        {voice}
      </div>
      {rightControl(row) === 'stop' ? (
        <Button
          size="icon"
          className="ml-auto size-11 shrink-0"
          aria-label={stopWord}
          title={stopHint}
          data-chat-interrupt=""
          onMouseDown={keepFocus}
          onClick={onInterrupt}
        >
          <Square aria-hidden="true" className="size-3.5 fill-current" />
        </Button>
      ) : (
        <Button
          ref={box.cold === 'send' ? cold.sendRef : undefined}
          size="icon"
          className="ml-auto size-11 shrink-0"
          aria-label={(box.cold === 'send' && cold.send?.label) || BOX.send}
          title={(box.cold === 'send' && cold.send?.title) || BOX.send}
          disabled={empty || adding || !sendable}
          data-phone-send=""
          onMouseDown={keepFocus}
          onClick={send}
        >
          <ArrowUp aria-hidden="true" className="size-5" />
        </Button>
      )}
    </div>
  );
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: files dropped on the box are attached (Attach a file does it by keys)
    <div
      className={cn(
        'relative grid gap-1.5 rounded-xl phone:rounded-2xl',
        dragging && 'ring-2 ring-ring/50 ring-offset-4 ring-offset-card',
      )}
      data-prompt-box=""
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
        if (!box.attach || !hostedId || !hasFiles([...event.dataTransfer.types])) return;
        event.preventDefault();
        setDragging(false);
        // Before anything is waited for: the event forgets them once it is over.
        const given = [...event.dataTransfer.files];
        void droppedFiles(window, given).then((known) => takeDrop(given, known));
      }}
    >
      <SkipToBox />
      {box.attach && hostedId && <DropHere hostedId={hostedId} />}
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
        <p role="status" className={carded ? 'sr-only' : 'px-1 text-waiting-ink text-xs leading-5'}>
          {blocked}
        </p>
      ) : draft ? (
        <p role="status" data-terminal-draft="" className="px-1 text-waiting-ink text-xs leading-5">
          {BOX.draft(draft)}
        </p>
      ) : (
        restored && (
          <p role="status" className="px-1 text-muted-foreground text-xs leading-5">
            {restore?.note ?? BOX.restored}
          </p>
        )
      )}
      {following.other && (
        <OtherText
          other={following.other}
          onUse={() => {
            following.takeOther();
            own.current?.focus();
          }}
          onKeep={() => {
            following.keepOwn();
            own.current?.focus();
          }}
        />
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
          phone={phone || undefined}
        />
      )}
      {phone
        ? phoneStrip
        : files.length > 0 && (
            <ul aria-label={A.list} className="flex flex-wrap gap-1.5">
              {files.map((file) => (
                <AttachedChip
                  key={file.key}
                  file={file}
                  onRemove={() => removeFile(file)}
                  onAgain={() => tryAgain(file)}
                />
              ))}
            </ul>
          )}
      {sessions && <PickedChips sessions={sessions} />}
      {phone && phoneLines}
      {phone ? (
        phoneRow
      ) : (
        <div
          data-desk-row=""
          className="message-field @container/box grid min-w-0 rounded-xl pt-px"
        >
          {input}
          {/* biome-ignore lint/a11y/noStaticElementInteractions: a press on the row's bare ground goes to the text, which Tab reaches by keys */}
          <div
            data-box-row=""
            className="flex min-w-0 cursor-text items-center gap-1 px-1.5 pb-1.5"
            onMouseDown={(event) => {
              if (event.target !== event.currentTarget) return;
              event.preventDefault();
              own.current?.focus();
            }}
          >
            {deskPlus.length > 0 && (
              <DropdownMenu
                onOpenChange={(open) => {
                  if (open) plusRan.current = false;
                }}
              >
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className={cn(BOX_BUTTON, 'text-muted-foreground')}
                    aria-label={BOX.phone.plus}
                    title={BOX.phone.plus}
                    data-desk-plus=""
                  >
                    <Plus aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="start"
                  side="top"
                  aria-label={BOX.phone.plus}
                  className="min-w-56 max-w-[min(22rem,calc(100vw-1rem))]"
                  onCloseAutoFocus={(event) => {
                    // An entry done: back to the message, unless it opened a dialog, which has the
                    // focus. Closed without one: the button, as every menu.
                    if (!plusRan.current) return;
                    event.preventDefault();
                    const at = document.activeElement;
                    if (at === null || at === document.body) own.current?.focus();
                  }}
                >
                  <MenuEntries<PlusId>
                    entries={deskPlus}
                    run={(id) => {
                      plusRan.current = true;
                      runPlus(id);
                    }}
                    icons={PLUS_ICONS}
                  />
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {sessions && <PickButton label={sessions.words.pick} onPress={pressAt} />}
            {facts && <Facts {...facts} />}
            <span aria-hidden="true" className="pointer-events-none flex-1" />
            {jump && (
              <JumpToEnd onJump={jump} className={cn(BOX_BUTTON, 'shadow-none sm:hidden')} />
            )}
            {voice}
            {stopOnLine(row) && (
              <Button
                variant="outline"
                size="icon"
                className={BOX_BUTTON}
                aria-label={stopWord}
                title={`${stopWord}: ${stopHint}`}
                data-chat-interrupt=""
                onClick={stopHere}
              >
                <Square aria-hidden="true" className="size-3.5 fill-current" />
              </Button>
            )}
            {offer.now === 'ready' && (
              <Button
                variant="outline"
                className="h-8 shrink-0 gap-1.5 px-2 text-xs"
                title={`${BOX.sendNowHint} (${mac ? '⌥Enter' : 'Alt+Enter'})`}
                aria-keyshortcuts="Alt+Enter"
                data-send-now=""
                disabled={adding}
                onClick={sendNow}
              >
                <ChevronsUp aria-hidden="true" />
                <span className="@max-sm/box:sr-only">{BOX.sendNow}</span>
              </Button>
            )}
            {/* One place, as on a phone: Interrupt while Claude works and nothing is written, so
              nothing in the row moves as it starts; else Send (Send anyway while the cold confirm
              asks: the same button, the same size). */}
            {rightControl(row) === 'stop' ? (
              <Button
                size="icon"
                className={BOX_BUTTON}
                aria-label={stopWord}
                title={`${stopWord}: ${stopHint}`}
                data-chat-interrupt=""
                // The second click of a double click on Send is no Interrupt.
                onClick={(event) => {
                  if (event.detail < 2) stopHere();
                }}
              >
                <Square aria-hidden="true" className="size-3.5 fill-current" />
              </Button>
            ) : (
              <Button
                ref={box.cold === 'send' ? cold.sendRef : undefined}
                size="icon"
                className={BOX_BUTTON}
                aria-label={(box.cold === 'send' && cold.send?.label) || BOX.send}
                title={(box.cold === 'send' && cold.send?.title) || BOX.send}
                disabled={empty || adding || !sendable}
                onClick={send}
              >
                <ArrowUp aria-hidden="true" />
              </Button>
            )}
          </div>
        </div>
      )}
      {extra ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {keysLine}
          {/* Send anyway while the cold confirm asks before it: the same button. */}
          <Button
            ref={box.cold === 'extra' ? cold.sendRef : undefined}
            size="sm"
            variant="outline"
            className="h-7 max-w-full"
            aria-keyshortcuts="Alt+Enter"
            title={(box.cold === 'extra' && cold.send?.title) || extra.hint}
            disabled={extra.disabled || !text.trim()}
            onClick={sendExtra}
          >
            <span className="truncate">
              {(box.cold === 'extra' && cold.send?.label) || extra.label}
            </span>
          </Button>
        </div>
      ) : (
        keysLine
      )}
      {cold.strip}
      {box.attach && fileInput}
      {phone && plus.length > 0 && (
        <SheetMenu open={plusOpen} onOpenChange={setPlusOpen} label={BOX.phone.plus}>
          <SheetEntries<PlusId> entries={plus} run={runPlus} icons={PLUS_ICONS} />
        </SheetMenu>
      )}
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
