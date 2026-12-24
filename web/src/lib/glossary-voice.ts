// The words of speaking into a box (docs/chat.md, "Speaking a prompt"): the microphone button, its
// panel, and how to dictate where the browser does not listen itself.
import type { SpeechFault } from './speech';

const FAULTS: Record<SpeechFault, string> = {
  refused:
    'The microphone is not allowed here. Allow it for this page in the browser’s site settings (and for the browser in the system’s privacy settings), then press Speak again.',
  noMicrophone: 'No microphone was found. Connect one or choose it in the system’s sound settings.',
  silence: 'Nothing was heard. Press Speak and try again.',
  language:
    'The browser could not get this language for this device. Choose others in Settings, Voice languages.',
  network: 'The browser could not reach its speech service. What was heard is in the box.',
  other: 'The browser stopped listening. What was heard is in the box.',
};

export const VOICE = {
  /** The button, its key and the palette's entry. */
  speak: 'Speak',
  speakHint: 'say the text for this box instead of typing it',
  stop: 'Stop listening',
  stopHint: 'Stop listening: the words stay in the box',
  panel: 'Voice input',
  preparing: 'Getting ready…',
  fetching: (language: string) =>
    `Getting ${language} for this browser, once. It is then recognised on this device.`,
  asking: 'Starting. Allow the microphone if the browser asks.',
  listening: (language: string) => `Listening in ${language}`,
  settling: 'Writing the last words…',
  /** Where the audio goes. */
  here: 'Stays on this device',
  maker: 'Goes to the browser’s maker',
  keys: 'Enter stops · Esc takes it back',
  faults: FAULTS,
  /** Said once per device where the browser does not listen itself. */
  hint: 'Speak with this device’s dictation',
  hintMac:
    'The box is ready. Press the microphone key, or choose Edit, Start Dictation. The words go into the box; you send them.',
  hintPhone:
    'The box is ready. Tap the microphone on the keyboard. The words go into the box; you send them.',
} as const;

/** A language tag in words ("English (United States)"); the tag itself when there is no name. */
export function languageName(tag: string | null): string {
  if (!tag) return '';
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(tag) ?? tag;
  } catch {
    return tag;
  }
}
