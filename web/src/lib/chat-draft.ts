// What is written in a chat's prompt box and not sent yet, kept per hosted session in this browser
// (docs/chat.md, "The draft"): its text, where the caret was, and the files attached and kept by
// the server. The box reads it when it is drawn (back from the terminal, another session, a
// reload) and writes it on every change; an empty box (sent or cleared) leaves nothing. Only the
// chat's own box: the terminal's input is never read or written for it. The Master page's box
// keeps its draft here too (lib/prompt-box.ts, MASTER_DRAFT), with the sessions picked with @.
// Plain data.

/** Where this browser keeps them (localStorage). */
export const DRAFTS_KEY = 'vitrine.chat.drafts';

/** A draft not touched for this long is dropped (the server's attachments are not kept longer). */
export const DRAFT_DAYS = 30;
const DAY_MS = 86_400_000;

/** A file attached and kept by the server (src/shared/types.ts ChatAttachment), not sent yet. */
export interface DraftFile {
  path: string;
  name: string;
  original: string;
  bytes: number;
}

export interface ChatDraft {
  text: string;
  /** Where the caret was, within the text. */
  caret: number;
  files: DraftFile[];
  /** The sessions picked with @ on the Master page (hosted ids); absent elsewhere. */
  picks?: string[];
  /** When it last changed (ms). */
  at: number;
}

export type ChatDrafts = Record<string, ChatDraft>;

const isFile = (value: unknown): value is DraftFile => {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.path === 'string' &&
    v.path !== '' &&
    typeof v.name === 'string' &&
    v.name !== '' &&
    typeof v.original === 'string' &&
    typeof v.bytes === 'number'
  );
};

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
    const files = Array.isArray(v.files) ? v.files.filter(isFile) : [];
    const picks = Array.isArray(v.picks)
      ? v.picks.filter((p): p is string => typeof p === 'string' && p !== '')
      : [];
    const at = typeof v.at === 'number' ? v.at : 0;
    if (text === '' && files.length === 0 && picks.length === 0) continue;
    if (at < now - DRAFT_DAYS * DAY_MS) continue;
    out[id] = {
      text,
      caret: clamp(typeof v.caret === 'number' ? v.caret : text.length, text),
      files,
      ...(picks.length > 0 ? { picks } : {}),
      at,
    };
  }
  return out;
}

/**
 * The drafts with one session's changed: an empty one (no text, no file, no pick) removed, and
 * only the `max` most recently changed kept.
 */
export function keepDraft(
  all: ChatDrafts,
  id: string,
  draft: { text: string; caret: number; files: readonly DraftFile[]; picks?: readonly string[] },
  now: number,
  max = 50,
): ChatDrafts {
  const { [id]: _was, ...rest } = all;
  const picks = draft.picks ?? [];
  if (draft.text === '' && draft.files.length === 0 && picks.length === 0) return rest;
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
      at: now,
    },
  };
  const ids = Object.keys(next).sort((a, b) => (next[b]?.at ?? 0) - (next[a]?.at ?? 0));
  for (const old of ids.slice(max)) delete next[old];
  return next;
}
