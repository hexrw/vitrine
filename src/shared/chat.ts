// The chat view's one rule shared by the server's tests and the page (docs/chat.md): which of the
// messages Claude Code drew (MessageDisplay, src/server/chat-live.ts) the transcript does not
// hold yet. The hook's message id is not the transcript's, so a drawn message is matched by its
// text: it has landed once a text block of the transcript written since it began holds it (white
// space aside). A message whose batches missed one is matched by what came after the gap; one
// the transcript never shows (an interrupted reply) goes once Claude has been idle a while.
import type { ChatItem, ChatLiveMessage } from './types.ts';

/** A drawn message is matched only against transcript text written since a little before it. */
const SINCE_MS = 120_000;
/** Claude idle this long: what was drawn is in the transcript, or never will be. */
export const STALE_MS = 15_000;
/** A message with a gap is matched by this much of its end. */
const TAIL_CHARS = 300;

const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

export interface UnlandedOptions {
  now: number;
  /** Claude works on a turn now (its status is busy or waiting). */
  busy: boolean;
}

/**
 * The drawn messages to show after the transcript's items, oldest first: those not yet in it.
 * Doubles never show: a message is gone from this list in the same render the transcript's
 * block appears.
 */
export function unlanded(
  messages: readonly ChatLiveMessage[],
  items: readonly ChatItem[],
  { now, busy }: UnlandedOptions,
): ChatLiveMessage[] {
  if (messages.length === 0) return [];
  const texts: { text: string; at: number | null }[] = [];
  for (let i = items.length - 1; i >= 0 && texts.length < 60; i--) {
    const item = items[i];
    if (item?.kind === 'text') texts.unshift({ text: flat(item.text), at: item.at });
  }
  return messages.filter((message) => {
    if (!busy && now - message.at > STALE_MS) return false;
    const drawn = flat(message.cut ? message.text.slice(message.tail ?? 0) : message.text);
    if (!drawn) return false;
    const wanted = message.cut ? drawn.slice(-TAIL_CHARS) : drawn;
    const since = message.at - SINCE_MS;
    return !texts.some((t) => (t.at === null || t.at >= since) && t.text.includes(wanted));
  });
}
