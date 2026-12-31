// The Worktrees group (docs/worktrees.md): a line for each worktree with its one word, on a
// project's page and, for every project and with the sizes, on Storage. A line opens the dialog that
// shows what stands against removing it. Those removed in the last hour stand under it with Undo.
// Read when the page opens: first what git says, then, where a merge is not known, the forge's word.
import type { WorktreeRemoved } from '@shared/types';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { GitBranch, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { undoRemoval, WORKTREES_KEY, worktreeSizeQuery, worktreesQuery } from '@/api/worktrees';
import { EmptyLine } from '@/components/empty-state';
import { Line, lineClass } from '@/components/line';
import { GROUP, GROUP_HEADING, GROUP_NOTE } from '@/components/page-group';
import { StateShape } from '@/components/state-shape';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { InlineError } from '@/features/errors/error-box';
import { toastFailure } from '@/features/errors/toast-failure';
import { OnMac } from '@/features/remote/on-mac';
import { ago, bytes } from '@/lib/format';
import { WORKTREES } from '@/lib/glossary-worktrees';
import {
  freeable,
  type TreeLine,
  treeLines,
  treeShape,
  treeWords,
  worthAsking,
} from '@/lib/worktrees';
import { SetupCommand } from './setup-command';
import { WorktreeDialog } from './worktree-dialog';

export const WORKTREES_ANCHOR = 'worktrees';

function TreeRow({
  line: { checkout, tree },
  size,
  showProject,
  now,
  onOpen,
}: {
  line: TreeLine;
  /** In words; null where sizes are not counted. */
  size: string | null;
  showProject: boolean;
  now: number;
  onOpen: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        data-worktree={tree.name}
        data-verdict={tree.verdict ?? undefined}
        aria-haspopup="dialog"
        className={lineClass({ two: true })}
        onClick={onOpen}
      >
        <Line
          mark={
            <StateShape
              shape={treeShape(tree)}
              label={tree.verdict ? WORKTREES.verdict[tree.verdict] : undefined}
            />
          }
          facts={
            <>
              {size && <span className="tabular-nums">{size}</span>}
              {tree.usedAt !== null && <span>{ago(tree.usedAt, now)}</span>}
            </>
          }
          second={treeWords(tree)}
        >
          {tree.name}
          {showProject && <span className="text-muted-foreground"> {checkout.project.name}</span>}
        </Line>
      </button>
    </li>
  );
}

function RemovedRow({ row, now }: { row: WorktreeRemoved; now: number }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const undo = async () => {
    setBusy(true);
    try {
      await undoRemoval(row.id);
      toast.success(WORKTREES.undone(row.name), { description: WORKTREES.undoneNote });
    } catch (error) {
      toastFailure(WORKTREES.undoFailed, error);
    } finally {
      setBusy(false);
      void queryClient.invalidateQueries({ queryKey: WORKTREES_KEY });
    }
  };
  return (
    <li
      data-worktree-removed={row.name}
      className="flex min-h-(--group-row-h) min-w-0 items-center gap-3 px-2 text-sm"
    >
      <span className="min-w-0 flex-1 truncate text-muted-foreground">
        {row.name} <span className="text-xs">{WORKTREES.removedLately(ago(row.at, now))}</span>
      </span>
      <OnMac quiet>
        <Button variant="outline" size="xs" disabled={busy} onClick={() => void undo()}>
          <Undo2 aria-hidden="true" />
          {WORKTREES.undo}
          <span className="sr-only"> {row.name}</span>
        </Button>
      </OnMac>
    </li>
  );
}

export function WorktreeGroup({
  project = null,
  sizes = false,
  now,
  className,
}: {
  /** One project's; every project's without it. */
  project?: string | null;
  /** Counts what each takes, one after another. */
  sizes?: boolean;
  now: number;
  className?: string;
}) {
  const plain = useQuery(worktreesQuery(project));
  const asked = useQuery({ ...worktreesQuery(project, true), enabled: worthAsking(plain.data) });
  // The later of the two: a change makes both stale, and the plain one comes back first.
  const data = asked.data && asked.dataUpdatedAt >= plain.dataUpdatedAt ? asked.data : plain.data;
  const [open, setOpen] = useState<string | null>(null);
  const lines = treeLines(data?.checkouts ?? []);
  const counted = useQueries({
    queries: lines.map(({ checkout, tree }) => ({
      ...worktreeSizeQuery(checkout.project.id, tree.path),
      // Elsewhere only what is known already is shown: a count reads every folder of it.
      enabled: sizes,
    })),
  });
  const sizeOf = new Map(lines.map(({ tree }, i) => [tree.path, counted[i]?.data?.bytes]));
  const sizeWords = (path: string): string | null => {
    const size = sizeOf.get(path);
    if (typeof size === 'number') return bytes(size);
    return sizes ? (size === null ? WORKTREES.notCounted : WORKTREES.counting) : null;
  };
  const free = freeable(lines, (path) => sizeOf.get(path));
  const chosen = lines.find(({ tree }) => tree.path === open) ?? null;
  const removed = data?.removed ?? [];
  const more = (data?.checkouts ?? []).reduce((sum, c) => sum + c.more, 0);
  const id = `${WORKTREES_ANCHOR}-heading`;
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = data !== undefined;
  // The palette leads here; the list is there only after the page.
  useEffect(() => {
    if (shown && window.location.hash === `#${WORKTREES_ANCHOR}`) {
      heading.current?.scrollIntoView({ block: 'start' });
    }
  }, [shown]);

  return (
    <section id={WORKTREES_ANCHOR} aria-labelledby={id} className={className}>
      <h2 ref={heading} id={id} className={GROUP_HEADING}>
        {WORKTREES.heading}
        {data && <span className="fact font-normal">{lines.length}</span>}
        {free.count > 0 && (
          <span className="fact ml-auto font-normal" data-worktrees-free="">
            {WORKTREES.freeable(free.count, free.bytes === null ? null : bytes(free.bytes))}
          </span>
        )}
      </h2>
      {plain.error && !data ? (
        <InlineError
          title={WORKTREES.failed}
          error={plain.error}
          onTryAgain={() => void plain.refetch()}
          retrying={plain.isFetching}
        />
      ) : !data ? (
        <div role="status" aria-label={WORKTREES.reading}>
          <Skeleton className="h-20 w-full rounded-xl" />
        </div>
      ) : (
        <>
          {lines.length === 0 && removed.length === 0 ? (
            <EmptyLine icon={GitBranch}>
              {project ? WORKTREES.none : WORKTREES.noneAnywhere}
            </EmptyLine>
          ) : (
            <ul className={GROUP}>
              {lines.map((line) => (
                <TreeRow
                  key={line.tree.path}
                  line={line}
                  size={sizeWords(line.tree.path)}
                  showProject={!project}
                  now={now}
                  onOpen={() => setOpen(line.tree.path)}
                />
              ))}
              {removed.map((row) => (
                <RemovedRow key={row.id} row={row} now={now} />
              ))}
            </ul>
          )}
          {data.checkouts
            .filter((c) => c.problem !== null)
            .map((c) => (
              <p key={c.path} className={`${GROUP_NOTE} mt-1.5`}>
                {WORKTREES.failed}: {c.path} ({c.problem})
              </p>
            ))}
          {more > 0 && <p className={`${GROUP_NOTE} mt-1.5`}>{WORKTREES.more(more)}</p>}
        </>
      )}
      {project && data && <SetupCommand project={project} saved={data.setup ?? null} />}
      {chosen && (
        <WorktreeDialog
          key={chosen.tree.path}
          line={chosen}
          now={now}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  );
}
