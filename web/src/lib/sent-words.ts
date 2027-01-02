// The words of the mark on the owner's own message (docs/sent-from.md): the place as a session
// hears it (src/shared/sent-from.ts), so that both read the same.
import { placeWords } from '@shared/sent-from';
import type { SentFrom } from '@shared/types';
import { CHAT } from './glossary-chat';

/** "Sent from the iPhone app, 10:22"; without the time when the message has none. */
export const sentFromWords = (from: SentFrom, time: string | null): string =>
  CHAT.sentFrom(placeWords(from), time);
