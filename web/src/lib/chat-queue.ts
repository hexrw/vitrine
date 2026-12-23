// The messages sent to a session through the Agent SDK that Claude has not read yet, above its
// prompt box (docs/chat.md, "A session through the Agent SDK"): one quiet row each with Withdraw
// where the server lists them, else only how many. A session in a terminal has none here: what
// waits there is Claude Code's own to keep. Plain data.
import type { ChatLiveSdk, SdkQueued } from '@shared/types';
import { type SentPrompt, sentWords } from './conversation';
import { QUEUE } from './glossary-chat';

/** What became of a Withdraw pressed on a row, by the message's id. */
export type Withdrawal =
  | { state: 'asking' }
  /** Taken back: the row goes at once, before the live state says so. */
  | { state: 'withdrawn' }
  /** Too late, or not asked: the server's words, until the state no longer lists the message. */
  | { state: 'refused'; why: string };

export type QueueView =
  | { kind: 'rows'; rows: { message: SdkQueued; asking: boolean; refused: string | null }[] }
  /** Only counted: an older daemon does not say which they are. */
  | { kind: 'count'; words: string }
  | null;

export function queueView(
  sdk: Pick<ChatLiveSdk, 'queued' | 'queuedCount'> | null | undefined,
  withdrawals: Readonly<Record<string, Withdrawal>> = {},
): QueueView {
  if (!sdk) return null;
  if (sdk.queued) {
    const rows = sdk.queued
      .filter((m) => withdrawals[m.uuid]?.state !== 'withdrawn')
      .map((message) => {
        const said = withdrawals[message.uuid];
        return {
          message,
          asking: said?.state === 'asking',
          refused: said?.state === 'refused' ? said.why : null,
        };
      });
    return rows.length > 0 ? { kind: 'rows', rows } : null;
  }
  const count = sdk.queuedCount ?? 0;
  return count > 0 ? { kind: 'count', words: QUEUE.count(count) } : null;
}

const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * The prompts sent from this page without those a row above the box stands for already, so none
 * shows twice. Matched by their words, one row for one prompt; a failed one was never queued.
 */
export function outsideQueue(sent: readonly SentPrompt[], view: QueueView): SentPrompt[] {
  if (view?.kind !== 'rows') return [...sent];
  const rows = view.rows.map((r) => flat(r.message.text));
  return sent.filter((s) => {
    if (s.state === 'failed') return true;
    const at = rows.indexOf(flat(sentWords(s)));
    if (at < 0) return true;
    rows.splice(at, 1);
    return false;
  });
}

/** The prompts sent from this page without one taken back (the newest with its words). */
export function withoutWithdrawn(sent: readonly SentPrompt[], text: string): SentPrompt[] {
  const words = flat(text);
  const at = sent.findLastIndex((s) => s.state !== 'failed' && flat(sentWords(s)) === words);
  return sent.filter((_, i) => i !== at);
}
