// What is written in a chat's prompt box and not sent yet, as this browser keeps it (docs/chat.md,
// "The draft"): its text, where the caret was, and the files attached and kept by the server. A
// session's draft is the server's, the same on every device (lib/draft-sync.ts); this is the copy the
// box is drawn from at once (back from the terminal, another session, a reload) and that holds while
// the server is away, written on every change. An empty box (sent or cleared) leaves nothing once the
// server has it. Only the chat's own box: the terminal's input is never read or written for it. The
// Master page's box keeps its draft here alone (lib/prompt-box.ts, MASTER_DRAFT), with the sessions
// picked with @. A session's prepared prompts (docs/chat.md, "Prepared and saved prompts";
// lib/prepared-prompts.ts) are kept with its draft, so they share its lifetime and limits.
// Plain data.
import { DRAFT_DAYS, parseFiles, parsePrepared } from '@shared/kept-draft';
import type { KeptDraftFile, KeptPreparedPrompt } from '@shared/types';

export { DRAFT_DAYS, PREPARED_CHARS, PREPARED_MAX, parsePrepared } from '@shared/kept-draft';

/** Where this browser keeps them (localStorage). */
export const DRAFTS_KEY = 'vitrine.chat.drafts';

const DAY_MS = 86_400_000;

/** A file attached and kept by the server (src/shared/types.ts ChatAttachment), not sent yet. */
export type DraftFile = KeptDraftFile;

/** A prompt written and set aside in the box, to send later (lib/prepared-prompts.ts). */
export type PreparedPrompt = KeptPreparedPrompt;

/** How a browser's copy stands to the server's draft. */
export interface DraftLevel {
  /** The server's version (KeptDraft.textAt, 0 for none) the text comes from; absent: never level. */
  from?: number;
  /** What the server does not have yet; an emptied box too, until the server has emptied its own. */
  unsent?: boolean;
}

export interface ChatDraft {
  text: string;
  /** Where the caret was, within the text. */
  caret: number;
  files: DraftFile[];
  /** The sessions picked with @ on the Master page (hosted ids); absent elsewhere. */
  picks?: string[];
  /** The prepared prompts, in their order; absent when there are none. */
  prepared?: PreparedPrompt[];
  /** The server's version it comes from, and whether it holds more (DraftLevel). */
  from?: number;
  unsent?: true;
  /** When it last changed (ms). */
  at: number;
}

/** A copy's level, as it is stored. */
const levelOf = (from: unknown, unsent: unknown): Pick<ChatDraft, 'from' | 'unsent'> => ({
  ...(typeof from === 'number' ? { from } : {}),
  ...(unsent === true ? { unsent } : {}),
});

/** An emptied box the server still holds something for: kept until it knows, never drawn. */
const emptied = (level: DraftLevel) => level.unsent === true && (level.from ?? 0) > 0;

export type ChatDrafts = Record<string, ChatDraft>;

const clamp = (caret: number, text: string) =>
  Number.isInteger(caret) ? Math.max(0, Math.min(caret, text.length)) : text.length;

/** Reads what localStorage holds; anything malformed reads as nothing, an old draft as gone. */
export function parseDrafts(raw: string | null, now: number): ChatDrafts {
  if (!raw) return {};
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  const out: ChatDrafts = {};
  for (const [id, value] of Object.entries(data)) {
    if (!value || typeof value !== 'object') continue;
    const v = value as Record<string, unknown>;
    const text = typeof v.text === 'string' ? v.text : '';
    const files = parseFiles(v.files);
    const level = levelOf(v.from, v.unsent);
    const picks = Array.isArray(v.picks)
      ? v.picks.filter((p): p is string => typeof p === 'string' && p !== '')
      : [];
    const prepared = parsePrepared(v.prepared);
    const at = typeof v.at === 'number' ? v.at : 0;
    const empty = text === '' && files.length === 0 && picks.length === 0 && prepared.length === 0;
    if (empty && !emptied(level)) continue;
    if (at < now - DRAFT_DAYS * DAY_MS) continue;
    out[id] = {
      text,
      caret: clamp(typeof v.caret === 'number' ? v.caret : text.length, text),
      files,
      ...(picks.length > 0 ? { picks } : {}),
      ...(prepared.length > 0 ? { prepared } : {}),
      ...level,
      at,
    };
  }
  return out;
}

/**
 * The drafts with one session's changed: an empty one (no text, no file, no pick, no prepared
 * prompt) removed, and only the `max` most recently changed kept. With `known` (the ids of the
 * prepared prompts the writing page has had), a stored prepared prompt it never had was set aside
 * in another tab on the same session and is kept after the page's own: two tabs never drop each
 * other's. `level`: how it stands to the server's draft (absent for a box the server keeps none for).
 */
export function keepDraft(
  all: ChatDrafts,
  id: string,
  draft: {
    text: string;
    caret: number;
    files: readonly DraftFile[];
    picks?: readonly string[];
    prepared?: readonly PreparedPrompt[];
    known?: ReadonlySet<string>;
    level?: DraftLevel;
  },
  now: number,
  max = 50,
): ChatDrafts {
  const { [id]: was, ...rest } = all;
  const picks = draft.picks ?? [];
  const known = draft.known;
  const others = known ? (was?.prepared ?? []).filter((p) => !known.has(p.id)) : [];
  const prepared = parsePrepared([...(draft.prepared ?? []), ...others]);
  const empty =
    draft.text === '' && draft.files.length === 0 && picks.length === 0 && prepared.length === 0;
  if (empty && !emptied(draft.level ?? {})) return rest;
  const next: ChatDrafts = {
    ...rest,
    [id]: {
      text: draft.text,
      caret: clamp(draft.caret, draft.text),
      files: draft.files.map(({ path, name, original, bytes }) => ({
        path,
        name,
        original,
        bytes,
      })),
      ...(picks.length > 0 ? { picks: [...picks] } : {}),
      ...(prepared.length > 0 ? { prepared } : {}),
      ...levelOf(draft.level?.from, draft.level?.unsent),
      at: now,
    },
  };
  const ids = Object.keys(next).sort((a, b) => (next[b]?.at ?? 0) - (next[a]?.at ?? 0));
  for (const old of ids.slice(max)) delete next[old];
  return next;
}

/**
 * The drafts with one copy's level changed, once the server answered: only while the copy still
 * holds the text that went. An emptied box the server emptied too leaves nothing.
 */
export function levelDraft(
  all: ChatDrafts,
  id: string,
  text: string,
  level: DraftLevel,
): ChatDrafts {
  const { [id]: was, ...rest } = all;
  if (!was || was.text !== text) return all;
  const { from: _from, unsent: _unsent, ...draft } = was;
  const empty =
    was.text === '' && was.files.length === 0 && !was.picks?.length && !was.prepared?.length;
  if (empty && !emptied(level)) return rest;
  return { ...rest, [id]: { ...draft, ...levelOf(level.from, level.unsent) } };
}
