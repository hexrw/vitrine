// What is written in a session's chat (or the Master page's) and not sent, as the server keeps it (src/core/kept-drafts.ts)
// and as a browser keeps its own copy (web/src/lib/chat-draft.ts): the limits, and reading a list of
// files or prepared prompts back, malformed ones left out. docs/chat.md, "The draft".
import type { KeptDraftFile, KeptPreparedPrompt } from './types.ts';

/** The Master page's draft among the sessions': its one conversation has no hosted session's id. */
export const MASTER_DRAFT = 'master';
/** At most this many sessions picked with @ in the Master page's draft. */
export const PICKS_MAX = 50;
/** A draft not touched for this long is dropped (the server's attachments are not kept longer). */
export const DRAFT_DAYS = 30;
/** A draft's text is at most this long at the server; a longer one stays in its own browser. */
export const DRAFT_TEXT_MAX = 200_000;
/** At most this many files in a draft's box, and in one prepared prompt. */
export const DRAFT_FILES_MAX = 100;
/** At most this many prepared prompts a session. */
export const PREPARED_MAX = 20;
/** A prepared prompt's text is at most this long (the prompt route's own limit). */
export const PREPARED_CHARS = 20_000;

const isFile = (value: unknown): value is KeptDraftFile => {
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

/** A list of attached files read back: malformed ones left out, only a file's own fields kept. */
export function parseFiles(value: unknown): KeptDraftFile[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(isFile)
    .slice(0, DRAFT_FILES_MAX)
    .map(({ path, name, original, bytes }) => ({ path, name, original, bytes }));
}

/** The sessions picked with @ read back (hosted ids): malformed ones left out, each once. */
export function parsePicks(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const ids = value.filter((v): v is string => typeof v === 'string' && v !== '' && v.length <= 64);
  return [...new Set(ids)].slice(0, PICKS_MAX);
}

/** A list of prepared prompts read back: malformed ones left out, the limits kept. */
export function parsePrepared(value: unknown): KeptPreparedPrompt[] {
  if (!Array.isArray(value)) return [];
  const out: KeptPreparedPrompt[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const v = item as Record<string, unknown>;
    if (typeof v.id !== 'string' || v.id === '' || seen.has(v.id)) continue;
    if (typeof v.text !== 'string' || v.text.length > PREPARED_CHARS) continue;
    const files = parseFiles(v.files);
    if (v.text.trim() === '' && files.length === 0) continue;
    seen.add(v.id);
    out.push({ id: v.id, text: v.text, files, at: typeof v.at === 'number' ? v.at : 0 });
    if (out.length === PREPARED_MAX) break;
  }
  return out;
}
