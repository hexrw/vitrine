// What the Changes of a session's page share while the owner comments on them (docs/reviews.md):
// the comments, the one composer that is open and the words in it, which files are open, and the
// comment that is being looked for.
import type {
  DiffRepository,
  ReviewComment,
  ReviewCommentRequest,
  ReviewResponse,
} from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { createContext, useContext, useMemo, useRef, useState } from 'react';
import { reviewQuery, useReviewWrites } from '@/api/review';
import { readStored, writeStored } from '@/hooks/use-stored';
import {
  fileKey,
  type Section,
  type ShownComment,
  type Spot,
  sectionOf,
  shownComments,
  type Taken,
} from '@/lib/review';

/** Where a comment is being written. */
export interface Composing {
  /** The file's key in its list (fileKey). */
  file: string;
  /** What the request says beside the lines and the words. */
  on: Pick<ReviewCommentRequest, 'repository' | 'path' | 'place' | 'sha' | 'since'>;
  /** The line that was pressed first, which another press extends from. */
  first: Spot | null;
  /** Null: the whole file. */
  lines: Taken | null;
  /**
   * The lines as they were pressed: it stands under these, whatever the field says since. Null: it
   * was opened for the file, and stands over its diff.
   */
  at: Taken | null;
  /**
   * Writing starts at once, and goes on when the diff is drawn anew: not after a tap, where the
   * keys would cover the lines to choose.
   */
  focus: boolean;
  /** One press of a line or a button: what was typed into the lines field counts until the next. */
  turn: number;
}

/** The comment whose words are being changed, and where: in the bar's list or among the lines. */
export interface Editing {
  id: string;
  at: 'list' | 'diff';
}

export interface ReviewTools {
  sessionId: string;
  review: ReviewResponse | undefined;
  /** Those shown among the lines. */
  comments: readonly ShownComment[];
  composing: Composing | null;
  compose: (at: Omit<Composing, 'turn'>) => void;
  setLines: (lines: Taken | null) => void;
  /** The box has the focus now, which it keeps. */
  writing: () => void;
  close: () => void;
  /** Whether the composer opened by that press is open still. */
  isOpen: (turn: number) => boolean;
  /** The words of the composer, kept while it is closed, moved or the page is left. */
  words: () => string;
  keepWords: (words: string) => void;
  /** Of a comment not sent yet, as long as there is one. */
  editing: Editing | null;
  setEditing: (editing: Editing | null) => void;
  /** Its new words, kept while the diff is drawn anew or the list is closed. */
  edited: (id: string) => string | null;
  keepEdited: (id: string, words: string) => void;
  writes: ReturnType<typeof useReviewWrites>;
  openFiles: ReadonlySet<string>;
  setFile: (key: string, open: boolean) => void;
  /** The comment to bring into view once it is drawn. */
  target: string | null;
  reveal: (comment: ReviewComment) => void;
  reached: () => void;
}

const ReviewContext = createContext<ReviewTools | null>(null);
export const ReviewProvider = ReviewContext.Provider;

export function useReview(): ReviewTools {
  const tools = useContext(ReviewContext);
  if (!tools) throw new Error('comments on changes are drawn inside the Changes');
  return tools;
}

/** `repositories`: as the diff that is shown has them, for finding a comment's file. */
export function useReviewTools(
  sessionId: string,
  repositories: readonly DiffRepository[],
  several: boolean,
): ReviewTools {
  const review = useQuery(reviewQuery(sessionId)).data;
  const writes = useReviewWrites(sessionId);
  const [composing, setComposing] = useState<Composing | null>(null);
  const [openFiles, setOpenFiles] = useState<ReadonlySet<string>>(() => new Set());
  const [target, setTarget] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const turn = useRef(0);
  const open = useRef<number | null>(null);
  const edited = useRef<{ id: string; words: string } | null>(null);
  const stored = `vitrine.review-words.${sessionId}`;
  const comments = useMemo(() => shownComments(review), [review]);

  const setFile = (key: string, open: boolean) =>
    setOpenFiles((old) => {
      const next = new Set(old);
      if (open) next.add(key);
      else next.delete(key);
      return next;
    });

  return {
    sessionId,
    review,
    comments,
    composing,
    compose: (at) => {
      turn.current++;
      open.current = turn.current;
      setComposing({ ...at, turn: turn.current });
    },
    setLines: (lines) => setComposing((now) => now && { ...now, lines }),
    writing: () => setComposing((now) => (now && !now.focus ? { ...now, focus: true } : now)),
    close: () => {
      open.current = null;
      setComposing(null);
    },
    isOpen: (one) => open.current === one,
    words: () => readStored(stored) ?? '',
    keepWords: (words) => {
      if (words) writeStored(stored, words);
      else {
        try {
          localStorage.removeItem(stored);
        } catch {
          // Nothing was kept then.
        }
      }
    },
    editing: editing && review?.draft?.comments.some((c) => c.id === editing.id) ? editing : null,
    setEditing: (next) => {
      if (next?.id !== edited.current?.id) edited.current = null;
      setEditing(next);
    },
    edited: (id) => (edited.current?.id === id ? edited.current.words : null),
    keepEdited: (id, words) => {
      edited.current = { id, words };
    },
    writes,
    openFiles,
    setFile,
    target,
    reveal: (comment) => {
      const repo = repositories.find((r) => r.repository === comment.repository);
      if (!repo) return;
      const in_ = (files: DiffRepository['files']) => files.some((f) => f.path === comment.path);
      const section: Section | null = repo.since
        ? in_(repo.files)
          ? 'since'
          : null
        : sectionOf(comment.place, {
            committed: in_(repo.files),
            uncommitted: in_(repo.uncommitted),
          });
      if (!section) return;
      setFile(fileKey(several ? repo.repository : null, section, comment.path), true);
      setTarget(comment.id);
    },
    reached: () => setTarget(null),
  };
}
