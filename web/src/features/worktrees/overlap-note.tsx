// On a session's page: which other sessions change the same files in their own worktree
// (docs/worktrees.md). It only says so; nothing of either session is held.
import type { WorktreeOverlap } from '@shared/types';
import { Link } from '@tanstack/react-router';
import { WORKTREES } from '@/lib/glossary-worktrees';

export function OverlapNote({
  overlaps,
  className,
}: {
  overlaps: readonly WorktreeOverlap[] | null | undefined;
  className?: string;
}) {
  if (!overlaps || overlaps.length === 0) return null;
  return (
    <section data-overlaps="" aria-label={WORKTREES.overlaps} className={className}>
      <p className="text-muted-foreground text-xs">{WORKTREES.overlaps}</p>
      <ul className="text-sm">
        {overlaps.map(({ session, files, count }) => (
          <li key={session.id} className="min-w-0 break-words">
            <Link to="/s/$id" params={{ id: session.id }}>
              {session.title ?? session.id.slice(0, 8)}
            </Link>
            <span className="break-all text-muted-foreground text-xs">
              {' '}
              {WORKTREES.overlapFiles(files.slice(0, 5), count)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
