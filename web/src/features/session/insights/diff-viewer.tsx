// The per-file diff viewer: git-diff-view, loaded on its own the first time a file is opened.
import { DiffFile, DiffModeEnum, DiffView, getLang } from '@git-diff-view/react';
import '@git-diff-view/react/styles/diff-view-pure.css';
import { GitCommitHorizontal } from 'lucide-react';
import { type ReactNode, startTransition, useEffect, useState } from 'react';
import { useDarkMode } from '@/hooks/use-dark-mode';
import { chunkDiff, splitCommits } from '@/lib/diff';

export type DiffMode = 'unified' | 'split';

/** Lines per piece: each piece is prepared and shown in a task of its own, so none runs long. */
const PIECE_LINES = 240;

interface Piece {
  key: string;
  /** The commit it belongs to, shown above its first piece (commits mode). */
  sha: string | null;
  subject: string | null;
  first: boolean;
  diff: string;
}

function piecesOf(text: string): Piece[] {
  return splitCommits(text).flatMap((part, p) =>
    chunkDiff(part.diff, PIECE_LINES).map((diff, i) => ({
      key: `${p}:${i}`,
      sha: part.sha,
      subject: part.subject,
      first: i === 0,
      diff,
    })),
  );
}

/** A piece's file, highlighted in the page's theme. */
function prepare(piece: Piece, path: string, oldPath: string | null, dark: boolean): DiffFile {
  const lang = getLang(path);
  const file = new DiffFile(
    oldPath ?? path,
    '',
    path,
    '',
    [piece.diff],
    getLang(oldPath ?? path),
    lang,
  );
  file.initTheme(dark ? 'dark' : 'light');
  file.init();
  file.buildSplitDiffLines();
  file.buildUnifiedDiffLines();
  return file;
}

/**
 * One file's diff, unified or side by side, with syntax highlighting. A long
 * diff is cut between hunks into pieces that are prepared and drawn one task
 * at a time; in 'commits' mode each commit gets its hash and subject above it.
 * `wrap`: long lines go on under themselves, for where all of it must be in view;
 * `onDrawn` is told once every piece stands on the page.
 */
export default function DiffViewer({
  text,
  path,
  oldPath,
  mode,
  wrap = false,
  onDrawn,
}: {
  text: string;
  path: string;
  oldPath: string | null;
  mode: DiffMode;
  wrap?: boolean;
  onDrawn?: () => void;
}): ReactNode {
  const dark = useDarkMode();
  const pieces = piecesOf(text);
  const [ready, setReady] = useState<{ key: string; file: DiffFile }[]>([]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: pieces follow from text
  useEffect(() => {
    let cancelled = false;
    let timer = 0;
    const done: { key: string; file: DiffFile }[] = [];
    setReady([]);
    const step = () => {
      if (cancelled) return;
      const piece = pieces[done.length];
      if (!piece) return;
      done.push({ key: piece.key, file: prepare(piece, path, oldPath, dark) });
      const snapshot = [...done];
      // A transition: drawing a piece yields to input, and the next piece waits for it.
      startTransition(() => setReady(snapshot));
      timer = window.setTimeout(step, 16);
    };
    timer = window.setTimeout(step, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [text, path, oldPath, dark]);

  // A new view (unified, side by side) reaches the pieces one at a time, as they were drawn.
  const [view, setView] = useState({ mode, previous: mode, switched: Number.POSITIVE_INFINITY });
  if (view.mode !== mode) setView({ mode, previous: view.mode, switched: 0 });
  useEffect(() => {
    if (view.switched >= ready.length) {
      // Done: pieces drawn from now on take the new view at once.
      if (Number.isFinite(view.switched)) {
        setView((v) => ({ ...v, switched: Number.POSITIVE_INFINITY }));
      }
      return;
    }
    const timer = window.setTimeout(
      () => startTransition(() => setView((v) => ({ ...v, switched: v.switched + 1 }))),
      16,
    );
    return () => window.clearTimeout(timer);
  }, [view, ready.length]);
  const modeOf = (index: number) => (index < view.switched ? view.mode : view.previous);

  const shown = new Map(ready.map((r) => [r.key, r.file]));
  const waiting = pieces.length - ready.length;
  useEffect(() => {
    if (waiting === 0) onDrawn?.();
  }, [waiting, onDrawn]);
  return (
    <div className="diff-host grid gap-2">
      {pieces.map((piece, index) => {
        const file = shown.get(piece.key);
        return (
          <div key={piece.key} className="grid gap-1.5">
            {piece.first && piece.sha && (
              <p className="flex min-w-0 items-center gap-2 pt-1 text-muted-foreground text-xs">
                <GitCommitHorizontal aria-hidden="true" className="size-3.5 shrink-0" />
                <code className="font-mono">{piece.sha.slice(0, 9)}</code>
                <span className="min-w-0 truncate text-foreground">{piece.subject}</span>
              </p>
            )}
            {file ? (
              <div className="overflow-hidden rounded-lg border">
                <DiffView
                  diffFile={file}
                  diffViewMode={
                    modeOf(index) === 'split' ? DiffModeEnum.Split : DiffModeEnum.Unified
                  }
                  diffViewTheme={dark ? 'dark' : 'light'}
                  diffViewHighlight
                  diffViewWrap={wrap}
                  diffViewFontSize={12}
                />
              </div>
            ) : null}
          </div>
        );
      })}
      {waiting > 0 && (
        <p role="status" className="text-muted-foreground text-xs">
          Drawing the diff, {waiting} {waiting === 1 ? 'piece' : 'pieces'} to go…
        </p>
      )}
    </div>
  );
}
