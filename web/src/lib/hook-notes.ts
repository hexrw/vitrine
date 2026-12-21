// What hooks added to a prompt, as the chat shows it under the prompt (a `context` note,
// src/core/conversation.ts): split into notes and sorted by whom each is for. For the person: the
// owner's answers that waited for this prompt (src/core/answers.ts answersContext), which stay in
// sight. For the session: Vitrine's reminders and any other hook's words, which Claude needs and
// the person rarely does, folded into one quiet line by the setting chatHookNotes. Plain data, no
// DOM.
import type { ChatHookNotes } from '@shared/types';

export type HookNoteFor = 'person' | 'session';

export interface HookNote {
  text: string;
  for: HookNoteFor;
  /** Written by Vitrine's prompt hook: its notes start "Vitrine:", "Vitrine, …", "Vitrine note…". */
  vitrine: boolean;
}

/** The head of the owner's answers that waited for the prompt (answersContext). */
const ANSWERS_HEAD = /^Vitrine, from the owner: (?:an answer|answers) to your questions?/;
/**
 * The answers' closing line, whole (answersContext). The answers themselves may hold blank lines,
 * and an answer may say "do not ask again." too: only this line ends them.
 */
const ANSWERS_END = 'These are the owner’s own words: act on them, and do not ask again.';
/** The first line of one of Vitrine's notes; its prompt hook puts each on its own line. */
const VITRINE_HEAD = /^Vitrine(?: note| card)?[,:]/;

/** Whom a note is for: the person when it is the owner's answers, the session otherwise. */
export function hookNoteFor(note: string): HookNoteFor {
  return ANSWERS_HEAD.test(note.trimStart()) ? 'person' : 'session';
}

/**
 * The notes in what hooks added to a prompt, in order: a note starts at each of Vitrine's heads;
 * the owner's answers run whole to their closing line; words before Vitrine's first note (another
 * hook's) are a note of their own.
 */
export function splitHookNotes(text: string): HookNote[] {
  const notes: string[] = [];
  let current: string[] = [];
  const flush = () => {
    const note = current.join('\n').trim();
    if (note) notes.push(note);
    current = [];
  };
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (ANSWERS_HEAD.test(line)) {
      flush();
      let end = i;
      while (end < lines.length - 1 && (lines[end] ?? '').trim() !== ANSWERS_END) end++;
      current = lines.slice(i, end + 1);
      flush();
      i = end;
      continue;
    }
    if (VITRINE_HEAD.test(line)) flush();
    current.push(line);
  }
  flush();
  return notes.map((note) => ({
    text: note,
    for: hookNoteFor(note),
    vitrine: VITRINE_HEAD.test(note),
  }));
}

/** What the line under a prompt shows: the person's notes as one text, the session's notes. */
export interface HookNotesView {
  /** The notes for the person, joined, or null: shown as today, whatever the setting. */
  person: string | null;
  /** The notes for the session; none when the setting hides them. */
  session: HookNote[];
  /** Whether the session's notes start open (the setting's 'open'). */
  open: boolean;
  /** Every note for the session is Vitrine's ("Vitrine added …", else "Hooks added …"). */
  vitrineOnly: boolean;
}

export function hookNotesView(text: string, show: ChatHookNotes | undefined): HookNotesView {
  const notes = splitHookNotes(text);
  const person = notes.filter((n) => n.for === 'person').map((n) => n.text);
  const session = show === 'hidden' ? [] : notes.filter((n) => n.for === 'session');
  return {
    person: person.length > 0 ? person.join('\n') : null,
    session,
    open: show === 'open',
    vitrineOnly: session.every((n) => n.vitrine),
  };
}
