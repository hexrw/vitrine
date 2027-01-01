// The per-file diff viewer: git-diff-view, loaded on its own the first time a file is opened.
import { DiffFile, DiffModeEnum, DiffView, getLang } from '@git-diff-view/react';
import '@git-diff-view/react/styles/diff-view-pure.css';
import { GitCommitHorizontal } from 'lucide-react';
import {
  type ReactNode,
  startTransition,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useDarkMode } from '@/hooks/use-dark-mode';
import { type DiffPiece, diffPieces } from '@/lib/diff';
import { type Lines, linesBetween, type ShownLine, type Side, type Spot } from '@/lib/review';

export type DiffMode = 'unified' | 'split';

/** What stands among the lines of one piece while its lines can be commented on. */
export interface PieceNotes {
  /** The piece's lines, which the taken ones are counted by. */
  lines: readonly ShownLine[];
  /** By side, by the number of the line each stands under. */
  under: Readonly<Record<Side, Readonly<Record<string, ReactNode>>>>;
  /** The lines being commented on. */
  taken: Lines | null;
  /** The one of them that was pressed first: a further press extends from it. */
  first: Spot | null;
}

/** Lines were pressed, or drawn over. `touch`: by a finger or a pen. */
export type OnTake = (piece: number, taken: { first: Spot; lines: Lines; touch: boolean }) => void;

/** A piece's file, highlighted in the page's theme. */
function prepare(piece: DiffPiece, path: string, oldPath: string | null, dark: boolean): DiffFile {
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

/** A piece ready to be drawn, and what it was made from. */
interface Prepared {
  key: string;
  file: DiffFile;
  text: string;
  path: string;
  dark: boolean;
}

/** The line under a pointer, when it is one of this piece's. */
function spotAt(target: Element | null, piece: Element): Spot | null {
  const row = target?.closest<HTMLElement>('tr.diff-line[data-state="diff"]');
  if (!row || !piece.contains(row)) return null;
  // Side by side each column is a table of its own, and a row says whose it is.
  const column = row.dataset.side;
  if (column === 'old' || column === 'new') {
    const line = Number(row.querySelector<HTMLElement>('[data-line-num]')?.dataset.lineNum);
    return line > 0 ? { side: column, line } : null;
  }
  const now = Number(row.querySelector<HTMLElement>('[data-line-new-num]')?.dataset.lineNewNum);
  if (now > 0) return { side: 'new', line: now };
  const before = Number(row.querySelector<HTMLElement>('[data-line-old-num]')?.dataset.lineOldNum);
  return before > 0 ? { side: 'old', line: before } : null;
}

const NUMBER = '.diff-line-num, .diff-line-old-num, .diff-line-new-num';
const draw = ({ data }: { data: ReactNode }) => data;
const entries = (under: Readonly<Record<string, ReactNode>>) =>
  Object.fromEntries(Object.entries(under).map(([line, data]) => [line, { data }]));

/**
 * One piece of it. With `notes`, its lines can be commented on: a mouse takes them by their
 * numbers, drawn over or with Shift, so that the code itself is still selected as text; a finger
 * taps a line anywhere, and another one to take in all between.
 */
function Drawn({
  file,
  split,
  dark,
  wrap,
  notes,
  onTake,
}: {
  file: DiffFile;
  split: boolean;
  dark: boolean;
  wrap: boolean;
  notes: PieceNotes | undefined;
  onTake: (taken: { first: Spot; lines: Lines; touch: boolean }) => void;
}): ReactNode {
  const host = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState<Lines | null>(null);
  const touch = useRef(false);
  const drop = useRef<(() => void) | null>(null);
  useEffect(() => () => drop.current?.(), []);

  const taken = drawn ?? notes?.taken ?? null;
  const [side, from, to] = [taken?.side, taken?.from ?? 0, taken?.to ?? 0];
  // The rows are the library's: the lines taken are marked on them once they stand.
  // biome-ignore lint/correctness/useExhaustiveDependencies: another file or view has other rows
  useLayoutEffect(() => {
    const el = host.current;
    if (!el || !side) return;
    const rows: Element[] = [];
    for (let n = from; n <= to; n++) {
      const number = split
        ? `tr[data-side="${side}"] [data-line-num="${n}"]`
        : `[data-line-${side}-num="${n}"]`;
      const row = el.querySelector(number)?.closest('tr');
      if (row) rows.push(row);
    }
    for (const row of rows) row.setAttribute('data-taken', '');
    return () => {
      for (const row of rows) row.removeAttribute('data-taken');
    };
  }, [side, from, to, split, file, notes]);

  const under = useMemo(
    () => (notes ? { oldFile: entries(notes.under.old), newFile: entries(notes.under.new) } : {}),
    [notes],
  );

  const press = (event: React.PointerEvent) => {
    touch.current = event.pointerType !== 'mouse';
    const el = host.current;
    const target = event.target as Element;
    if (!notes || !el || touch.current || event.button !== 0 || !target.closest(NUMBER)) return;
    const spot = spotAt(target, el);
    if (!spot) return;
    event.preventDefault();
    const first = event.shiftKey && notes.first ? notes.first : spot;
    let lines = linesBetween(notes.lines, first, spot, split);
    setDrawn(lines);
    const move = (e: PointerEvent) => {
      const over = spotAt(document.elementFromPoint(e.clientX, e.clientY), el);
      if (!over) return;
      lines = linesBetween(notes.lines, first, over, split);
      setDrawn(lines);
    };
    const end = (take: boolean) => {
      drop.current?.();
      drop.current = null;
      setDrawn(null);
      if (take) onTake({ first, lines, touch: false });
    };
    const up = () => end(true);
    const cancel = () => end(false);
    const keys = (e: KeyboardEvent) => e.key === 'Escape' && end(false);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', keys);
    drop.current = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', keys);
    };
  };

  const tap = (event: React.MouseEvent) => {
    const el = host.current;
    if (!notes || !el || !touch.current || !document.getSelection()?.isCollapsed) return;
    const spot = spotAt(event.target as Element, el);
    if (!spot) return;
    const first = notes.first ?? spot;
    onTake({ first, lines: linesBetween(notes.lines, first, spot, split), touch: true });
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the file's Comment button and its lines field do the same with the keys
    // biome-ignore lint/a11y/useKeyWithClickEvents: as above
    <div
      ref={host}
      data-takes={notes ? '' : undefined}
      onPointerDown={press}
      onClick={tap}
      className="overflow-hidden rounded-lg border"
    >
      <DiffView
        diffFile={file}
        diffViewMode={split ? DiffModeEnum.Split : DiffModeEnum.Unified}
        diffViewTheme={dark ? 'dark' : 'light'}
        diffViewHighlight
        diffViewWrap={wrap}
        diffViewFontSize={12}
        extendData={under}
        renderExtendLine={draw}
      />
    </div>
  );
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
  notes,
  onTake,
}: {
  text: string;
  path: string;
  oldPath: string | null;
  mode: DiffMode;
  wrap?: boolean;
  onDrawn?: () => void;
  /** By piece (lib/diff.ts diffPieces); none where nothing can be commented on. */
  notes?: readonly PieceNotes[];
  onTake?: OnTake;
}): ReactNode {
  const dark = useDarkMode();
  const pieces = diffPieces(text);
  const [ready, setReady] = useState<Prepared[]>([]);
  const current = (r: Prepared) => r.text === text && r.path === path && r.dark === dark;

  // biome-ignore lint/correctness/useExhaustiveDependencies: pieces follow from text
  useEffect(() => {
    let cancelled = false;
    let timer = 0;
    const done: Prepared[] = [];
    // What is drawn stays until what takes its place is ready: the page does not jump, and a comment
    // being written keeps its box.
    const rest = (old: Prepared[]) =>
      old.filter(
        (r) =>
          r.path === path &&
          pieces.some((p) => p.key === r.key) &&
          !done.some((d) => d.key === r.key),
      );
    setReady(rest);
    const step = () => {
      if (cancelled) return;
      const piece = pieces[done.length];
      if (!piece) return;
      done.push({
        key: piece.key,
        file: prepare(piece, path, oldPath, dark),
        text,
        path,
        dark,
      });
      const snapshot = [...done];
      // A transition: drawing a piece yields to input, and the next piece waits for it.
      startTransition(() => setReady((old) => [...snapshot, ...rest(old)]));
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
  const waiting = pieces.length - ready.filter(current).length;
  const missing = pieces.filter((p) => !shown.has(p.key)).length;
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
              <Drawn
                file={file}
                split={modeOf(index) === 'split'}
                dark={dark}
                wrap={wrap}
                notes={notes?.[index]}
                onTake={(taken) => onTake?.(index, taken)}
              />
            ) : null}
          </div>
        );
      })}
      {missing > 0 && (
        <p role="status" className="text-muted-foreground text-xs">
          Drawing the diff, {missing} {missing === 1 ? 'piece' : 'pieces'} to go…
        </p>
      )}
    </div>
  );
}
