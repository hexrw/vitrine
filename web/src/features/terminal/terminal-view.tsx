// One hosted session's terminal in the page: xterm.js (Unicode 11 widths, links, the WebGL
// renderer with the DOM one as a fallback) on the terminal WebSocket. This module and xterm are
// their own chunk, fetched when a terminal first shows: every page draws it through
// late-terminal.tsx, and nothing else may import it by a plain import.
import '@xterm/xterm/css/xterm.css';
import './terminal.css';
import type { HostedSession, LiveWhere } from '@shared/types';
import { Link } from '@tanstack/react-router';
import { FitAddon } from '@xterm/addon-fit';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import { type ITheme, Terminal } from '@xterm/xterm';
import {
  AppWindow,
  Check,
  CircleAlert,
  Keyboard,
  Moon,
  PlugZap,
  RotateCw,
  ServerOff,
  Trash2,
} from 'lucide-react';
import {
  type ReactNode,
  type Ref,
  type RefObject,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { ApiError, hintsNow } from '@/api/client';
import { hostedApi, terminalToken, useHostedAction } from '@/api/hosted';
import { holdStream } from '@/api/page-shown';
import { Phrase } from '@/components/empty-state';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { ErrorDetails } from '@/features/errors/error-details';
import { errorView } from '@/features/errors/view';
import { useAppDrop } from '@/hooks/use-app-drop';
import { usePhoneLayout } from '@/hooks/use-phone';
import { readStored, writeStored } from '@/hooks/use-stored';
import { terminalTakesFocus } from '@/lib/attach-focus';
import { cleanSelection, type ScreenRow, shownText } from '@/lib/clean-copy';
import { shellWords } from '@/lib/drops';
import { ERRORS } from '@/lib/glossary-errors';
import { REMOTE } from '@/lib/glossary-remote';
import { COPY, KEY_ROW, LIFECYCLE, NO_CLAUDE, TERMINAL } from '@/lib/glossary-terminal';
import { endedLabel, startProblem } from '@/lib/hosted';
import { laterView } from '@/lib/later-view';
import { ctrlAfter, type RowEntry, rowKeyBytes, withCtrl } from '@/lib/phone-keys';
import type { CopyFormat } from '@/lib/reply-pieces';
import {
  type ExitInfo,
  type LinkState,
  type Probe,
  probeTerminal,
  TerminalConnection,
} from '@/lib/terminal-connection';
import { terminalKey } from '@/lib/terminal-keys';
import { sameSize, type TerminalSize, terminalUrl } from '@/lib/terminal-protocol';
import { holdsInput, mayClaimSize, type SizeAsk } from '@/lib/terminal-size';
import { cn } from '@/lib/utils';
import { elsewhereNote } from '@/lib/where-running';
import { isPairedDevice, openLink } from '../remote/caller';
import { onMac } from '../shortcuts/keys-view';
import { putOnClipboard } from './clipboard';
import { KeyRow } from './key-row';
import { fitHeard, offerFit, toggleFit, usePhoneFit } from './phone-fit-store';
import { contrastNow, useTerminalLook } from './terminal-look';
import type { AttachFocus } from './use-attach-focus';

const PALETTE: [keyof ITheme, string][] = [
  ['background', '--term-bg'],
  ['foreground', '--term-fg'],
  ['cursor', '--term-cursor'],
  ['cursorAccent', '--term-bg'],
  ['selectionBackground', '--term-selection'],
  ['scrollbarSliderBackground', '--term-scrollbar'],
  ['scrollbarSliderHoverBackground', '--term-scrollbar-hover'],
  ['scrollbarSliderActiveBackground', '--term-scrollbar-active'],
  ['black', '--term-black'],
  ['red', '--term-red'],
  ['green', '--term-green'],
  ['yellow', '--term-yellow'],
  ['blue', '--term-blue'],
  ['magenta', '--term-magenta'],
  ['cyan', '--term-cyan'],
  ['white', '--term-white'],
  ['brightBlack', '--term-bright-black'],
  ['brightRed', '--term-bright-red'],
  ['brightGreen', '--term-bright-green'],
  ['brightYellow', '--term-bright-yellow'],
  ['brightBlue', '--term-bright-blue'],
  ['brightMagenta', '--term-bright-magenta'],
  ['brightCyan', '--term-bright-cyan'],
  ['brightWhite', '--term-bright-white'],
];

/** Set once the note about a drag the program took has been shown in this browser. */
const DRAG_HINT = 'vitrine.terminal.dragHint';

/** The terminal's colours, read from the app's tokens (terminal.css) for the theme now on. */
function themeNow(): ITheme {
  const style = getComputedStyle(document.documentElement);
  const theme: Record<string, string> = {};
  for (const [key, token] of PALETTE) {
    const value = style.getPropertyValue(token).trim();
    if (value) theme[key] = value;
  }
  return theme as ITheme;
}

/** The WebGL renderer when the browser has one; on a lost context, back to the DOM renderer. */
function loadWebgl(term: Terminal): void {
  try {
    const webgl = new WebglAddon();
    webgl.onContextLoss(() => webgl.dispose());
    term.loadAddon(webgl);
  } catch {
    // No WebGL 2: xterm keeps its DOM renderer.
  }
}

/** How a selection copies: clean (what Claude wrote) or as the screen shows it. */
export type CopyMode = 'clean' | 'shown';

export interface CopyPrefs {
  /** What Cmd+C (Ctrl+C) and the browser's Copy give; Shift gives the other. */
  mode: CopyMode;
  /** A clean copy as Markdown or as plain text. */
  format: CopyFormat;
}

/** The selection as rows of the buffer (lib/clean-copy.ts); null when nothing is selected. */
function selectedRows(term: Terminal): ScreenRow[] | null {
  const range = term.getSelectionPosition();
  if (!range) return null;
  const buffer = term.buffer.active;
  const rows: ScreenRow[] = [];
  for (let y = range.start.y; y <= range.end.y; y++) {
    const line = buffer.getLine(y);
    if (!line) continue;
    const from = y === range.start.y ? range.start.x : 0;
    const to = y === range.end.y ? range.end.x : term.cols;
    rows.push({
      line: line.translateToString(false),
      start: line.translateToString(false, 0, from).length,
      end: line.translateToString(false, 0, to).length,
      wrapped: line.isWrapped,
    });
  }
  return rows.length > 0 ? rows : null;
}

/** What the REST API says about a session whose socket was refused. */
const probeSession = (id: string): Promise<Probe> =>
  probeTerminal(id, {
    list: () => hostedApi<{ sessions: HostedSession[]; daemon: boolean }>(''),
    terminal: () => hostedApi<unknown>(`/${encodeURIComponent(id)}/terminal`),
    refused: (error) => (error instanceof ApiError && error.status === 403 ? error.message : null),
  });

export interface TerminalViewHandle {
  focus(): void;
  /** The person asked for the terminal: it takes the focus now, or once it has attached. */
  ask(): void;
  /** Draws the session at this box's size (as "Fit to this window"), once the layout settled. */
  fit(): void;
  hasSelection(): boolean;
  /** Copies the selection (by default as the owner chose); false when nothing is selected. */
  copySelection(mode?: CopyMode): Promise<boolean>;
  /** A short note over the terminal: what was copied, or that the browser refused. */
  say(text: string, error?: boolean): void;
}

export interface TerminalViewProps {
  sessionId: string;
  /** Focus the terminal once it is attached, unless the person has gone elsewhere meanwhile. */
  autoFocus?: boolean;
  /**
   * Kept under the Chat view: it draws the session at the size it has and never says one
   * (lib/terminal-size.ts). Null while the page does not know yet which view it shows: it attaches
   * once it does.
   */
  hidden?: boolean | null;
  /** The session as the terminal last heard of it (attached, state). */
  onSession?: (session: HostedSession) => void;
  /** Ctrl+\ was pressed in the terminal: the page takes the keys back. */
  onLeave?: () => void;
  onFocusChange?: (focused: boolean) => void;
  /**
   * Its Claude session runs outside Vitrine (HostedSession.liveElsewhere, which only the list
   * knows): the notice of a session that does not run here says to close that one first.
   */
  elsewhere?: boolean;
  /** With elsewhere: where that one runs (HostedSession.liveWhere, also only the list's). */
  where?: LiveWhere | null;
  /** The latest replies' Markdown, newest first: a clean copy finds a selection's words in them. */
  replies?: () => readonly string[];
  /** How a selection copies (CopyPrefs); clean as Markdown when not given. */
  copyPrefs?: () => CopyPrefs;
  /** A copy key pressed in the terminal: Mod+Shift+L (the last reply) or Mod+Shift+X (the panel). */
  onCopyKey?: (what: 'reply' | 'pieces') => void;
  /**
   * Why it sleeps and since when, as the list says it (terminal-list.ts, sleepFacts): "Slept
   * after 6 h idle", "3h ago". How it ended, from the record, when not given.
   */
  asleep?: { words: string; when: string | null } | null;
  /**
   * Archived: the bar offers Bring back instead of Wake, since showing an archived session starts
   * nothing (docs/sessions.md, "A: waking on open"); null when it is not archived.
   */
  bringBack?: (() => void) | null;
  /** A tab opened on it from outside Vitrine, which wakes nothing: said under why it sleeps. */
  leftAsleep?: boolean;
  className?: string;
  ref?: Ref<TerminalViewHandle>;
}

/** What late-terminal.tsx kept from the moment the terminal was wanted, before this code was here. */
export interface TerminalSince {
  /** The screen's own box. */
  screenRef: RefObject<HTMLDivElement | null>;
  /** What had the focus then, and what the person did since. */
  focus: AttachFocus;
  /** The person asked for the terminal and it has not had the focus yet. */
  askedRef: RefObject<boolean>;
}

/**
 * The terminal, its connection and its states: connecting, reconnecting (the last screen stays),
 * exited (Resume), sleeping (Wake), running elsewhere (close it there first: no Wake, which the
 * daemon would refuse), never run here (no screen yet; one notice when it also runs elsewhere),
 * no daemon, removed. One session at a time; switching `sessionId` keeps the terminal and
 * connects again. A session with no screen does not take the keys.
 */
export function TerminalView({
  sessionId,
  autoFocus = false,
  hidden = false,
  onSession,
  onLeave,
  onFocusChange,
  elsewhere = false,
  where = null,
  replies,
  copyPrefs,
  onCopyKey,
  asleep = null,
  bringBack = null,
  leftAsleep = false,
  className,
  ref,
  since,
}: TerminalViewProps & { since: TerminalSince }) {
  const { screenRef, focus: attachFocus, askedRef } = since;
  /** Attached, with a screen to type in. */
  const typeable = useRef(false);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const connRef = useRef<TerminalConnection | null>(null);
  const focusedRef = useRef(false);
  /**
   * The keys came with the person asking for the terminal, not with a press in it: the first key
   * or press tells this window's size, so a look from another window leaves the session at its own.
   */
  const sizeWaits = useRef(false);
  const callbacks = useRef({
    onSession,
    onLeave,
    onFocusChange,
    autoFocus,
    hidden,
    replies,
    copyPrefs,
    onCopyKey,
  });
  useEffect(() => {
    callbacks.current = {
      onSession,
      onLeave,
      onFocusChange,
      autoFocus,
      hidden,
      replies,
      copyPrefs,
      onCopyKey,
    };
  });

  const [link, setLink] = useState<{ state: LinkState; detail: string | null }>({
    state: 'connecting',
    detail: null,
  });
  const [session, setSession] = useState<HostedSession | null>(null);
  const [exit, setExit] = useState<ExitInfo | null>(null);
  const [painted, setPainted] = useState(false);
  const [shown, setShown] = useState<TerminalSize | null>(null);
  const [fits, setFits] = useState(true);
  const [notice, setNotice] = useState<{
    text: string;
    error: boolean;
    at: number;
    hint?: boolean;
  } | null>(null);
  const action = useHostedAction();
  // On a phone (docs/web.md, "On a phone"): the key row under the terminal with its sticky Ctrl,
  // a tap that brings the keyboard up, the last lines kept in view, and Fit to this phone on a
  // paired device (phone-fit-store.ts).
  const phone = usePhoneLayout();
  const phoneRef = useRef(phone);
  useEffect(() => {
    phoneRef.current = phone;
  });
  const [ctrl, setCtrlShown] = useState(false);
  const ctrlRef = useRef(false);
  const setCtrl = (on: boolean) => {
    ctrlRef.current = on;
    setCtrlShown(on);
  };
  const fit = usePhoneFit(sessionId);
  /** The box scrolled to its end: on a phone it stays there as the box gets shorter. */
  const stickRef = useRef(true);
  const keepBottom = () => {
    const screen = screenRef.current;
    if (screen && phoneRef.current && stickRef.current) screen.scrollTop = screen.scrollHeight;
  };

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(
      () => setNotice(null),
      notice.error || notice.hint ? 5000 : 2400,
    );
    return () => window.clearTimeout(timer);
  }, [notice]);

  const say = (text: string, error = false) => setNotice({ text, error, at: Date.now() });

  /** What copying the selection gives in `mode`, and the note that says so. */
  const selectionCopy = (mode: CopyMode): { text: string; note: string } | null => {
    const term = termRef.current;
    const rows = term ? selectedRows(term) : null;
    if (!term || !rows) return null;
    if (mode === 'shown') return { text: shownText(rows), note: COPY.copiedShown };
    const prefs = callbacks.current.copyPrefs?.();
    const sources = callbacks.current.replies?.() ?? [];
    const clean = cleanSelection(rows, term.cols, sources, prefs?.format ?? 'markdown');
    return {
      text: clean.text,
      note: clean.how === 'source' ? COPY.copiedSource : COPY.copiedClean,
    };
  };

  const copySelection = async (mode?: CopyMode): Promise<boolean> => {
    const got = selectionCopy(mode ?? callbacks.current.copyPrefs?.().mode ?? 'clean');
    if (!got) return false;
    const ok = await putOnClipboard(got.text);
    say(ok ? got.note : COPY.refused, !ok);
    return ok;
  };

  /** The size this viewer's box holds; null while it cannot be measured (hidden). */
  const fitSize = (): TerminalSize | null => {
    const dims = fitRef.current?.proposeDimensions();
    if (!dims || !Number.isFinite(dims.cols) || !Number.isFinite(dims.rows)) return null;
    if (dims.cols < 2 || dims.rows < 1) return null;
    return { cols: dims.cols, rows: dims.rows };
  };

  /** Whether this view may say its size now: asked before every size it sends. */
  const mayClaim = (ask: SizeAsk) =>
    mayClaimSize(
      {
        hidden: callbacks.current.hidden !== false,
        device: isPairedDevice(),
        focused: focusedRef.current && !sizeWaits.current,
        told: (connRef.current?.told ?? null) !== null,
      },
      ask,
    );

  /** Whether the terminal is drawn at this box's size; asks for it when this view may. */
  const checkSize = (ask: SizeAsk) => {
    const conn = connRef.current;
    const want = fitSize();
    const have = conn?.size ?? null;
    // Attached under the chat, it told no size: told now even when the terminal has it already, so
    // that typing here brings it back, as after an attach with it.
    const news = !sameSize(want, have) || (conn?.told ?? null) === null;
    // Asked for: it fits once the server says the new size (no pill in between).
    const asked = want && news && mayClaim(ask) && conn?.resize(want) === true;
    setFits(asked || !want || !have || sameSize(want, have));
  };

  // A change of font or size measures the box again, as a resize does.
  const look = useTerminalLook(termRef, () => requestAnimationFrame(() => checkSize('box')));

  // biome-ignore lint/correctness/useExhaustiveDependencies: checkSize reads refs only
  useImperativeHandle(
    ref,
    () => ({
      focus: () => termRef.current?.focus(),
      ask: () => {
        askedRef.current = true;
        attachFocus.anew();
        if (typeable.current) takeFocus();
      },
      fit: () => requestAnimationFrame(() => checkSize('pressed')),
      hasSelection: () => termRef.current?.hasSelection() ?? false,
      copySelection,
      say,
    }),
    [],
  );

  /** The focus comes here, by the rule of lib/attach-focus.ts. */
  const takeFocus = () => {
    const takes = terminalTakesFocus({
      asked: askedRef.current,
      opens: callbacks.current.autoFocus === true,
      held: attachFocus.held(),
    });
    sizeWaits.current = takes && askedRef.current;
    askedRef.current = false;
    if (takes) termRef.current?.focus();
  };

  // The terminal itself: made once, kept while the page shows it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: made once; checkSize reads refs only
  useEffect(() => {
    const screen = screenRef.current;
    if (!screen) return;
    const mac = onMac();
    const term = new Terminal({
      allowProposedApi: true,
      // The owner's font, size, cursor and scrollback (Settings, Terminal; terminal-look.ts).
      ...look.current,
      // Claude Code's own colours stay readable on either background.
      minimumContrastRatio: contrastNow(),
      theme: themeNow(),
      rescaleOverlappingGlyphs: true,
      // Claude Code's fullscreen renderer takes the mouse: Option-drag still selects here (and
      // Shift-drag, below).
      macOptionClickForcesSelection: true,
      // An Option-click would type arrow keys to move a shell's cursor; Claude Code reads them
      // as its own keys (Up goes back in its history).
      altClickMovesCursor: false,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = '11';
    term.loadAddon(
      new WebLinksAddon((event, uri) => {
        event.preventDefault();
        if (!openLink(uri)) say(REMOTE.linkOnMac, true);
      }),
    );
    term.open(screen);
    loadWebgl(term);
    termRef.current = term;
    fitRef.current = fit;

    term.attachCustomKeyEventHandler((event) => {
      if (event.type !== 'keydown') return true;
      const key = event.key.toLowerCase();
      // The one way out: Ctrl+\ (as `vitrine session attach` detaches).
      if (
        event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        (event.code === 'Backslash' || event.key === '\\')
      ) {
        event.preventDefault();
        callbacks.current.onLeave?.();
        return false;
      }
      const mod = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      // Copy: ⌘C on a Mac, Ctrl+C elsewhere, while something is selected (else Ctrl+C is ^C):
      // clean or as shown, as the owner chose; with Shift, the other way.
      if (mod && !event.altKey && key === 'c' && term.hasSelection()) {
        event.preventDefault();
        const usual = callbacks.current.copyPrefs?.().mode ?? 'clean';
        const other: CopyMode = usual === 'clean' ? 'shown' : 'clean';
        void copySelection(event.shiftKey ? other : usual).then(() => term.clearSelection());
        return false;
      }
      // The last reply (L) and the Copy panel (X), with Shift: keys Claude Code does not read.
      if (mod && event.shiftKey && !event.altKey && (key === 'l' || key === 'x')) {
        event.preventDefault();
        callbacks.current.onCopyKey?.(key === 'l' ? 'reply' : 'pieces');
        return false;
      }
      // Paste: ⌘V on a Mac, Ctrl+Shift+V elsewhere; the browser's paste reaches the terminal.
      if (key === 'v' && (mac ? event.metaKey : event.ctrlKey && event.shiftKey)) return false;
      // Keys xterm would send as another key or not at all (Shift+Enter, Ctrl+Enter, Ctrl+-,
      // ⌘⌫), and Ctrl+Z, which is held back (lib/terminal-keys.ts).
      const instead = terminalKey(event, mac);
      if (instead) {
        event.preventDefault();
        if ('send' in instead) term.input(instead.send);
        else say(TERMINAL.suspendHeld, true);
        return false;
      }
      // Every other ⌘ key belongs to the browser and the app (⌘K the palette, ⌘B the sidebar).
      if (mac && event.metaKey) return false;
      return true;
    });
    // While the terminal has focus, its keys are Claude Code's: the app's shortcuts never see them.
    const keepKeys = (event: KeyboardEvent) => {
      if (mac && event.metaKey) return;
      event.stopPropagation();
    };
    screen.addEventListener('keydown', keepKeys);
    // A program that takes the mouse (Claude Code's fullscreen view) gets every plain click and
    // drag. A modifier keeps a drag for the terminal's own selection: Shift, and on a Mac xterm
    // takes only Option, so a Shift press goes on as one with Option too. The first plain drag the
    // program takes, a note says so, once per browser.
    const xtermMac = ['Macintosh', 'MacIntel', 'MacPPC', 'Mac68K'].includes(navigator.platform);
    const forced = new WeakSet<Event>();
    const onMouseDown = (event: MouseEvent) => {
      if (forced.has(event) || event.button !== 0) return;
      if (term.modes.mouseTrackingMode === 'none') return;
      if (xtermMac && event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
        event.stopPropagation();
        event.preventDefault();
        const withOption = new MouseEvent('mousedown', {
          bubbles: true,
          cancelable: true,
          composed: true,
          view: window,
          detail: event.detail,
          screenX: event.screenX,
          screenY: event.screenY,
          clientX: event.clientX,
          clientY: event.clientY,
          button: event.button,
          buttons: event.buttons,
          shiftKey: true,
          altKey: true,
        });
        forced.add(withOption);
        event.target?.dispatchEvent(withOption);
        return;
      }
      if (event.shiftKey || (xtermMac && event.altKey) || readStored(DRAG_HINT) === '1') return;
      const from = { x: event.clientX, y: event.clientY };
      const onUp = (up: MouseEvent) => {
        window.removeEventListener('mouseup', onUp, true);
        if (Math.hypot(up.clientX - from.x, up.clientY - from.y) < 4) return;
        writeStored(DRAG_HINT, '1');
        say(TERMINAL.dragTaken(xtermMac));
      };
      window.addEventListener('mouseup', onUp, true);
    };
    screen.addEventListener('mousedown', onMouseDown, true);
    // The browser's own Copy (its menu, the context menu): the selection as the owner chose.
    const onCopy = (event: ClipboardEvent) => {
      if (!term.hasSelection() || !event.clipboardData) return;
      const got = selectionCopy(callbacks.current.copyPrefs?.().mode ?? 'clean');
      if (!got) return;
      event.clipboardData.setData('text/plain', got.text);
      event.preventDefault();
      event.stopPropagation();
      say(got.note);
    };
    screen.addEventListener('copy', onCopy, true);

    const textarea = term.textarea;
    // Tab into the terminal, and Tab no longer leaves it: said where a keyboard user looks, over
    // the terminal they just entered, and to a screen reader on its input.
    textarea?.setAttribute('aria-description', TERMINAL.keysHint);
    let tabAt = 0;
    const onTab = (event: KeyboardEvent) => {
      if (event.key === 'Tab') tabAt = event.timeStamp;
    };
    document.addEventListener('keydown', onTab, true);
    const onFocus = (event: FocusEvent) => {
      focusedRef.current = true;
      callbacks.current.onFocusChange?.(true);
      checkSize(sizeWaits.current ? 'box' : 'focus');
      if (tabAt > 0 && event.timeStamp - tabAt < 1000) {
        tabAt = 0;
        setNotice({ text: TERMINAL.keysHint, error: false, at: Date.now(), hint: true });
      }
    };
    const usedHere = () => {
      if (!sizeWaits.current) return;
      sizeWaits.current = false;
      checkSize('focus');
    };
    const typed = term.onKey(usedHere);
    screen.addEventListener('pointerdown', usedHere, true);
    const onBlur = () => {
      focusedRef.current = false;
      callbacks.current.onFocusChange?.(false);
    };
    textarea?.addEventListener('focus', onFocus);
    textarea?.addEventListener('blur', onBlur);

    // Under the chat nobody types here: what comes is xterm's own answers to the program.
    const held = () => {
      const conn = connRef.current;
      return holdsInput(callbacks.current.hidden !== false, conn?.told ?? null, conn?.size ?? null);
    };
    const data = term.onData((d) => {
      if (held()) return;
      // The key row's sticky Ctrl: the next key typed goes with it (lib/phone-keys.ts). A mouse
      // report (a tap while the program takes the mouse) passes and leaves it on.
      if (ctrlRef.current && !d.startsWith('\x1b[<') && !d.startsWith('\x1b[M')) {
        setCtrl(false);
        const got = withCtrl(d);
        if ('send' in got) connRef.current?.input(got.send);
        else say(TERMINAL.suspendHeld, true);
        return;
      }
      connRef.current?.input(d);
    });
    const binary = term.onBinary((d) => {
      if (!held()) connRef.current?.binary(d);
    });

    // A phone: a tap on the terminal takes the focus, which brings the keyboard up; the box keeps
    // its end in view as the keyboard makes it shorter, unless it was scrolled up.
    const onTap = () => {
      if (phoneRef.current) term.focus();
    };
    const onScroll = () => {
      stickRef.current = screen.scrollHeight - screen.scrollTop - screen.clientHeight < 24;
    };
    screen.addEventListener('click', onTap);
    screen.addEventListener('scroll', onScroll, { passive: true });

    // The box changed: its size is asked for only while this viewer is the one typing.
    let timer = 0;
    const observer = new ResizeObserver(() => {
      keepBottom();
      window.clearTimeout(timer);
      timer = window.setTimeout(() => checkSize('box'), 120);
    });
    observer.observe(screen);

    // The app's theme, the accent or the terminal's colours (Settings) switched: so do its colours.
    const themes = new MutationObserver(() => {
      term.options.theme = themeNow();
      term.options.minimumContrastRatio = contrastNow();
    });
    themes.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-term-theme', 'data-accent'],
    });

    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
      themes.disconnect();
      data.dispose();
      binary.dispose();
      textarea?.removeEventListener('focus', onFocus);
      textarea?.removeEventListener('blur', onBlur);
      typed.dispose();
      screen.removeEventListener('pointerdown', usedHere, true);
      document.removeEventListener('keydown', onTab, true);
      screen.removeEventListener('keydown', keepKeys);
      screen.removeEventListener('mousedown', onMouseDown, true);
      screen.removeEventListener('copy', onCopy, true);
      screen.removeEventListener('click', onTap);
      screen.removeEventListener('scroll', onScroll);
      termRef.current = null;
      fitRef.current = null;
      term.dispose();
    };
  }, []);

  // The connection: one per session shown, once the page knows which view it shows.
  const viewKnown = hidden !== null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: one connection per session; the rest are refs
  useEffect(() => {
    const term = termRef.current;
    if (!term || !viewKnown) return;
    let attachedOnce = false;
    sizeWaits.current = false;
    typeable.current = false;
    term.reset();
    setPainted(false);
    setSession(null);
    setExit(null);
    setCtrl(false);
    stickRef.current = true;
    setLink({ state: 'connecting', detail: null });
    const conn = new TerminalConnection(
      {
        link: (state, detail) => setLink({ state, detail }),
        attached: (s) => {
          setSession(s);
          setExit(null);
          callbacks.current.onSession?.(s);
          // Once per session shown: coming back after a drop leaves the focus where it is, and
          // so does a person who has gone to another control since. One that never ran here has
          // no screen to type in.
          typeable.current = s.state === 'running' || s.startedAt !== null;
          if (typeable.current && !attachedOnce) takeFocus();
          attachedOnce = true;
        },
        size: (size) => {
          if (term.cols !== size.cols || term.rows !== size.rows) term.resize(size.cols, size.rows);
          setShown(size);
          checkSize('heard');
        },
        output: (bytes) => term.write(bytes),
        snapshot: (bytes, size) => {
          term.reset();
          if (size && (term.cols !== size.cols || term.rows !== size.rows)) {
            term.resize(size.cols, size.rows);
          }
          term.write(bytes, () => {
            setPainted(true);
            keepBottom();
          });
        },
        state: (s) => {
          setSession(s);
          if (s.state === 'running') setExit(null);
          callbacks.current.onSession?.(s);
        },
        exit: (info) => setExit(info),
        fitted: (fitted) => fitHeard(sessionId, { t: 'server', fitted }),
      },
      {
        token: (fresh) => terminalToken(fresh),
        url: (token, size) => terminalUrl(window.location, sessionId, token, size, hintsNow()),
        socket: (url) => new WebSocket(url),
        size: () => (mayClaim(attachedOnce ? 'again' : 'attach') ? fitSize() : null),
        probe: () => probeSession(sessionId),
        setTimer: (fn, ms) => window.setTimeout(fn, ms),
        clearTimer: (handle) => window.clearTimeout(handle as number),
        holdSize: isPairedDevice(),
      },
    );
    connRef.current = conn;
    // Fit to this phone, on a paired device: the phone's columns and rows as this box holds them.
    const unoffer = isPairedDevice()
      ? offerFit(sessionId, (want) => {
          if (!want) return conn.fit(null);
          const size = mayClaim('phone') ? fitSize() : null;
          return size !== null && conn.fit(size);
        })
      : null;
    conn.start();
    // A remote client's page lets the socket go while hidden and attaches again, with a fresh
    // snapshot, as it shows (api/page-shown.ts).
    const release = holdStream({ close: () => conn.pause(), open: () => conn.resume() });
    return () => {
      unoffer?.();
      release();
      conn.close();
      if (connRef.current === conn) connRef.current = null;
    };
  }, [sessionId, viewKnown]);

  /** A key of the phone's key row or its sheet: the bytes the desk's key sends. */
  const sendKey = (entry: RowEntry) => {
    const term = termRef.current;
    if (!term) return;
    const got = rowKeyBytes(entry, ctrlRef.current, term.modes.applicationCursorKeysMode);
    setCtrl(ctrlAfter(ctrlRef.current, 'sent'));
    if (!got) return;
    if ('send' in got) term.input(got.send);
    else say(TERMINAL.suspendHeld, true);
  };

  /** Paste from the key row's sheet: read in the tap, pasted as the desk's paste is. */
  const pasteKey = () => {
    setCtrl(false);
    const term = termRef.current;
    const read = navigator.clipboard?.readText?.();
    if (!term || !read) {
      say(KEY_ROW.pasteRefused, true);
      return;
    }
    read.then(
      (text) => (text ? term.paste(text) : say(KEY_ROW.pasteRefused, true)),
      () => say(KEY_ROW.pasteRefused, true),
    );
  };

  // Files dropped on the terminal in the desktop app, which knows their paths: as a paste, so that
  // nothing runs by itself.
  useAppDrop(screenRef, (files) => {
    const words = shellWords(files);
    if (!words) {
      say(TERMINAL.dropRefused, true);
      return;
    }
    termRef.current?.paste(words);
    termRef.current?.focus();
  });

  const run = (what: 'wake' | 'stop') => {
    action.reset();
    action.mutate(
      { id: sessionId, action: what },
      {
        onSuccess: (s) => {
          // The socket may have said by now that what this answer calls running has ended.
          setSession((known) => laterView(known, s));
          if (s.state === 'running') termRef.current?.focus();
        },
      },
    );
  };

  const ended = session && session.state !== 'running' ? session : null;
  const problem = ended && startProblem(ended);
  const dim = link.state === 'daemon-down' || link.state === 'removed' || link.state === 'failed';
  // However it stopped, it sleeps: Wake resumes it.
  const wakeLabel = TERMINAL.wake;
  // A wake waits its turn in the daemon's queue, or starts.
  const waking =
    ended && ended.wakeAhead !== null && ended.wakeAhead !== undefined
      ? LIFECYCLE.wakingAhead(ended.wakeAhead)
      : null;
  // It ended at once for want of a claude command: that is what there is to say.
  const cause = problem && !waking && !elsewhere;
  // Brought over (from herdr) and never started here: nothing was ever drawn to show.
  const neverRan = ended !== null && ended.startedAt === null;

  return (
    <div
      className={cn('relative isolate flex min-h-0 flex-1 flex-col bg-(--term-bg)', className)}
      data-terminal=""
      data-link={link.state}
    >
      <div className="relative min-h-0 flex-1">
        <div ref={screenRef} className="terminal-screen" data-dim={dim} />

        {!painted && link.state === 'connecting' && (
          <Overlay>
            <p className="flex items-center gap-2 text-muted-foreground" role="status">
              <Spinner /> {TERMINAL.connecting}
            </p>
          </Overlay>
        )}

        {link.state === 'reconnecting' && (
          <p
            role="status"
            className="absolute top-2 right-2 z-10 flex items-center gap-2 rounded-md border bg-popover px-2.5 py-1 text-xs shadow-md"
          >
            <Spinner className="size-3.5" /> {TERMINAL.reconnecting}
          </p>
        )}

        {link.state === 'daemon-down' && (
          <Overlay>
            <StateCard icon={ServerOff} title={TERMINAL.daemonTitle}>
              <p>
                {TERMINAL.daemonBody} <Phrase>{TERMINAL.daemonCommand}</Phrase>.{' '}
                {TERMINAL.daemonAfter}
              </p>
            </StateCard>
          </Overlay>
        )}

        {link.state === 'removed' && (
          <Overlay>
            <StateCard
              icon={Trash2}
              title={TERMINAL.removedTitle}
              action={
                <Button asChild variant="outline" size="sm">
                  <Link to="/sessions/{-$id}" params={{ id: undefined }}>
                    {TERMINAL.back}
                  </Link>
                </Button>
              }
            >
              <p>{TERMINAL.removedBody}</p>
            </StateCard>
          </Overlay>
        )}

        {link.state === 'failed' && (
          <Overlay>
            <StateCard
              icon={PlugZap}
              title={TERMINAL.failedTitle}
              action={
                <Button variant="outline" size="sm" onClick={() => connRef.current?.retry()}>
                  <RotateCw aria-hidden="true" /> {TERMINAL.retry}
                </Button>
              }
            >
              <p>{link.detail}</p>
              <ErrorDetails
                view={errorView(link.detail ?? TERMINAL.failedTitle, {
                  surface: 'part',
                  name: ERRORS.parts.terminal,
                })}
                className="mt-3 text-left"
              />
            </StateCard>
          </Overlay>
        )}

        {neverRan && link.state === 'live' && (
          <Overlay>
            {elsewhere ? (
              // What to do first, once: the bar below has nothing to add.
              <StateCard icon={AppWindow} title={TERMINAL.elsewhereTitle}>
                <p>{elsewhereNote(ended, where)}</p>
                {ended.origin === 'herdr' && (
                  <p className="text-muted-foreground text-xs">{TERMINAL.importedFromHerdr}</p>
                )}
              </StateCard>
            ) : (
              <StateCard icon={Moon} title={TERMINAL.neverRanTitle}>
                <p>{TERMINAL.neverRan(wakeLabel)}</p>
              </StateCard>
            )}
          </Overlay>
        )}

        {notice && (
          <p
            key={notice.at}
            role={notice.error ? 'alert' : 'status'}
            data-copy-note=""
            className="pointer-events-none absolute bottom-2 left-2 z-10 flex max-w-[calc(100%-1rem)] items-center gap-1.5 rounded-md border bg-popover px-2.5 py-1 text-xs shadow-md"
          >
            {notice.error ? (
              <CircleAlert aria-hidden="true" className="size-3.5 shrink-0 text-destructive" />
            ) : notice.hint ? (
              <Keyboard aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
            ) : (
              <Check aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
            )}
            <span className="truncate">{notice.text}</span>
          </p>
        )}

        {/* A paired device never sizes the terminal this way: Fit to this phone is its way. */}
        {link.state === 'live' && !fits && shown && !isPairedDevice() && (
          <button
            type="button"
            onClick={() => {
              checkSize('pressed');
              termRef.current?.focus();
            }}
            className="absolute right-2 bottom-2 z-10 rounded-md border bg-popover px-2.5 py-1 text-muted-foreground text-xs shadow-md outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
          >
            {TERMINAL.shownAt(shown.cols, shown.rows)} · {TERMINAL.fitHere}
          </button>
        )}
      </div>

      {phone && session?.state === 'running' && (
        <KeyRow
          ctrl={ctrl}
          onKey={sendKey}
          onCtrl={() => setCtrl(ctrlAfter(ctrlRef.current, 'tap'))}
          onPaste={pasteKey}
          fit={fit}
          onFit={() => toggleFit(sessionId)}
        />
      )}

      {ended &&
        !(neverRan && elsewhere) &&
        (link.state === 'live' || link.state === 'reconnecting') && (
          <div
            role="status"
            data-ended-bar=""
            // A card under the last screen, clear of the pane's edges: only a session that does not
            // run has it, so no running one is resized by it.
            className="mx-2 mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-(--card-radius) border border-card-edge bg-(--card-nested) py-2 pr-2 pl-3.5"
          >
            {waking ? (
              <Spinner className="size-4 text-muted-foreground" />
            ) : (
              !elsewhere && <Moon aria-hidden="true" className="size-4 text-muted-foreground" />
            )}
            <p
              data-ended-note=""
              className={cn('min-w-0 flex-1 text-sm', elsewhere && 'font-semibold')}
            >
              {cause ? (
                // No Claude Code to run: the cause and the way out, not what waking would do.
                <span data-start-problem="">
                  {NO_CLAUDE.cause}{' '}
                  <Link
                    to="/guide"
                    search={{ page: NO_CLAUDE.page }}
                    title={NO_CLAUDE.how}
                    data-touch=""
                    className="whitespace-nowrap text-link"
                  >
                    {NO_CLAUDE.link}
                  </Link>
                </span>
              ) : (
                (waking ?? endedNote(ended, exit, elsewhere, neverRan, asleep, where, !!bringBack))
              )}
              {leftAsleep && !waking && !elsewhere && (
                <span className="block text-muted-foreground text-xs" data-left-asleep="">
                  {TERMINAL.leftAsleep}
                </span>
              )}
            </p>
            {(action.error || ended.wakeError) && (
              <p className="basis-full text-destructive text-sm sm:order-last">
                {action.error?.message ??
                  (ended.wakeError ? LIFECYCLE.wakeFailed(ended.wakeError) : null)}
              </p>
            )}
            {/* Running elsewhere, the next step is closing it there; the daemon refuses a wake.
                A wake already asked for waits its turn. */}
            {!elsewhere && !waking && bringBack && (
              <Button
                size="sm"
                onClick={bringBack}
                className="pointer-coarse:h-11"
                data-bring-back=""
              >
                {LIFECYCLE.bringBack}
              </Button>
            )}
            {!elsewhere && !waking && !bringBack && (
              <Button
                size="sm"
                // It fails again until Claude Code is installed: offered, not the thing to press.
                variant={cause ? 'outline' : 'default'}
                disabled={action.isPending}
                onClick={() => run('wake')}
                className="pointer-coarse:h-11"
              >
                {action.isPending && <Spinner />}
                {wakeLabel}
              </Button>
            )}
          </div>
        )}
    </div>
  );
}

/** What the bar under a session that does not run here says. */
function endedNote(
  session: HostedSession,
  exit: ExitInfo | null,
  elsewhere: boolean,
  neverRan: boolean,
  asleep: { words: string; when: string | null } | null,
  where: LiveWhere | null,
  archived = false,
): string {
  if (elsewhere) return elsewhereNote(session, where);
  // Never run here: the empty screen above says why; the bar only names the state.
  if (neverRan) return TERMINAL.sleeping;
  // Why it sleeps (a rule, archiving, the owner, a restart, Claude exiting) and since when.
  if (asleep) {
    return (archived ? TERMINAL.archivedSince : TERMINAL.sleepingSince)(asleep.words, asleep.when);
  }
  return TERMINAL.sleepingSince(
    session.state === 'exited' ? exitLabel(session, exit) : TERMINAL.sleeping,
    null,
  );
}

/** How the last process ended, from the exit message when it came, else from the record. */
function exitLabel(session: HostedSession, exit: ExitInfo | null): string {
  if (!exit || session.exitReason === 'untrusted') return endedLabel(session);
  if (exit.stopped) return LIFECYCLE.stoppedByYou;
  if (exit.signal) return TERMINAL.crashed(null);
  return exit.code === 0 ? TERMINAL.exited : TERMINAL.crashed(exit.code);
}

function Overlay({ children }: { children: ReactNode }) {
  return (
    <div className="absolute inset-0 z-10 grid place-items-center overflow-auto p-4">
      {children}
    </div>
  );
}

function StateCard({
  icon: Icon,
  title,
  action,
  children,
}: {
  icon: typeof Moon;
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      role="status"
      className="grid max-w-sm justify-items-center gap-2 rounded-(--card-radius) border bg-popover p-6 text-center text-sm shadow-(--lift-shadow)"
    >
      <Icon aria-hidden="true" className="size-6 text-muted-foreground" />
      <p className="font-semibold text-base">{title}</p>
      <div className="text-muted-foreground">{children}</div>
      {action && <div className="pt-1">{action}</div>}
    </div>
  );
}
