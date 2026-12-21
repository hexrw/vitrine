// What is written in a chat's prompt box and not sent yet, kept per hosted session in this browser
// (docs/chat.md, "The draft"): its text, where the caret was, and the files attached and kept by
// the server. The box reads it when it is drawn (back from the terminal, another session, a
// reload) and writes it on every change; an empty box (sent or cleared) leaves nothing. Only the
// chat's own box: the terminal's input is never read or written for it. The Master page's box
// keeps its draft here too (lib/prompt-box.ts, MASTER_DRAFT), with the sessions picked with @.
// A session's prepared prompts (docs/chat.md, "Prepared and saved prompts"; lib/prepared-prompts.ts)
// are kept with its draft, so they share its lifetime and limits.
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

/** At most this many prepared prompts a session. */
export const PREPARED_MAX = 20;
/** A prepared prompt's text is at most this long (the prompt route's own limit). */
export const PREPARED_CHARS = 20_000;

/** A prompt written and set aside in the box, to send later (lib/prepared-prompts.ts). */
export interface PreparedPrompt {
  id: string;
  text: string;
  /** Files attached when it was set aside, still kept by the server. */
  files: DraftFile[];
  /** When it was set aside (ms). */
  at: number;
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

/** A stored list of prepared prompts read back: malformed ones left out, the limits kept. */
export function parsePrepared(value: unknown): PreparedPrompt[] {
  if (!Array.isArray(value)) return [];
  const out: PreparedPrompt[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const v = item as Record<string, unknown>;
    if (typeof v.id !== 'string' || v.id === '' || seen.has(v.id)) continue;
    if (typeof v.text !== 'string' || v.text.length > PREPARED_CHARS) continue;
    const files = Array.isArray(v.files) ? v.files.filter(isFile) : [];
    if (v.text.trim() === '' && files.length === 0) continue;
    seen.add(v.id);
    out.push({
      id: v.id,
      text: v.text,
      files: files.map(({ path, name, original, bytes }) => ({ path, name, original, bytes })),
      at: typeof v.at === 'number' ? v.at : 0,
    });
    if (out.length === PREPARED_MAX) break;
  }
  return out;
}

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
    const prepared = parsePrepared(v.prepared);
    const at = typeof v.at === 'number' ? v.at : 0;
    if (text === '' && files.length === 0 && picks.length === 0 && prepared.length === 0) continue;
    if (at < now - DRAFT_DAYS * DAY_MS) continue;
    out[id] = {
      text,
      caret: clamp(typeof v.caret === 'number' ? v.caret : text.length, text),
      files,
      ...(picks.length > 0 ? { picks } : {}),
      ...(prepared.length > 0 ? { prepared } : {}),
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
 * other's.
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
  },
  now: number,
  max = 50,
): ChatDrafts {
  const { [id]: was, ...rest } = all;
  const picks = draft.picks ?? [];
  const known = draft.known;
  const others = known ? (was?.prepared ?? []).filter((p) => !known.has(p.id)) : [];
  const prepared = parsePrepared([...(draft.prepared ?? []), ...others]);
  if (draft.text === '' && draft.files.length === 0 && picks.length === 0 && prepared.length === 0)
    return rest;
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
      at: now,
    },
  };
  const ids = Object.keys(next).sort((a, b) => (next[b]?.at ?? 0) - (next[a]?.at ?? 0));
  for (const old of ids.slice(max)) delete next[old];
  return next;
}
