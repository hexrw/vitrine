import type { DiffFile, DiffRepository } from '@shared/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, GitBranch, GitCommitHorizontal } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { diffQuery, fileDiffQuery } from '@/api/page-queries';
import { Button } from '@/components/ui/button';
import { useIsMobile } from '@/hooks/use-mobile';
import { useStored } from '@/hooks/use-stored';
import { loadDiffViewer } from '@/lazy';
import { FILE_STATUS, repositoriesOf, splitPath, unavailableText } from '@/lib/diff';
import { cn } from '@/lib/utils';
import { OpenFile } from './open-file';
import { Chips, RowError, RowLoading } from './parts';

type DiffMode = 'unified' | 'split';

const DiffViewer = lazy(loadDiffViewer);

const SHOWN = 100;

const STATUS_CLASS: Record<string, string> = {
  A: 'bg-busy/15 text-[#1c6b33] dark:text-[#7ee2a0]',
  U: 'bg-busy/15 text-[#1c6b33] dark:text-[#7ee2a0]',
  D: 'bg-destructive/12 text-destructive',
  R: 'bg-tint text-tint-ink',
  C: 'bg-tint text-tint-ink',
};

const n = (value: number) => value.toLocaleString('en-US');

/** One file's diff, fetched when it is opened. */
function FileDiff({
  sessionId,
  file,
  uncommitted,
  head,
  repository,
  mode,
}: {
  sessionId: string;
  file: DiffFile;
  uncommitted: boolean;
  head: string | null;
  repository: string | null;
  mode: DiffMode;
}) {
  const { data, error, refetch } = useQuery(
    fileDiffQuery(sessionId, file.path, uncommitted, head, repository),
  );
  if (!data) {
    return error ? (
      <RowError what="this file's diff" error={error} onRetry={() => void refetch()} />
    ) : (
      <RowLoading lines={4} label="Loading the diff" />
    );
  }
  if (data.state === 'unavailable') {
    return (
      <p className="text-muted-foreground text-sm">
        {data.reason ? unavailableText(data.reason) : 'This diff cannot be shown.'}
      </p>
    );
  }
  if (data.binary || !data.diff) {
    return (
      <p className="text-muted-foreground text-sm">
        {data.binary
          ? 'A binary file: there are no lines to compare.'
          : 'No lines changed: the file was renamed, copied or changed mode only.'}
      </p>
    );
  }
  return (
    <div className="grid gap-2">
      {data.truncated && (
        <p className="text-muted-foreground text-xs">
          This diff is long; it is cut after its first 256 KB.
        </p>
      )}
      <Suspense fallback={<RowLoading lines={4} label="Loading the diff viewer" />}>
        <DiffViewer text={data.diff} path={file.path} oldPath={file.oldPath} mode={mode} />
      </Suspense>
    </div>
  );
}

function FileRow({
  sessionId,
  file,
  uncommitted,
  head,
  repository,
  folder,
  mode,
  open,
  onOpen,
}: {
  sessionId: string;
  file: DiffFile;
  uncommitted: boolean;
  head: string | null;
  repository: string | null;
  /** The repository's folder, as shown. */
  folder: string | null;
  mode: DiffMode;
  open: boolean;
  onOpen: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const status = FILE_STATUS[file.status] ?? { letter: '?', word: file.status };
  const { dir, name } = splitPath(file.path);
  // As the pointer comes, the diff and the viewer start loading, so opening shows them.
  const warm = () => {
    void loadDiffViewer();
    if (!file.binary) {
      void queryClient.prefetchQuery(
        fileDiffQuery(sessionId, file.path, uncommitted, head, repository),
      );
    }
  };
  return (
    <li data-file={file.path}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => onOpen(!open)}
        onPointerEnter={warm}
        onFocus={warm}
        className="group/file flex min-h-9 w-full min-w-0 items-center gap-2.5 rounded-lg px-2 py-1 text-left outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <ChevronRight
          aria-hidden="true"
          className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-[var(--duration-ui)] ease-spring group-aria-expanded/file:rotate-90"
        />
        <span
          title={status.word}
          className={cn(
            'grid size-5 shrink-0 place-items-center rounded-md font-semibold text-[0.6875rem]',
            STATUS_CLASS[status.letter] ?? 'bg-fill text-muted-foreground',
          )}
        >
          {status.letter}
          <span className="sr-only"> {status.word}</span>
        </span>
        <span className="min-w-0 flex-1 truncate font-mono text-[0.8125rem]" title={file.path}>
          {file.oldPath && file.oldPath !== file.path && (
            <span className="text-muted-foreground">{file.oldPath} → </span>
          )}
          <span className="text-muted-foreground">{dir}</span>
          {name}
        </span>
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
        <div className="pt-1 pb-3 pl-2 sm:pl-7">
          <OpenFile sessionId={sessionId} file={file} folder={folder} />
          <FileDiff
            sessionId={sessionId}
            file={file}
            uncommitted={uncommitted}
            head={head}
            repository={repository}
            mode={mode}
          />
        </div>
      )}
    </li>
  );
}

function FileList({
  sessionId,
  files,
  uncommitted,
  head,
  repository,
  folder,
  mode,
}: {
  sessionId: string;
  files: readonly DiffFile[];
  uncommitted: boolean;
  head: string | null;
  repository: string | null;
  folder: string | null;
  mode: DiffMode;
}) {
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const [all, setAll] = useState(false);
  const shown = all ? files : files.slice(0, SHOWN);
  const toggle = (path: string, next: boolean) =>
    setOpen((old) => {
      const set = new Set(old);
      if (next) set.add(path);
      else set.delete(path);
      return set;
    });
  return (
    <>
      <ul className="-mx-2 grid">
        {shown.map((file) => (
          <FileRow
            key={file.path}
            sessionId={sessionId}
            file={file}
            uncommitted={uncommitted}
            head={head}
            repository={repository}
            folder={folder}
            mode={mode}
            open={open.has(file.path)}
            onOpen={(next) => toggle(file.path, next)}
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
          <span className="break-all font-medium">{diff.branch ?? 'Its branch'}</span>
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
          <span className="font-medium">The session's own {commits}</span>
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
}: {
  sessionId: string;
  diff: DiffRepository;
  /** As the file endpoint takes it; null for the repository the diff shows first on its own. */
  repository: string | null;
  mode: DiffMode;
  /** Whether to say where the changes are (the page says it above for a single repository). */
  withWhere: boolean;
}) {
  const label = `${sessionId}-${diff.repository ?? 'repository'}-uncommitted`;
  if (diff.state === 'unavailable') {
    return (
      <p className="max-w-[70ch] text-muted-foreground text-sm">
        {diff.reason ? unavailableText(diff.reason) : 'These changes cannot be shown.'}
      </p>
    );
  }
  if (diff.files.length === 0 && diff.uncommitted.length === 0) {
    return <p className="text-muted-foreground text-sm">No changes on record here.</p>;
  }
  return (
    <>
      {withWhere && <Where diff={diff} showRepository={false} />}
      {diff.files.length > 0 && (
        <section aria-label="Committed changes" className="grid gap-1">
          {diff.filesTotal > diff.files.length && (
            <p className="text-muted-foreground text-xs">
              The first {n(diff.files.length)} of {n(diff.filesTotal)} files.
            </p>
          )}
          <FileList
            sessionId={sessionId}
            files={diff.files}
            uncommitted={false}
            head={diff.headSha}
            repository={repository}
            folder={diff.repository}
            mode={mode}
          />
        </section>
      )}
      {diff.uncommitted.length > 0 && (
        <section aria-labelledby={label} className="grid gap-1">
          <h4 id={label} className="font-medium text-sm">
            Not committed yet{' '}
            <span className="font-normal text-muted-foreground">{diff.uncommitted.length}</span>
          </h4>
          <FileList
            sessionId={sessionId}
            files={diff.uncommitted}
            uncommitted
            head={diff.headSha}
            repository={repository}
            folder={diff.repository}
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
 */
export function ChangesBody({ sessionId, commits }: { sessionId: string; commits: number }) {
  const { data, error, refetch } = useQuery(diffQuery(sessionId, commits));
  const mobile = useIsMobile();
  const [stored, setMode] = useStored<DiffMode>('vitrine.diff-mode', (raw) =>
    raw === 'split' ? 'split' : 'unified',
  );
  // Side by side needs the width; a phone always reads it unified.
  const mode: DiffMode = mobile ? 'unified' : stored;
  if (!data) {
    return error ? (
      <RowError what="the changes" error={error} onRetry={() => void refetch()} />
    ) : (
      <RowLoading lines={4} label="Asking git for the changes" />
    );
  }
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
    return <p className="text-muted-foreground">No code changes on record for this session.</p>;
  }
  const several = repositories.length > 1;
  const modeChips = !mobile && (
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
  if (!several) {
    const [only = data] = repositories;
    return (
      <div className="grid gap-3">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
          <Where diff={only} showRepository />
          {modeChips}
        </div>
        <RepositoryChanges
          sessionId={sessionId}
          diff={only}
          repository={null}
          mode={mode}
          withWhere={false}
        />
      </div>
    );
  }
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <p className="text-muted-foreground text-sm">
          In {repositories.length} repositories, each with its own changes.
        </p>
        {modeChips}
      </div>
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
            />
          </section>
        );
      })}
    </div>
  );
}
