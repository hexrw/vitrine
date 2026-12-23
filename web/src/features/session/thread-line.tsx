// What a session was branched from, and its branches, under the facts of its page (docs/sessions.md,
// "Threads"). For a session in no thread, nothing.
import type { ThreadSession } from '@shared/types';
import { Link } from '@tanstack/react-router';
import { Split } from 'lucide-react';
import { THREADS } from '@/lib/glossary-terminal';

export function ThreadLine({
  branchOf,
  branches = [],
}: {
  branchOf?: ThreadSession | null;
  branches?: readonly ThreadSession[];
}) {
  if (!branchOf && branches.length === 0) return null;
  return (
    <div
      data-thread-line=""
      className="mt-1.5 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-muted-foreground text-sm"
    >
      {branchOf && (
        <p className="min-w-0 break-words">
          <Split aria-hidden="true" className="mr-1 inline size-3.5 align-[-0.125em]" />
          {THREADS.from} <ThreadName of={branchOf} />
        </p>
      )}
      {branches.length > 0 && (
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span id="thread-branches">{THREADS.branches}</span>
          <ul aria-labelledby="thread-branches" className="contents">
            {branches.map((branch) => (
              <li key={branch.id} className="min-w-0 break-words">
                <ThreadName of={branch} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function ThreadName({ of }: { of: ThreadSession }) {
  if (of.title === null) return <span>{THREADS.unknown}</span>;
  return (
    <Link
      to="/s/$id"
      params={{ id: of.id }}
      className="text-foreground underline decoration-foreground/30 underline-offset-2 hover:decoration-current pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
    >
      {of.title}
    </Link>
  );
}
