// Where the owner wrote a message from, in words (docs/sent-from.md): what `vitrine presence` says,
// the one word of `--from`, the line a session hears when it changed, and the mark on the owner's
// own messages in the chat. Which place it was is the server's to decide (src/server/sent-from.ts).
import type { SentForm, SentFrom, SentKind } from './types.ts';

export const SENT_KINDS: readonly SentKind[] = [
  'desktop',
  'browser',
  'here',
  'phone-app',
  'device',
  'computer',
  'terminal',
];
const FORMS: readonly SentForm[] = ['phone', 'tablet', 'computer'];

/** The words `vitrine presence --from` prints, one at a time. */
export const FROM_WORDS = [
  'desktop',
  'browser',
  'phone-app',
  'phone',
  'tablet',
  'computer',
  'terminal',
  'unknown',
] as const;
export type FromWord = (typeof FROM_WORDS)[number];

const NAME_MAX = 60;

/** A device's or a computer's name on one line, without the marks that would end its quotes. */
export function sentName(name: string | null | undefined): string | undefined {
  const line = (name ?? '')
    // biome-ignore lint/suspicious/noControlCharactersInRegex: taken out of a name
    .replace(/[\u0000-\u001f\u007f"“”]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return line ? line.slice(0, NAME_MAX).trim() : undefined;
}

/** A place as it was stored; null for none and for one this build does not know. */
export function readSent(stored: unknown): SentFrom | null {
  let value = stored;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== 'object') return null;
  const { kind, name, form, narrow } = value as Record<string, unknown>;
  const known = SENT_KINDS.find((k) => k === kind);
  if (!known) return null;
  const named = typeof name === 'string' ? sentName(name) : undefined;
  const shaped = FORMS.find((f) => f === form);
  return {
    kind: known,
    ...(named ? { name: named } : {}),
    ...(shaped ? { form: shaped } : {}),
    ...(narrow === true ? { narrow } : {}),
  };
}

const quoted = (what: string, name: string | undefined) => (name ? `${what} "${name}"` : what);

/** The place as it stands in a sentence: "the iPhone app", `the paired phone "Anna's iPhone"`. */
export function placeWords(from: SentFrom): string {
  switch (from.kind) {
    case 'desktop':
      return 'the desktop app';
    case 'browser':
      return 'a browser on this computer';
    case 'here':
      return 'this computer';
    case 'phone-app':
      return from.form === 'tablet' ? 'the iPhone app on a tablet' : 'the iPhone app';
    case 'device':
      return quoted(`the paired ${from.form ?? 'device'}`, from.name);
    case 'computer':
      return quoted('the linked computer', from.name);
    case 'terminal':
      return 'a terminal';
  }
}

/** The one word of `vitrine presence --from`. */
export function fromWord(from: SentFrom | null): FromWord {
  switch (from?.kind) {
    case undefined:
      return 'unknown';
    case 'here':
      return 'computer';
    case 'device':
      return from?.form ?? 'unknown';
    default:
      return from?.kind ?? 'unknown';
  }
}

/** Whether two messages came from the same place; how wide the screen was makes no other place. */
export const sentKey = (from: SentFrom): string =>
  [from.kind, from.form ?? '', from.name ?? ''].join('|');

/** A phone: a small screen, and nobody at this computer as far as the message says. */
export const onPhone = (from: SentFrom): boolean =>
  from.form === 'phone' || (from.kind === 'phone-app' && from.form !== 'tablet');

/** Away from this computer: a paired device or a linked computer. */
const elsewhere = (from: SentFrom): boolean =>
  from.kind === 'phone-app' || from.kind === 'device' || from.kind === 'computer';

/**
 * What a session is told with a prompt: where the owner writes from now, when that is another place
 * than the last one it knows of, or a phone at the first prompt. Null otherwise, so that no prompt
 * says it twice.
 */
export function changeNote(before: SentFrom | null, now: SentFrom): string | null {
  if (before ? sentKey(before) === sentKey(now) : !onPhone(now)) return null;
  const place = placeWords(now);
  if (onPhone(now)) {
    return `Vitrine: the owner now writes from ${place}: a small screen, keep it short and ask nothing that needs the computer.`;
  }
  if (now.form === 'tablet') {
    return `Vitrine: the owner now writes from ${place}: ask nothing that needs the computer.`;
  }
  if (elsewhere(now)) {
    return `Vitrine: the owner now writes from ${place}: a window opened here may go unseen.`;
  }
  return before && elsewhere(before)
    ? `Vitrine: the owner writes from ${place} again.`
    : `Vitrine: the owner now writes from ${place}.`;
}

/** "10 s", "2 min", "3 h", "4 days": how long ago a message came. */
export function agoWords(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const min = Math.round(s / 60);
  if (min < 60) return `${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} h`;
  return `${Math.round(h / 24)} days`;
}
