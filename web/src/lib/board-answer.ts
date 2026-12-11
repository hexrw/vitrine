// Which session a board card's Answer answers (docs/sessions.md, "Answering questions from the
// board"): one with a question it recorded still open, or one whose Claude Code question dialog
// waits. A permission prompt, a plan or input waits for the session's own terminal instead.
import type { BoardEntry } from './board';

interface Asks {
  id: string;
  status: string;
  openQuestions?: number;
  needs?: { kind: string } | null;
}

const asks = (s: Asks): boolean =>
  (s.openQuestions ?? 0) > 0 || (s.status === 'waiting' && s.needs?.kind === 'question');

/** The Claude session the card's Answer answers, or null when nothing on it can be answered there. */
export function answerOnCard(entry: BoardEntry): string | null {
  if (entry.kind === 'session') {
    return asks({
      id: entry.session.id,
      status: entry.status,
      openQuestions: entry.openQuestions,
      needs: entry.needs,
    })
      ? entry.session.id
      : null;
  }
  return entry.sessions.find((s) => asks(s))?.id ?? null;
}
