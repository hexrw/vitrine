// Why a chat's replies come a block at a time instead of line by line, from what the server knows
// (GET /api/chat/hooks: Claude Code's settings.json read now, the calls it heard since it started)
// and what this session did, never from silence alone (docs/chat.md, "Whether the hooks work").
// Nothing when all is well and Claude has not written since the server started. Plain data, no DOM.
import type { ChatHooksResponse, HostedSession } from '@shared/types';

/** A reply whose text came this long ago without a hook call means the hook did not run. */
export const SILENT_AFTER_MS = 5000;

export type HooksNoteKind =
  /** The server listens beyond this machine only: no hook can reach it. */
  | 'remote'
  /** Claude Code's settings.json could not be read. */
  | 'unreadable'
  /** The MessageDisplay hook is not in the settings. */
  | 'missing'
  /** It posts to another address (another port). */
  | 'elsewhere'
  /** It carries a secret this server refuses. */
  | 'secret'
  /** In place, yet Claude wrote here since the server started without this session calling it. */
  | 'silent';

export interface HooksNote {
  kind: HooksNoteKind;
  /** The address it posts to (elsewhere), the file's problem (unreadable); else null. */
  detail: string | null;
  /** Installing the chat hooks from the page fixes it. */
  installs: boolean;
}

export interface HooksNoteInput {
  /** The server's answer; undefined while not read (nothing is said then). */
  hooks: ChatHooksResponse | undefined;
  /** When this session's hooks last called the server; null when never since it started. */
  heardAt: number | null;
  /** When Claude's newest text in the conversation was written; null when none. */
  lastTextAt: number | null;
  /** Since when the conversation's text is this session's own (ownSince); null when not known. */
  since: number | null;
  /** Claude works now. */
  busy: boolean;
  now: number;
}

/**
 * What the chat says about its hooks, or null. A problem in the settings shows while Claude works
 * (when the reply would come line by line); a session that wrote without calling its hook shows
 * once that is seen, working or not.
 */
export function hooksNote({
  hooks,
  heardAt,
  lastTextAt,
  since,
  busy,
  now,
}: HooksNoteInput): HooksNote | null {
  if (!hooks) return null;
  const display = hooks.hooks.find((h) => h.event === 'MessageDisplay');
  const settings = ((): HooksNote | null => {
    if (hooks.base === null) return { kind: 'remote', detail: null, installs: false };
    if (hooks.unreadable !== null) {
      return { kind: 'unreadable', detail: hooks.unreadable, installs: false };
    }
    if (!display || display.state === 'missing') {
      return { kind: 'missing', detail: null, installs: true };
    }
    if (display.state === 'elsewhere') {
      return { kind: 'elsewhere', detail: display.url, installs: true };
    }
    if (display.state === 'secret') return { kind: 'secret', detail: null, installs: true };
    return null;
  })();
  if (settings) return busy ? settings : null;
  const wrote =
    lastTextAt !== null &&
    lastTextAt > Math.max(hooks.startedAt, since ?? 0) &&
    now - lastTextAt >= SILENT_AFTER_MS;
  if (heardAt === null && wrote) return { kind: 'silent', detail: null, installs: false };
  return null;
}

/**
 * Since when the conversation's text was written by the Claude that runs here. What is older came
 * with it (the copy of a branch or a rewind, a conversation continued in Vitrine), so no hook of
 * this session could have told of it. Null for a session Vitrine does not run.
 */
export function ownSince(
  hosted:
    | Pick<HostedSession, 'createdAt' | 'startedAt' | 'branchedAt' | 'rewoundFrom'>
    | null
    | undefined,
): number | null {
  if (!hosted) return null;
  return Math.max(
    hosted.startedAt ?? hosted.createdAt,
    hosted.branchedAt ?? 0,
    // A rewind in its terminal keeps the process, so its start says nothing of the copy.
    hosted.rewoundFrom?.[0]?.at ?? 0,
  );
}

/** When Claude's newest text in the conversation was written; null when none says when. */
export function lastTextAt(items: readonly { kind: string; at: number | null }[]): number | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item?.kind === 'text' && item.at !== null) return item.at;
  }
  return null;
}
