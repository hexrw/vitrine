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
import { toast } from 'sonner';
import { reviewQuery, useReviewWrites } from '@/api/review';
import { readStored, writeStored } from '@/hooks/use-stored';
import { REVIEW } from '@/lib/glossary-review';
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
  /** Writing starts at once: not after a tap, where the keys would cover the lines to choose. */
  focus: boolean;
  /** One press of a line or a button: what was typed into the lines field counts until the next. */
  turn: number;
}

/** A comment on its way from the composer of that press; `why`: it was not saved. */
export interface Sending {
  turn: number;
  text: string;
  why: string | null;
}

/** Where a comment's words are being changed: in the bar's list or among the lines. */
export type EditedAt = 'list' | 'diff';

export interface ReviewTools {
  sessionId: string;
  review: ReviewResponse | undefined;
  /** Those shown among the lines. */
  comments: readonly ShownComment[];
  composing: Composing | null;
  compose: (at: Omit<Composing, 'turn'>) => void;
  setLines: (lines: Taken | null) => void;
  close: () => void;
  sending: Sending | null;
  /** Saves it; true once it is. One that fails says so in its composer, or else in a toast. */
  add: (request: ReviewCommentRequest, turn: number) => Promise<boolean>;
  /** Whether the composer opened by that press is open still. */
  isOpen: (turn: number) => boolean;
  /** The composer of that press is on the page, until what it returns is called. */
  drawn: (turn: number) => () => void;
  /** The words of the composer, kept while it is closed, moved or the page is left. */
  words: () => string;
  keepWords: (words: string) => void;
  /** The comments not sent yet whose words are being changed. */
  editing: ReadonlyMap<string, EditedAt>;
  /** Null: no more, and its new words are dropped. */
  setEditing: (id: string, at: EditedAt | null) => void;
  /** Its new words, kept while its file or the list is closed. */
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
  const [editing, setEditing] = useState<ReadonlyMap<string, EditedAt>>(() => new Map());
  const [sending, setSending] = useState<Sending | null>(null);
  const turn = useRef(0);
  const open = useRef<number | null>(null);
  const onPage = useRef<number | null>(null);
  const edited = useRef(new Map<string, string>());
  const stored = `vitrine.review-words.${sessionId}`;
  const comments = useMemo(() => shownComments(review), [review]);

  const setFile = (key: string, open: boolean) =>
    setOpenFiles((old) => {
      const next = new Set(old);
      if (open) next.add(key);
      else next.delete(key);
      return next;
    });

  const words = () => readStored(stored) ?? '';
  const keepWords = (words: string) => {
    if (words) writeStored(stored, words);
    else {
      try {
        localStorage.removeItem(stored);
      } catch {
        // Nothing was kept then.
      }
    }
  };
  /** For one whose composer is gone: the toast has its words. */
  const offerAgain = (request: ReviewCommentRequest, error: Error) => {
    let tried = false;
    toast.error(REVIEW.notSaved, {
      description: error.message,
      duration: Number.POSITIVE_INFINITY,
      action: {
        label: REVIEW.tryAgain,
        onClick: () => {
          if (tried) return;
          tried = true;
          writes.add.mutateAsync(request).catch((error) => offerAgain(request, error));
        },
      },
    });
  };
  const add: ReviewTools['add'] = async (request, turn) => {
    const { text } = request;
    const settle = (next: Sending | null) => setSending((now) => (now?.turn === turn ? next : now));
    setSending({ turn, text, why: null });
    // Another line can be pressed before the answer: that composer begins empty, and stays.
    keepWords('');
    try {
      await writes.add.mutateAsync(request);
      settle(null);
      return true;
    } catch (error) {
      const why = (error as Error).message;
      const own = open.current === turn && words() === '';
      settle(own ? { turn, text, why } : null);
      if (!own) offerAgain(request, error as Error);
      else {
        keepWords(text);
        if (onPage.current !== turn) {
          toast.error(REVIEW.notSaved, { description: `${REVIEW.wordsKept} ${why}` });
        }
      }
      return false;
    }
  };
  const drafts = review?.draft?.comments;
  const edits = useMemo(
    () => new Map([...editing].filter(([id]) => drafts?.some((c) => c.id === id))),
    [editing, drafts],
  );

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
    close: () => {
      open.current = null;
      setComposing(null);
    },
    sending,
    add,
    isOpen: (one) => open.current === one,
    drawn: (one) => {
      onPage.current = one;
      return () => {
        if (onPage.current === one) onPage.current = null;
      };
    },
    words,
    keepWords,
    editing: edits,
    setEditing: (id, at) => {
      if (at === null) edited.current.delete(id);
      setEditing((old) => {
        const next = new Map(old);
        if (at === null) next.delete(id);
        else next.set(id, at);
        return next;
      });
    },
    edited: (id) => edited.current.get(id) ?? null,
    keepEdited: (id, words) => {
      edited.current.set(id, words);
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
