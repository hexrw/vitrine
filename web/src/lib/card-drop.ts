// A file let go on a session's card (docs/chat.md, "A file carried to another session") goes into
// that session's draft while no box of it is drawn here: the draft as its box would have it, the
// file put in, and taken out again by Undo. The draft is the server's and this browser has a copy
// (lib/chat-draft.ts), so what was written here and has not reached the server yet is not lost, and
// what another device wrote meanwhile is never written over. Plain data.
import type { KeptDraft, KeptDraftInput } from '@shared/types';
import {
  type ChatDraft,
  type ChatDrafts,
  type DraftFile,
  keepDraft,
  type PreparedPrompt,
} from './chat-draft';
import { settleText } from './draft-sync';
import { spaced, without } from './drops';

/** What a session's box would hold, were it opened now. */
export interface HeldDraft {
  text: string;
  caret: number;
  files: readonly DraftFile[];
  prepared: readonly PreparedPrompt[];
  /** The prepared prompts are this browser's and wait to be saved too. */
  preparedToo: boolean;
}

/**
 * The draft of a session, from this browser's copy and the server's, by the rule its box opens with
 * (settleText). Null when the box would ask which of two texts to keep: only its owner can say.
 */
export function heldDraft(
  copy: ChatDraft | null,
  kept: KeptDraft | null,
  page: string,
): HeldDraft | null {
  const server: KeptDraft = kept ?? {
    text: '',
    caret: 0,
    files: [],
    prepared: [],
    textAt: 0,
    page: '',
  };
  const theirs: HeldDraft = {
    text: server.text,
    caret: server.caret,
    files: server.files,
    prepared: server.prepared,
    preparedToo: false,
  };
  if (!copy) return theirs;
  const unsent = copy.unsent === true || copy.from === undefined;
  const step = settleText(
    {
      text: copy.text,
      files: copy.files,
      from: copy.from ?? null,
      unsent,
      typed: false,
      at: copy.at,
      opening: true,
      cursor: false,
      page,
    },
    server,
  );
  if (step === 'ask') return null;
  const mine = copy.prepared ?? [];
  const lists =
    unsent && mine.length > 0
      ? { prepared: mine, preparedToo: true }
      : { prepared: server.prepared };
  if (step === 'send')
    return { ...theirs, text: copy.text, caret: copy.caret, files: copy.files, ...lists };
  return { ...theirs, ...lists };
}

/** With files attached, and the paths of others (`words`) after the text. */
export function withDropped(
  held: HeldDraft,
  files: readonly DraftFile[],
  words: string,
): HeldDraft {
  const end = held.text.length;
  const text = words ? held.text + spaced(held.text, words, end, end) : held.text;
  return {
    ...held,
    text,
    caret: words ? text.length : held.caret,
    files: [...held.files, ...files],
  };
}

/** Without them again; null when none of it is there any more: the message was sent, or changed. */
export function withoutDropped(
  held: HeldDraft,
  names: readonly string[],
  words: string,
): HeldDraft | null {
  const files = held.files.filter((f) => !names.includes(f.name));
  const text = words ? without(held.text, words) : held.text;
  if (files.length === held.files.length && text === held.text) return null;
  return { ...held, text, caret: Math.min(held.caret, text.length), files };
}

/** What is saved at the server for it. */
export const draftInput = (held: HeldDraft): Omit<KeptDraftInput, 'page'> => ({
  text: held.text,
  caret: held.caret,
  files: [...held.files],
  ...(held.preparedToo
    ? { prepared: [...held.prepared], known: held.prepared.map((p) => p.id) }
    : {}),
});

/** This browser's copies with that one level with what the server answered (null: nothing kept). */
export const copyKept = (
  all: ChatDrafts,
  id: string,
  kept: KeptDraft | null,
  now: number,
): ChatDrafts =>
  keepDraft(
    all,
    id,
    {
      text: kept?.text ?? '',
      caret: kept?.caret ?? 0,
      files: kept?.files ?? [],
      prepared: kept?.prepared ?? [],
      level: { from: kept?.textAt ?? 0, unsent: false },
    },
    now,
  );
