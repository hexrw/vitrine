// Speaking into a text box (docs/chat.md, "Speaking a prompt"): what one run does from the press
// of the microphone button to its end, without the DOM. The browser's recogniser is behind
// `Engine` (hooks/use-speech.ts); the box is read and written through `SpeechDeps`.
//
// The recogniser runs only where the browser says it recognises the language ON THIS DEVICE; a
// browser that would send the audio to its maker, or cannot say, counts as unsupported unless the
// setting allows it. Nothing is recorded or kept, and nothing is sent: what was said is text in the
// box, for the person to read first.
import type { VoiceInput } from '@shared/types';

// ---------------------------------------------------------------- the text in the box

export interface BoxNow {
  text: string;
  /** The selection; both ends are the caret when nothing is selected. */
  start: number;
  end: number;
}

/** One phrase this run put into the box, where it stands now, and the selection it replaced. */
export interface Piece {
  at: number;
  text: string;
  replaced: string;
}

const NO_SPACE_AFTER = /[\s([{“‘„«/@#]$/;
const NO_SPACE_BEFORE = /^[\s.,;:!?…)\]}”’»%]/;

/** What was said with the spaces it needs between `before` and `after`; '' for nothing said. */
export function spaced(before: string, said: string, after: string): string {
  const words = said.trim();
  if (!words) return '';
  const lead = before === '' || NO_SPACE_AFTER.test(before) || NO_SPACE_BEFORE.test(words);
  const trail = after === '' || NO_SPACE_BEFORE.test(after);
  return `${lead ? '' : ' '}${words}${trail ? '' : ' '}`;
}

/** What was said put in at the caret, over what is selected; null for nothing said. */
export function insertSpoken(
  box: BoxNow,
  said: string,
): { text: string; caret: number; piece: Piece } | null {
  const before = box.text.slice(0, box.start);
  const after = box.text.slice(box.end);
  const words = spaced(before, said, after);
  if (!words) return null;
  return {
    text: before + words + after,
    caret: before.length + words.length,
    piece: { at: box.start, text: words, replaced: box.text.slice(box.start, box.end) },
  };
}

/**
 * The pieces after the text changed from `before` to `after` (the person typed): those behind the
 * change move with it; one the change reached into is the person's text now and is let go.
 */
export function movedPieces(
  pieces: readonly Piece[],
  before: string,
  after: string,
): readonly Piece[] {
  if (before === after || pieces.length === 0) return pieces;
  const shorter = Math.min(before.length, after.length);
  let at = 0;
  while (at < shorter && before[at] === after[at]) at++;
  let tail = 0;
  while (
    tail < shorter - at &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]
  ) {
    tail++;
  }
  const end = before.length - tail;
  const by = after.length - before.length;
  const out: Piece[] = [];
  for (const piece of pieces) {
    if (piece.at + piece.text.length <= at) out.push(piece);
    else if (piece.at >= end) out.push({ ...piece, at: piece.at + by });
  }
  return out;
}

/** The text without what this run put in, and the caret where the first of it stood. */
export function withoutPieces(
  text: string,
  pieces: readonly Piece[],
): { text: string; caret: number } | null {
  let out = text;
  let caret: number | null = null;
  for (const piece of [...pieces].sort((a, b) => b.at - a.at)) {
    if (out.slice(piece.at, piece.at + piece.text.length) !== piece.text) continue;
    out = out.slice(0, piece.at) + piece.replaced + out.slice(piece.at + piece.text.length);
    caret = piece.at + piece.replaced.length;
  }
  return caret === null ? null : { text: out, caret };
}

// ------------------------------------------------------------------ the recogniser

export interface Heard {
  /** The microphone is open. */
  started: () => void;
  /** Words settled since the last call, and those that may still change. */
  words: (final: string, interim: string) => void;
  failed: (code: string) => void;
  ended: () => void;
}

export interface Listening {
  /** Ends it; the last words still come, then `ended`. */
  stop: () => void;
  /** Ends it at once; nothing more counts. */
  abort: () => void;
}

/** The browser's recogniser. */
export interface Engine {
  /**
   * Whether it recognises a language on this device ('available', 'downloadable', 'downloading' or
   * 'unavailable'); null where the browser has no way to say.
   */
  onDevice: ((lang: string) => Promise<string>) | null;
  /** Fetches a language for use on this device; false when it could not. */
  install: ((lang: string) => Promise<boolean>) | null;
  listen: (how: { lang: string; local: boolean }, heard: Heard) => Listening;
}

export type Way =
  | { kind: 'listen'; lang: string; local: boolean; install: boolean }
  /** Not here: the system's own dictation is the way. */
  | { kind: 'system' };

/** The languages to try, in order: the setting's, else the browser's, else English. */
export function voiceLanguages(
  chosen: readonly string[] | undefined,
  browser: readonly string[],
): string[] {
  const from = chosen && chosen.length > 0 ? chosen : browser;
  const list = [...new Set(from.filter(Boolean))];
  return list.length > 0 ? list : ['en-US'];
}

/**
 * How this browser can listen: on this device with the first language it has or can fetch; with
 * the setting's `browser` else its own way, which may send the audio to its maker; else not at all.
 */
export async function wayToListen(
  engine: Engine | null,
  setting: VoiceInput,
  languages: readonly string[],
): Promise<Way> {
  if (!engine || setting === 'off') return { kind: 'system' };
  if (engine.onDevice) {
    for (const lang of languages) {
      // A browser that cannot answer for a language does not promise it.
      const has = await engine.onDevice(lang).catch(() => 'unavailable');
      if (has === 'available') return { kind: 'listen', lang, local: true, install: false };
      if ((has === 'downloadable' || has === 'downloading') && engine.install)
        return { kind: 'listen', lang, local: true, install: true };
    }
  }
  const [lang] = languages;
  if (setting === 'browser' && lang) return { kind: 'listen', lang, local: false, install: false };
  return { kind: 'system' };
}

export type SpeechFault = 'refused' | 'noMicrophone' | 'silence' | 'language' | 'network' | 'other';

/** The recogniser's error codes in ours; null for an end we asked for. */
export function faultOf(code: string): SpeechFault | null {
  switch (code) {
    case 'aborted':
      return null;
    case 'not-allowed':
    case 'service-not-allowed':
      return 'refused';
    case 'audio-capture':
      return 'noMicrophone';
    case 'no-speech':
      return 'silence';
    case 'language-not-supported':
      return 'language';
    case 'network':
      return 'network';
    default:
      return 'other';
  }
}

// ------------------------------------------------------------------------- one run

export type SpeechPhase =
  | 'idle'
  /** Asking the browser what it can do. */
  | 'preparing'
  /** The browser fetches the language, once. */
  | 'fetching'
  /** Started: the browser may be asking for the microphone. */
  | 'asking'
  | 'listening'
  /** Stopped: the last words still come. */
  | 'settling'
  | 'error'
  /** This browser does not listen: the box has the focus, for the system's dictation. */
  | 'unsupported';

export interface SpeechState {
  phase: SpeechPhase;
  /** The words that may still change; not in the box yet. */
  interim: string;
  lang: string | null;
  /** Recognised on this device; false where the browser may send the audio to its maker. */
  local: boolean;
  fault: SpeechFault | null;
}

export interface SpeechDeps {
  engine: () => Engine | null;
  setting: () => VoiceInput;
  languages: () => readonly string[];
  /** The box as it is now; null once it is gone. */
  box: () => BoxNow | null;
  write: (text: string, caret: number) => void;
  focus: () => void;
  /** Says how to dictate with the system (the caller says it once per device). */
  hint: () => void;
}

export interface Speech {
  get: () => SpeechState;
  subscribe: (listener: () => void) => () => void;
  /** The button, its key or the palette: starts, or ends keeping what was said. */
  press: () => void;
  /** Esc: ends and takes back what this run put in, or clears why the last one failed; else false. */
  cancel: () => boolean;
  /** The box went, the page was hidden or another box listens: ends, keeping what was said. */
  leave: () => void;
  /** The box's text changed (the person typed, or it was sent). */
  changed: (text: string) => void;
}

const IDLE: SpeechState = { phase: 'idle', interim: '', lang: null, local: true, fault: null };

/** A run is going: Esc and Enter are its keys, and the button stops it. */
export const active = (phase: SpeechPhase): boolean =>
  phase !== 'idle' && phase !== 'error' && phase !== 'unsupported';

/** The one box that listens: a page has one microphone. */
let current: Speech | null = null;

export function createSpeech(deps: SpeechDeps): Speech {
  let state = IDLE;
  const listeners = new Set<() => void>();
  // What a browser still says of an ended run is not heard: each run has its number.
  let run = 0;
  let listening: Listening | null = null;
  let pieces: readonly Piece[] = [];
  let text = '';

  const set = (next: Partial<SpeechState>) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };

  const changed = (now: string) => {
    if (now === text) return;
    // The person went on: why the last run failed is old news.
    if (state.phase === 'error') set(IDLE);
    if (!active(state.phase)) return;
    const before = text;
    text = now;
    // Emptied: sent or cleared. What is still to come belongs to no text.
    if (now === '' && before !== '') {
      finish({ phase: 'idle' });
      return;
    }
    pieces = movedPieces(pieces, before, now);
  };

  const put = (said: string) => {
    const box = deps.box();
    if (!box) return;
    const next = insertSpoken(box, said);
    if (!next) return;
    pieces = [...movedPieces(pieces, box.text, next.text), next.piece];
    text = next.text;
    deps.write(next.text, next.caret);
  };

  /** Ends the run: whatever the browser says of it from here on is not heard. */
  function finish(next: Partial<SpeechState>) {
    run++;
    const was = listening;
    listening = null;
    was?.abort();
    pieces = [];
    if (current === speech) current = null;
    set({ interim: '', fault: null, ...next });
  }

  /** Ends the run with the words not settled yet put in as they were last heard. */
  const settle = (next: Partial<SpeechState>) => {
    if (state.interim) put(state.interim);
    finish(next);
  };

  const listen = (mine: number, way: { lang: string; local: boolean }) => {
    const engine = deps.engine();
    if (!engine) return finish({ phase: 'unsupported' });
    const own = (act: () => void) => () => {
      if (mine === run) act();
    };
    set({ phase: 'asking' });
    try {
      const started = engine.listen(way, {
        started: own(() => state.phase === 'asking' && set({ phase: 'listening' })),
        words: (final, interim) => {
          if (mine !== run) return;
          changed(deps.box()?.text ?? '');
          // The box was sent meanwhile.
          if (mine !== run) return;
          if (final) put(final);
          set({ interim, phase: state.phase === 'settling' ? 'settling' : 'listening' });
        },
        failed: (code) => {
          const fault = faultOf(code);
          if (mine === run && fault) settle({ phase: 'error', fault });
        },
        ended: own(() => settle({ phase: 'idle' })),
      });
      // It may have failed while starting: then this run is over already.
      if (mine === run) listening = started;
      else started.abort();
    } catch {
      if (mine === run) finish({ phase: 'error', fault: 'other' });
    }
  };

  const begin = async () => {
    // First, and at once: a phone brings its keyboard up only for a focus inside the tap itself.
    deps.focus();
    if (current && current !== speech) current.leave();
    current = speech;
    const mine = ++run;
    pieces = [];
    text = deps.box()?.text ?? '';
    set({ ...IDLE, phase: 'preparing' });
    const way = await wayToListen(deps.engine(), deps.setting(), deps.languages());
    if (mine !== run) return;
    if (way.kind === 'system') {
      finish({ phase: 'unsupported' });
      deps.hint();
      return;
    }
    set({ lang: way.lang, local: way.local });
    if (way.install) {
      set({ phase: 'fetching' });
      const fetched =
        (await deps
          .engine()
          ?.install?.(way.lang)
          .catch(() => false)) ?? false;
      if (mine !== run) return;
      if (!fetched) return finish({ phase: 'error', fault: 'language' });
    }
    listen(mine, way);
  };

  const speech: Speech = {
    get: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    press: () => {
      if (!active(state.phase)) void begin();
      else if (state.phase === 'listening' && listening) {
        set({ phase: 'settling' });
        listening.stop();
      }
      // Before it listens there is nothing to wait for; while it settles, a second press waits no longer.
      else settle({ phase: 'idle' });
    },
    cancel: () => {
      if (!active(state.phase)) {
        if (state.phase !== 'error') return false;
        set(IDLE);
        return true;
      }
      const box = deps.box();
      if (box) changed(box.text);
      const back = box ? withoutPieces(box.text, pieces) : null;
      finish({ phase: 'idle' });
      if (back) deps.write(back.text, back.caret);
      return true;
    },
    leave: () => {
      if (active(state.phase)) settle({ phase: 'idle' });
    },
    changed,
  };
  return speech;
}
