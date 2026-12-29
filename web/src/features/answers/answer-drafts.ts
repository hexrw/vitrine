// An answer half written, kept while the page is open: To do shows one form at a time, so a step to
// the next line and back finds the words and the picks as they were, and its order is held while
// one is there (lib/todo-order.ts). In memory only: a reload starts empty.

export interface AnswerDraft {
  text: string;
  picked: readonly string[];
}

const drafts = new Map<string, AnswerDraft>();

export const draftOf = (key: string | undefined): AnswerDraft | undefined =>
  key === undefined ? undefined : drafts.get(key);

/** Keeps what the box holds; an empty box keeps nothing. */
export function keepDraft(key: string, draft: AnswerDraft): void {
  if (draft.text.trim() === '' && draft.picked.length === 0) drafts.delete(key);
  else drafts.set(key, draft);
}

export const dropDraft = (key: string): void => void drafts.delete(key);
