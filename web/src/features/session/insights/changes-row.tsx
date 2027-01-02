import type { DiffFile, DiffRepository, DiffResponse } from '@shared/types';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, GitBranch, GitCommitHorizontal, MessageSquare } from 'lucide-react';
import { lazy, type ReactNode, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { diffQuery, fileDiffQuery } from '@/api/page-queries';
import { diffSinceQuery } from '@/api/review';
import { Button } from '@/components/ui/button';
import { useIsMobile } from '@/hooks/use-mobile';
import { useNow } from '@/hooks/use-now';
import { useStored } from '@/hooks/use-stored';
import { loadDiffViewer } from '@/lazy';
import { diffPieces, FILE_STATUS, repositoriesOf, splitPath, unavailableText } from '@/lib/diff';
import { ago } from '@/lib/format';
import { REVIEW } from '@/lib/glossary-review';
import {
  belowChange,
  fileKey,
  type Piece,
  type Section,
  type Side,
  sectionOf,
  shownLines,
  spotOf,
  takenNow,
} from '@/lib/review';
import { cn } from '@/lib/utils';
import type { Commenting, PieceNotes } from './diff-viewer';
import { OpenFile } from './open-file';
import { Chips, RowError, RowLoading } from './parts';
import { LastReview, ReviewBar } from './review-bar';
import { CommentCard } from './review-comment';
import { ReviewComposer } from './review-composer';
import { ReviewProvider, useReview, useReviewTools } from './review-tools';
import { Stand, Steady, SteadyBoxes } from './steady';

type DiffMode = 'unified' | 'split';

const DiffViewer = lazy(loadDiffViewer);

const SHOWN = 100;

const STATUS_CLASS: Record<string, string> = {
  A: 'text-(--code-inserted)',
  U: 'text-(--code-inserted)',
  D: 'text-(--code-deleted)',
};

const n = (value: number) => value.toLocaleString('en-US');

/** Which list a file is in, and how its diff is asked for. */
interface ListOf {
  sessionId: string;
  section: Section;
  /** As the file endpoint takes it; null for the repository the diff shows first on its own. */
  repository: string | null;
  /** The repository's folder, as shown. */
  folder: string | null;
  head: string | null;
  /** The review it is compared with (`since`), and what the repository held then. */
  since: string | null;
  tree: string | null;
}

const fileQuery = (list: ListOf, path: string) =>
  fileDiffQuery(
    list.sessionId,
    path,
    list.section === 'uncommitted',
    list.head,
    list.repository,
    list.since ? { review: list.since, tree: list.tree } : null,
  );

/** The comments on a file that stand in this list. */
function useFileComments(list: ListOf, file: DiffFile, elsewhere: boolean) {
  const { comments } = useReview();
  const { section, folder } = list;
  return comments.filter(({ comment }) => {
    if (comment.repository !== folder || comment.path !== file.path) return false;
    if (section === 'since') return true;
    const has = {
      committed: section === 'committed' || elsewhere,
      uncommitted: section === 'uncommitted' || elsewhere,
    };
    return sectionOf(comment.place, has) === section;
  });
}

/** Where a comment stands; the one that is looked for comes into view there. */
function CommentStand({ id }: { id: string }) {
  const { target, reached } = useReview();
  const place = useRef<HTMLDivElement>(null);
  const wanted = target === id;
  useEffect(() => {
    if (!wanted) return;
    const card = place.current?.querySelector<HTMLElement>('[data-review-comment]');
    card?.scrollIntoView({ block: 'center' });
    card?.focus({ preventScroll: true });
    reached();
  }, [wanted, reached]);
  return (
    <div ref={place}>
      <Stand name={id} />
    </div>
  );
}

/** Where a comment is written. After a tap too it comes into view: it may have opened under the bar. */
const ComposerStand = ({ name }: { name: string }) => (
  <Stand
    name={name}
    onFirst={(box) => box.querySelector('form')?.scrollIntoView({ block: 'nearest' })}
  />
);

/** What a file's diff says, when it has lines; why not otherwise. */
function FileDiff({
  list,
  file,
  mode,
  elsewhere,
}: {
  list: ListOf;
  file: DiffFile;
  mode: DiffMode;
  /** The file is in the other list of its repository too. */
  elsewhere: boolean;
}) {
  // Asked again as the session goes on: what stands is shown until the answer is there.
  const { data, error, refetch } = useQuery({
    ...fileQuery(list, file.path),
    placeholderData: keepPreviousData,
  });
  const comments = useFileComments(list, file, elsewhere);
  const { composing, compose } = useReview();
  const key = fileKey(list.repository, list.section, file.path);
  const text = data?.diff ?? '';
  const pieces = useMemo(
    () => diffPieces(text).map((p) => ({ sha: p.sha, lines: shownLines(p.diff) })),
    [text],
  );
  const mine = composing?.file === key ? composing : null;

  const sha = mine?.on.sha ?? null;
  const standsIn = (pieces: readonly Piece[]) => (mine?.at ? takenNow(pieces, sha, mine.at) : null);
  const takenIn = (pieces: readonly Piece[]) =>
    mine?.lines ? takenNow(pieces, sha, mine.lines) : null;
  const spotIn = (pieces: readonly Piece[], { comment }: (typeof comments)[number]) =>
    spotOf(comment, list.section, pieces);
  const stands = standsIn(pieces);
  const composer = mine && `composer ${mine.turn}`;
  // Those whose lines this diff does not show stand over it, with the lines they are on.
  const over = comments.filter((shown) => !spotIn(pieces, shown));

  const notes: Commenting['notes'] = (pieces) => {
    const stands = standsIn(pieces);
    const taken = takenIn(pieces);
    const by = stands && mine?.at ? stands.lines.from - mine.at.from : 0;
    const out = pieces.map((_, i): PieceNotes => {
      const first = stands?.piece === i ? (mine?.first ?? null) : null;
      return {
        under: { old: {}, new: {} },
        taken: taken?.piece === i ? taken.lines : null,
        // It moved with the lines; the other side's number says nothing then.
        first:
          first && by !== 0 && first.side !== stands?.lines.side
            ? null
            : first && { side: first.side, line: first.line + by },
      };
    });
    const put = (piece: number, side: Side, line: number, what: ReactNode) => {
      const under = out[piece]?.under[side];
      if (under) under[line] = [...(under[line] ?? []), what];
    };
    for (const shown of comments) {
      const spot = spotIn(pieces, shown);
      if (!spot) continue;
      const at = mode === 'unified' ? belowChange(pieces[spot.piece]?.lines ?? [], spot) : spot;
      const { id } = shown.comment;
      put(spot.piece, at.side, at.line, <CommentStand key={id} id={id} />);
    }
    if (stands && composer) {
      const { side, to } = stands.lines;
      put(stands.piece, side, to, <ComposerStand key={composer} name={composer} />);
    }
    return out;
  };

  const onTake: Commenting['onTake'] = ({ sha }, { first, at, touch }) =>
    compose({
      file: key,
      on: {
        repository: list.repository,
        path: file.path,
        place: sha ? 'commit' : list.section,
        sha,
        since: list.since,
      },
      first,
      lines: at,
      at,
      focus: !touch,
    });

  if (!data) {
    return error ? (
      <RowError what="this file's diff" error={error} onRetry={() => void refetch()} />
    ) : (
      <RowLoading lines={4} label="Loading the diff" />
    );
  }
  const plain = (words: string) => <p className="text-muted-foreground text-sm">{words}</p>;
  // The ones to send over the diff; what was sent is read after it.
  const cards = (some: typeof over) =>
    some.map(({ comment }) => <CommentStand key={comment.id} id={comment.id} />);
  return (
    <div className="grid min-w-0 gap-2">
      {comments.map((shown) => (
        <Steady key={shown.comment.id} name={shown.comment.id}>
          <CommentCard shown={shown} place={over.includes(shown) ? 'file' : 'lines'} />
        </Steady>
      ))}
      {mine && composer && (
        <Steady key={composer} name={composer}>
          <ReviewComposer
            shown={pieces.filter((p) => p.sha === sha).flatMap((p) => p.lines)}
            now={takenIn(pieces)?.lines ?? null}
          />
        </Steady>
      )}
      {composer && !stands && (
        <div className="overflow-clip rounded-lg border [&_form]:border-y-0">
          <ComposerStand key={composer} name={composer} />
        </div>
      )}
      {cards(over.filter((c) => c.draft))}
      {data.state === 'unavailable' ? (
        plain(data.reason ? unavailableText(data.reason) : 'This diff cannot be shown.')
      ) : data.binary || !data.diff ? (
        plain(
          data.binary
            ? 'A binary file: there are no lines to compare.'
            : 'No lines changed: the file was renamed, copied or changed mode only.',
        )
      ) : (
        <>
          {data.truncated && (
            <p className="text-muted-foreground text-xs">
              This diff is long; it is cut after its first 256 KB.
            </p>
          )}
          <Suspense fallback={<RowLoading lines={4} label="Loading the diff viewer" />}>
            <DiffViewer
              text={data.diff}
              path={file.path}
              oldPath={file.oldPath}
              mode={mode}
              wrap={mode === 'unified'}
              commenting={{ pieces, notes, onTake }}
            />
          </Suspense>
        </>
      )}
      {cards(over.filter((c) => !c.draft))}
    </div>
  );
}

function FileRow({
  list,
  file,
  mode,
  elsewhere,
}: {
  list: ListOf;
  file: DiffFile;
  mode: DiffMode;
  elsewhere: boolean;
}) {
  const queryClient = useQueryClient();
  const { openFiles, setFile, compose } = useReview();
  const comments = useFileComments(list, file, elsewhere).length;
  const key = fileKey(list.repository, list.section, file.path);
  const open = openFiles.has(key);
  const status = FILE_STATUS[file.status] ?? { letter: '?', word: file.status };
  const { dir, name } = splitPath(file.path);
  // As the pointer comes, the diff and the viewer start loading, so opening shows them.
  const warm = () => {
    void loadDiffViewer();
    if (!file.binary) {
      void queryClient.prefetchQuery(fileQuery(list, file.path));
    }
  };
  return (
    <li data-file={file.path}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setFile(key, !open)}
        onPointerEnter={warm}
        onFocus={warm}
        className="group/file flex min-h-(--row-h) w-full min-w-0 items-center gap-2.5 rounded-lg px-2 py-1 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronRight
          aria-hidden="true"
          className="size-3.5 shrink-0 text-muted-foreground group-aria-expanded/file:rotate-90"
        />
        <span
          title={status.word}
          className={cn(
            'grid size-4 shrink-0 place-items-center font-mono text-xs',
            STATUS_CLASS[status.letter] ?? 'text-muted-foreground',
          )}
        >
          {status.letter}
          <span className="sr-only"> {status.word}</span>
        </span>
        <span className="min-w-0 flex-1 truncate font-mono text-sm" title={file.path}>
          {file.oldPath && file.oldPath !== file.path && (
            <span className="text-muted-foreground">{file.oldPath} → </span>
          )}
          <span className="text-muted-foreground">{dir}</span>
          {name}
        </span>
        {comments > 0 && (
          <span
            title={REVIEW.count(comments)}
            className="flex shrink-0 items-center gap-1 text-muted-foreground text-xs tabular-nums"
          >
            <MessageSquare aria-hidden="true" className="size-3.5" />
            <span aria-hidden="true">{comments}</span>
            <span className="sr-only">{REVIEW.count(comments)}</span>
          </span>
        )}
        <span className="shrink-0 text-xs tabular-nums">
          {file.binary ? (
            <span className="text-muted-foreground">binary</span>
          ) : file.added === null ? (
            <span className="text-muted-foreground">–</span>
          ) : (
            <>
              <span className="text-[#1c6b33] dark:text-[#7ee2a0]">+{n(file.added)}</span>{' '}
              <span className="text-destructive">−{n(file.removed ?? 0)}</span>
            </>
          )}
        </span>
      </button>
      {open && (
        <div className="pt-1 pr-2 pb-3 pl-2 sm:pl-7">
          <div className="-ml-2.5 flex flex-wrap gap-1 pb-1">
            <Button
              variant="ghost"
              size="sm"
              className="pointer-coarse:min-h-11"
              aria-label={REVIEW.commentOn(file.path)}
              onClick={() =>
                compose({
                  file: key,
                  on: {
                    repository: list.repository,
                    path: file.path,
                    place: list.section,
                    sha: null,
                    since: list.since,
                  },
                  first: null,
                  lines: null,
                  at: null,
                  focus: true,
                })
              }
            >
              <MessageSquare aria-hidden="true" />
              {REVIEW.onFile}
            </Button>
            <OpenFile sessionId={list.sessionId} file={file} folder={list.folder} />
          </div>
          <SteadyBoxes>
            <FileDiff list={list} file={file} mode={mode} elsewhere={elsewhere} />
          </SteadyBoxes>
        </div>
      )}
    </li>
  );
}

function FileList({
  list,
  files,
  others,
  mode,
}: {
  list: ListOf;
  files: readonly DiffFile[];
  /** The other list of the same repository. */
  others: readonly DiffFile[];
  mode: DiffMode;
}) {
  const { openFiles } = useReview();
  const [all, setAll] = useState(false);
  const isOpen = (f: DiffFile) => openFiles.has(fileKey(list.repository, list.section, f.path));
  // One that was opened from a comment is shown wherever it stands in the list.
  const shown = files.filter((f, i) => all || i < SHOWN || isOpen(f));
  return (
    <>
      <ul className="-mx-2 grid">
        {shown.map((file) => (
          <FileRow
            key={file.path}
            list={list}
            file={file}
            mode={mode}
            elsewhere={others.some((f) => f.path === file.path)}
          />
        ))}
      </ul>
      {files.length > SHOWN && (
        <Button
          variant="ghost"
          size="sm"
          className="justify-self-start"
          onClick={() => setAll((a) => !a)}
        >
          {all ? 'Show fewer' : `Show all ${n(files.length)} files`}
        </Button>
      )}
    </>
  );
}

function Where({ diff, showRepository }: { diff: DiffRepository; showRepository: boolean }) {
  const commits = `${n(diff.commits)} ${diff.commits === 1 ? 'commit' : 'commits'}`;
  return (
    <div className="grid gap-0.5 text-sm">
      {diff.source === 'branch' ? (
        <p className="flex min-w-0 flex-wrap items-center gap-x-1.5">
          <GitBranch aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="break-all font-semibold">{diff.branch ?? 'Its branch'}</span>
          <span className="text-muted-foreground">
            {commits} past{' '}
            {diff.base ? <span className="text-foreground">{diff.base}</span> : 'its base'}
          </span>
        </p>
      ) : (
        <p className="flex min-w-0 flex-wrap items-center gap-x-1.5">
          <GitCommitHorizontal
            aria-hidden="true"
            className="size-3.5 shrink-0 text-muted-foreground"
          />
          <span className="font-semibold">The session's own {commits}</span>
          <span className="break-all text-muted-foreground">
            {diff.branch ? `on ${diff.branch}, added up` : 'added up'}
          </span>
        </p>
      )}
      {showRepository && diff.repository && (
        <p className="break-all text-muted-foreground text-xs">{diff.repository}</p>
      )}
    </div>
  );
}

/** One repository's changes: where they are, its committed files, then what is not committed. */
function RepositoryChanges({
  sessionId,
  diff,
  repository,
  mode,
  withWhere,
  since,
}: {
  sessionId: string;
  diff: DiffRepository;
  /** As the file endpoint takes it; null for the repository the diff shows first on its own. */
  repository: string | null;
  mode: DiffMode;
  /** Whether to say where the changes are (the page says it above for a single repository). */
  withWhere: boolean;
  /** The review these are compared with, when they are. */
  since: string | null;
}) {
  const label = `${sessionId}-${diff.repository ?? 'repository'}-uncommitted`;
  if (diff.state === 'unavailable') {
    return (
      <p className="max-w-[70ch] text-muted-foreground text-sm">
        {diff.reason ? unavailableText(diff.reason) : 'These changes cannot be shown.'}
      </p>
    );
  }
  // A repository the review did not see is shown whole, as it is without one.
  const compared = diff.since ? since : null;
  const leftOut = diff.since?.leftOut ?? 0;
  const left = leftOut > 0 && (
    <p className="text-muted-foreground text-xs">{REVIEW.leftOut(leftOut)}</p>
  );
  if (diff.files.length === 0 && diff.uncommitted.length === 0) {
    return (
      <>
        <p className="text-muted-foreground text-sm">
          {compared ? REVIEW.nothingSince : 'No changes on record here.'}
        </p>
        {left}
      </>
    );
  }
  const list: ListOf = {
    sessionId,
    section: compared ? 'since' : 'committed',
    repository,
    folder: diff.repository,
    head: diff.headSha,
    since: compared,
    tree: diff.since?.tree ?? null,
  };
  return (
    <>
      {withWhere && <Where diff={diff} showRepository={false} />}
      {left}
      {diff.files.length > 0 && (
        <section
          aria-label={compared ? REVIEW.since : 'Committed changes'}
          className="grid grid-cols-[minmax(0,1fr)] gap-1"
        >
          {diff.filesTotal > diff.files.length && (
            <p className="text-muted-foreground text-xs">
              The first {n(diff.files.length)} of {n(diff.filesTotal)} files.
            </p>
          )}
          <FileList list={list} files={diff.files} others={diff.uncommitted} mode={mode} />
        </section>
      )}
      {diff.uncommitted.length > 0 && (
        <section aria-labelledby={label} className="grid grid-cols-[minmax(0,1fr)] gap-1">
          <h4 id={label} className="font-semibold text-sm">
            Not committed yet{' '}
            <span className="font-normal text-muted-foreground">{diff.uncommitted.length}</span>
          </h4>
          <FileList
            list={{ ...list, section: 'uncommitted' }}
            files={diff.uncommitted}
            others={diff.files}
            mode={mode}
          />
        </section>
      )}
    </>
  );
}

/** A repository's folder name, the part people say: "~/Work/vitrine" is "vitrine". */
const folderName = (path: string | null) =>
  path ? (path.replace(/\/+$/, '').split('/').pop() ?? path) : 'Repository';

/**
 * The session's code changes: where they are (branch and base, or its own
 * commits), the files with lines added and removed, and each file's diff on
 * demand, unified or side by side. Changes not committed yet come last. A
 * session that worked in several repositories gets each under its own heading.
 * Lines take the owner's comments, which one button sends to the session; then
 * only what changed since can be shown (docs/reviews.md).
 */
export function ChangesBody({ sessionId, commits }: { sessionId: string; commits: number }) {
  const [view, setView] = useState<'all' | 'since'>('all');
  const [asked, setAsked] = useState<string | null>(null);
  const since = view === 'since' ? asked : null;
  const whole = useQuery({
    ...diffQuery(sessionId, commits),
    enabled: since === null,
    // One more commit asks anew: what stands stays meanwhile, and what is written in it.
    placeholderData: (before, asked) => (asked?.queryKey[1] === sessionId ? before : undefined),
  });
  const compared = useQuery({ ...diffSinceQuery(sessionId, since ?? ''), enabled: since !== null });
  const { data, error, refetch } = since === null ? whole : compared;
  const repositories = data ? repositoriesOf(data) : [];
  const tools = useReviewTools(sessionId, repositories, repositories.length > 1);
  const last = tools.review?.last;
  // Another review was sent while the changes since the one before it were shown.
  const newest = last?.compares ? last.id : null;
  if (asked !== newest) setAsked(newest);
  if (view === 'since' && newest === null) setView('all');
  const mobile = useIsMobile();
  const [stored, setMode] = useStored<DiffMode>('vitrine.diff-mode', (raw) =>
    raw === 'split' ? 'split' : 'unified',
  );
  // Side by side needs the width; a phone always reads it unified.
  const mode: DiffMode = mobile ? 'unified' : stored;
  const any = repositories.some(
    (r) => r.state === 'ready' && r.files.length + r.uncommitted.length > 0,
  );
  const about = any && <About repositories={repositories} since={since !== null} />;
  const modes = any && !mobile && (
    <Chips
      label="Show diffs"
      value={mode}
      options={[
        { value: 'unified', label: 'Unified' },
        { value: 'split', label: 'Side by side' },
      ]}
      onChange={setMode}
    />
  );
  return (
    <ReviewProvider value={tools}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
        <LastReview />
        {(newest || about) && (
          <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
            {newest ? (
              <Chips
                label={REVIEW.view}
                value={view}
                options={[
                  { value: 'all', label: REVIEW.all },
                  { value: 'since', label: REVIEW.since },
                ]}
                onChange={(next) => {
                  tools.close();
                  setView(next);
                }}
              />
            ) : (
              about
            )}
            {modes}
          </div>
        )}
        {newest && about}
        {data ? (
          <Changes sessionId={sessionId} data={data} since={since} mode={mode} />
        ) : error ? (
          <RowError what="the changes" error={error} onRetry={() => void refetch()} />
        ) : (
          <RowLoading lines={4} label="Asking git for the changes" />
        )}
        <ReviewBar />
      </div>
    </ReviewProvider>
  );
}

/** What the changes are of: a branch and its base, several repositories, or the time since a review. */
function About({
  repositories,
  since,
}: {
  repositories: readonly DiffRepository[];
  since: boolean;
}) {
  const now = useNow();
  const [only, ...more] = repositories;
  const at = since ? repositories.find((r) => r.since)?.since?.at : undefined;
  if (at !== undefined) {
    return <p className="text-muted-foreground text-sm">{REVIEW.sinceWhen(ago(at, now))}</p>;
  }
  if (only && more.length === 0) return <Where diff={only} showRepository />;
  return (
    <p className="text-muted-foreground text-sm">
      In {repositories.length} repositories, each with its own changes.
    </p>
  );
}

function Changes({
  sessionId,
  data,
  since,
  mode,
}: {
  sessionId: string;
  data: DiffResponse;
  since: string | null;
  mode: DiffMode;
}) {
  const repositories = repositoriesOf(data);
  const ready = repositories.filter((r) => r.state === 'ready');
  if (ready.length === 0) {
    return (
      <p className="max-w-[70ch] text-muted-foreground">
        {data.reason ? unavailableText(data.reason) : 'The changes cannot be shown.'}
      </p>
    );
  }
  if (ready.every((r) => r.files.length === 0 && r.uncommitted.length === 0)) {
    return (
      <p className="text-muted-foreground">
        {since ? REVIEW.nothingSince : 'No code changes on record for this session.'}
      </p>
    );
  }
  const several = repositories.length > 1;
  if (!several) {
    const [only = data] = repositories;
    return (
      <div className="grid gap-3">
        <RepositoryChanges
          sessionId={sessionId}
          diff={only}
          repository={null}
          mode={mode}
          withWhere={false}
          since={since}
        />
      </div>
    );
  }
  return (
    <div className="grid gap-5">
      {repositories.map((repo, i) => {
        const id = `${sessionId}-repo-${i}`;
        return (
          <section key={repo.repository ?? i} aria-labelledby={id} className="grid gap-2">
            <h4 id={id} className="flex min-w-0 items-baseline gap-2 font-semibold text-sm">
              {folderName(repo.repository)}
              {repo.repository && (
                <span className="min-w-0 truncate font-normal text-muted-foreground text-xs">
                  {repo.repository}
                </span>
              )}
            </h4>
            <RepositoryChanges
              sessionId={sessionId}
              diff={repo}
              repository={repo.repository}
              mode={mode}
              withWhere
              since={since}
            />
          </section>
        );
      })}
    </div>
  );
}
