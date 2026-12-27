// The open session's thread in its bar (docs/sessions.md, "Threads"): a button that says what the
// session was branched from, or how many branches it has, and lists both, and the other branches of
// the same session, with a way to each. For a session in no thread, nothing.
import type { HostedSession } from '@shared/types';
import { Link, useRouter } from '@tanstack/react-router';
import { Split } from 'lucide-react';
import { SheetEntries } from '@/components/sheet-menu';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { THREADS } from '@/lib/glossary-terminal';
import { hostedTitle } from '@/lib/hosted';
import { fromWords, type ThreadLink, threadGroups, threadLinks, threadPath } from '@/lib/threads';

export function ThreadMark({
  session,
  sessions,
}: {
  session: HostedSession;
  /** Every session Vitrine runs: its branches are found among them. */
  sessions: readonly HostedSession[];
}) {
  const { from, branches } = threadLinks(session, sessions, hostedTitle);
  const before = session.rewoundFrom ?? [];
  if (!from && branches.length === 0 && before.length === 0) return null;
  const words = [
    from ? `${fromWords(from)} ${from.title ?? THREADS.unknown}` : null,
    branches.length > 0 ? THREADS.count(branches.length) : null,
    before.length > 0 ? THREADS.beforeCount(before.length) : null,
  ].filter((w) => w !== null);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="sm"
          variant="ghost"
          data-thread-mark=""
          aria-label={words.join(', ')}
          title={words.join(', ')}
          className="min-w-0 shrink-0 px-2 text-muted-foreground pointer-coarse:h-11 max-sm:hidden"
        >
          <Split aria-hidden="true" />
          <span className="max-w-48 truncate @max-6xl/pane:hidden">{words.join(', ')}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-w-80">
        {threadGroups(session, sessions, hostedTitle).map((group) => (
          <DropdownMenuGroup key={group.title}>
            <DropdownMenuLabel>{group.title}</DropdownMenuLabel>
            {group.links.map((link) => (
              <ThreadItem key={link.id} link={link} />
            ))}
          </DropdownMenuGroup>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The same in a phone's sheet for the session, whose bar has no room for the button. */
export function ThreadEntries({
  session,
  sessions,
}: {
  session: HostedSession;
  sessions: readonly HostedSession[];
}) {
  const router = useRouter();
  return threadGroups(session, sessions, hostedTitle).map((group) => (
    <SheetEntries
      key={group.title}
      heading={group.title}
      icons={{ thread: Split }}
      entries={group.links.map((link) => ({
        id: 'thread' as const,
        label: link.title ?? THREADS.unknown,
        group: 'open' as const,
        arg: threadPath(link),
        // It has no page to open; its name says so.
        disabled: link.title === null ? THREADS.unknown : null,
      }))}
      run={(_id, path) => path && router.history.push(path)}
    />
  ));
}

/** One session of the thread: it opens here when Vitrine runs it, else on its own page. */
function ThreadItem({ link }: { link: ThreadLink }) {
  if (link.title === null) return <DropdownMenuItem disabled>{THREADS.unknown}</DropdownMenuItem>;
  const title = <span className="truncate">{link.title}</span>;
  return (
    <DropdownMenuItem asChild>
      {link.hosted ? (
        <Link to="/sessions/{-$id}" params={{ id: link.hosted }}>
          {title}
        </Link>
      ) : (
        <Link to="/s/$id" params={{ id: link.id }}>
          {title}
        </Link>
      )}
    </DropdownMenuItem>
  );
}
