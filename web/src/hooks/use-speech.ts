// A text box that can be spoken into (lib/speech.ts, which has the rules): the browser's own
// recogniser behind the run, the box read and written as if typed, and the keys while it listens.
import { useQuery } from '@tanstack/react-query';
import { type RefObject, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { settingsQuery } from '@/api/queries';
import { enterMeans, escapes } from '@/lib/composing';
import { active, createSpeech, type Engine, voiceLanguages } from '@/lib/speech';

// The parts of the Web Speech API used here: TypeScript's DOM library has no SpeechRecognition.
interface SpokenResult {
  readonly isFinal: boolean;
  readonly [index: number]: { readonly transcript: string } | undefined;
}
interface SpokenEvent extends Event {
  readonly results: { readonly length: number; readonly [index: number]: SpokenResult | undefined };
}
interface SpokenFault extends Event {
  readonly error: string;
}
interface Recogniser {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally?: boolean;
  onstart: (() => void) | null;
  onresult: ((event: SpokenEvent) => void) | null;
  onerror: ((event: SpokenFault) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
interface LocalLanguages {
  langs: string[];
  processLocally: boolean;
}
interface RecogniserClass {
  new (): Recogniser;
  readonly prototype: object;
  available?: (options: LocalLanguages) => Promise<string>;
  install?: (options: LocalLanguages) => Promise<boolean>;
}

/** This browser's recogniser; null where it has none. */
function browserEngine(): Engine | null {
  const page = window as unknown as {
    SpeechRecognition?: RecogniserClass;
    webkitSpeechRecognition?: RecogniserClass;
  };
  const Speech = page.SpeechRecognition ?? page.webkitSpeechRecognition;
  if (!Speech) return null;
  // Only a browser with both can promise that the audio stays here.
  const says = 'processLocally' in Speech.prototype && typeof Speech.available === 'function';
  const here = (lang: string): LocalLanguages => ({ langs: [lang], processLocally: true });
  return {
    onDevice: says ? async (lang) => (await Speech.available?.(here(lang))) ?? 'unavailable' : null,
    install:
      says && typeof Speech.install === 'function'
        ? async (lang) => (await Speech.install?.(here(lang))) === true
        : null,
    listen: ({ lang, local }, heard) => {
      const recogniser = new Speech();
      recogniser.lang = lang;
      recogniser.continuous = true;
      recogniser.interimResults = true;
      if (local) recogniser.processLocally = true;
      // A settled phrase counts once, however often the browser names it again.
      let taken = 0;
      recogniser.onstart = heard.started;
      recogniser.onresult = (event) => {
        let final = '';
        let interim = '';
        for (let i = 0; i < event.results.length; i++) {
          const result = event.results[i];
          const words = result?.[0]?.transcript ?? '';
          if (!result?.isFinal) interim += words;
          else if (i >= taken) {
            final += words;
            taken = i + 1;
          }
        }
        heard.words(final, interim);
      };
      recogniser.onerror = (event) => heard.failed(event.error);
      recogniser.onend = heard.ended;
      recogniser.start();
      return { stop: () => recogniser.stop(), abort: () => recogniser.abort() };
    },
  };
}

/** A field that can be spoken into. */
export type SpokenField = HTMLTextAreaElement | HTMLInputElement;

/** Puts a text in as if typed: the page's own onChange hears it, with the caret where it goes. */
function writeBox(box: SpokenField, text: string, caret: number): void {
  // Not through `value`, which React watches: it would take the change for its own and say nothing.
  box.setRangeText(text, 0, box.value.length, 'end');
  box.setSelectionRange(caret, caret);
  box.dispatchEvent(new Event('input', { bubbles: true }));
}

export function useSpeech({
  field,
  button,
  text,
  onHint,
}: {
  field: RefObject<SpokenField | null>;
  button: RefObject<HTMLButtonElement | null>;
  /** What the box holds, so that a send or a clear ends the run. */
  text: string;
  /** This browser does not listen: say how to dictate with the system. */
  onHint: () => void;
}) {
  const settings = useQuery(settingsQuery).data?.settings;
  const setting = settings?.voiceInput ?? 'device';
  const latest = useRef({ setting, languages: settings?.voiceLanguages, onHint });
  useEffect(() => {
    latest.current = { setting, languages: settings?.voiceLanguages, onHint };
  });
  const [speech] = useState(() =>
    createSpeech({
      engine: browserEngine,
      setting: () => latest.current.setting,
      languages: () => voiceLanguages(latest.current.languages, navigator.languages),
      box: () => {
        const box = field.current;
        if (!box) return null;
        const last = box.value.length;
        return {
          text: box.value,
          start: box.selectionStart ?? last,
          end: box.selectionEnd ?? last,
        };
      },
      write: (words, caret) => {
        if (field.current) writeBox(field.current, words, caret);
      },
      focus: () => field.current?.focus(),
      hint: () => latest.current.onHint(),
    }),
  );
  const state = useSyncExternalStore(speech.subscribe, speech.get);

  // The box's own text rather than `text`, which may be a render behind what was just put in.
  useEffect(() => speech.changed(field.current?.value ?? text), [speech, field, text]);
  useEffect(() => () => speech.leave(), [speech]);

  const listens = active(state.phase);
  const shows = listens || state.phase === 'error';
  useEffect(() => {
    if (!shows) return;
    // Before the box, its dialog and the page see them: while it listens, Esc takes back what was
    // said and closes nothing, and Enter ends the listening. The words are read before they go.
    const onKey = (event: KeyboardEvent) => {
      const at = event.target;
      const ours =
        at === field.current ||
        at === document.body ||
        (at instanceof Node && button.current?.contains(at) === true);
      if (!ours) return;
      if (escapes(event)) {
        if (!speech.cancel()) return;
      } else if (listens && at === field.current && enterMeans(event) === 'send') speech.press();
      else return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const onHidden = () => {
      if (document.hidden) speech.leave();
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('visibilitychange', onHidden);
    };
  }, [shows, listens, speech, field, button]);

  return { state, listens, setting, press: speech.press };
}
