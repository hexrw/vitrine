// The prompt New session started a session with, until the session's transcript shows it
// (docs/chat.md, "Sending"): the dialog keeps it, the chat draws it as a sent message with
// "Starting" under it. Kept for the tab, so a reload in those seconds still shows it. Plain data;
// features/chat/first-prompts.ts holds it.
import type { ChatItem } from '@shared/types';
import type { SentPrompt } from './conversation';

export interface FirstPrompt {
  text: string;
  /** When the session was started (ms). */
  at: number;
}

/** By hosted session id. */
export type FirstPrompts = Record<string, FirstPrompt>;

const DAY_MS = 86_400_000;
const JUST_STARTED_MS = 60_000;
/** The newest sessions kept: one never opened in the chat leaves its prompt behind. */
const MAX = 20;

/** Reads what the tab holds; anything malformed reads as nothing, one of yesterday as gone. */
export function parseFirstPrompts(raw: string | null, now: number): FirstPrompts {
  if (!raw) return {};
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  const out: FirstPrompts = {};
  for (const [id, value] of Object.entries(data)) {
    if (!value || typeof value !== 'object') continue;
    const { text, at } = value as Record<string, unknown>;
    if (typeof text !== 'string' || !text.trim() || typeof at !== 'number') continue;
    if (at > now - DAY_MS) out[id] = { text, at };
  }
  return out;
}

/** With a session's prompt kept too, or with none of it (`null`); a new object. */
export function withFirstPrompt(
  all: FirstPrompts,
  id: string,
  kept: FirstPrompt | null,
): FirstPrompts {
  const rest = Object.entries(all).filter(([k]) => k !== id);
  if (kept?.text.trim()) rest.push([id, kept]);
  return Object.fromEntries(rest.sort(([, a], [, b]) => a.at - b.at).slice(-MAX));
}

/** Whether the transcript has the first prompt: it holds one, or earlier pages than those read. */
export const transcriptHasFirst = (
  held: { items: readonly ChatItem[]; from: number | null } | undefined,
): boolean =>
  held !== undefined && (held.from !== null || held.items.some((i) => i.kind === 'prompt'));

/**
 * The first prompt as a sent message: Starting until Claude works on it, then sent; not sent when
 * the session stopped before that (Send again then wakes it with the prompt).
 */
export function firstSent(
  kept: FirstPrompt | null,
  {
    running,
    busy,
    read,
    now,
    stopped,
  }: {
    running: boolean;
    busy: boolean;
    /** The conversation was read (or the session has none to read yet), so what it lacks is known. */
    read: boolean;
    now: number;
    stopped: string;
  },
): SentPrompt | null {
  if (!kept) return null;
  // Not read yet: only a session just started is known to be without it.
  if (!read && (!running || now - kept.at > JUST_STARTED_MS)) return null;
  const sent = { id: 0, text: kept.text, at: kept.at, queued: false };
  if (!running) return { ...sent, state: 'failed', error: stopped };
  return { ...sent, state: 'sent', ...(busy ? {} : { starting: true }) };
}
