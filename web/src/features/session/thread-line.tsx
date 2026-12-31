// What a session was branched from, its branches, what a rewind left or went on in, and the other
// session of a fresh start from a handoff (docs/compaction.md), under the facts of its page
// (docs/sessions.md, "Threads"). For a session with none of them, nothing.
import type { ContinuedSession, RewoundSession, ThreadSession } from '@shared/types';
import { Link } from '@tanstack/react-router';
import { FilePlus, Split, Undo2 } from 'lucide-react';
import { useNow } from '@/hooks/use-now';
import { stamp } from '@/lib/format';
import { FRESH, THREADS } from '@/lib/glossary-terminal';
import { fromWords } from '@/lib/threads';

export function ThreadLine({
  branchOf,
  branches = [],
  rewoundFrom = [],
  rewoundTo,
  continuedIn,
  continuedFrom,
}: {
  branchOf?: ThreadSession | null;
  branches?: readonly ThreadSession[];
  /** The conversation as it was before each rewind, the newest first. */
  rewoundFrom?: readonly RewoundSession[];
  /** The session that went on in its place. */
  rewoundTo?: RewoundSession | null;
  /** The newest session started fresh from its handoff, and the one it was started from itself. */
  continuedIn?: ContinuedSession | undefined;
  continuedFrom?: ContinuedSession | undefined;
}) {
  const now = useNow();
  const thread = branchOf || branches.length > 0 || rewoundFrom.length > 0 || rewoundTo;
  if (!thread && !continuedIn && !continuedFrom) return null;
  return (
    <div
      data-thread-line=""
      className="mt-1.5 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-muted-foreground text-sm"
    >
      {rewoundTo && (
        <p data-rewound-to="" className="min-w-0 break-words">
          <Undo2 aria-hidden="true" className="mr-1 inline size-3.5 align-[-0.125em]" />
          {THREADS.rewoundTo(stamp(rewoundTo.at, now))} <ThreadName of={rewoundTo} />
        </p>
      )}
      {continuedIn && (
        <p data-continued-in="" className="min-w-0 break-words">
          <FilePlus aria-hidden="true" className="mr-1 inline size-3.5 align-[-0.125em]" />
          {FRESH.continuedIn(stamp(continuedIn.at, now))}{' '}
          <ContinuedName of={continuedIn} none={FRESH.unnamed} />
        </p>
      )}
      {continuedFrom && (
        <p data-continued-from="" className="min-w-0 break-words">
          <FilePlus aria-hidden="true" className="mr-1 inline size-3.5 align-[-0.125em]" />
          {FRESH.continuedFrom} <ContinuedName of={continuedFrom} none={FRESH.gone} />
        </p>
      )}
      {branchOf && (
        <p className="min-w-0 break-words">
          <Split aria-hidden="true" className="mr-1 inline size-3.5 align-[-0.125em]" />
          {fromWords(branchOf)} <ThreadName of={branchOf} />
        </p>
      )}
      {branches.length > 0 && (
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span id="thread-branches">{THREADS.branches}</span>
          <ul aria-labelledby="thread-branches" className="contents">
            {branches.map((branch) => (
              <li key={branch.id} className="min-w-0 break-words">
                <ThreadName of={branch} />
                {branch.by === 'wake' && ` (${THREADS.woken})`}
              </li>
            ))}
          </ul>
        </div>
      )}
      {rewoundFrom.length > 0 && (
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span id="thread-rewound">{THREADS.rewoundFrom}</span>
          <ul aria-labelledby="thread-rewound" className="contents">
            {rewoundFrom.map((was) => (
              <li key={was.id} className="min-w-0 break-words">
                <ThreadName of={was} /> ({stamp(was.at, now)})
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

const LINK =
  'text-foreground underline decoration-foreground/30 underline-offset-2 hover:decoration-current pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center';

/** `none`: its words when it has no title. */
function ContinuedName({ of, none }: { of: ContinuedSession; none: string }) {
  const name = of.title ?? none;
  if (of.id) {
    return (
      <Link to="/s/$id" params={{ id: of.id }} className={LINK}>
        {name}
      </Link>
    );
  }
  // Just started, it has no page of its own yet: its view on the Sessions page.
  return of.hostedId ? (
    <Link to="/sessions/{-$id}" params={{ id: of.hostedId }} className={LINK}>
      {name}
    </Link>
  ) : (
    <span>{name}</span>
  );
}

function ThreadName({ of }: { of: ThreadSession }) {
  if (of.title === null) return <span>{THREADS.unknown}</span>;
  return (
    <Link to="/s/$id" params={{ id: of.id }} className={LINK}>
      {of.title}
    </Link>
  );
}
