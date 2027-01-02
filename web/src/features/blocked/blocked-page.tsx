// What was refused across sessions (docs/blocked.md): the blockers that stand, each with its answer,
// then every refusal grouped by session and by what was tried, with a filter by who refused and by
// session. The address holds both, so a link leads to one session's.
import { BLOCKED_BY, REFUSER } from '@shared/blocked-words';
import type { BlockedBy } from '@shared/types';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useMemo } from 'react';
import { blockedQuery } from '@/api/blocked';
import { EmptyLine } from '@/components/empty-state';
import { PageFrame } from '@/components/page-frame';
import { GROUP_NOTE } from '@/components/page-group';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Chips } from '@/features/session/insights/parts';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import type { BlockedSearch } from '@/lib/blocked';
import { BLOCKED_PAGE, REFUSED } from '@/lib/glossary-blocked';
import { BlockedGroups } from './blocked-groups';
import BlockerCard from './blocker-card';

const ALL = 'all';

export function BlockedPage({ by, session }: BlockedSearch) {
  const now = useNow();
  const navigate = useNavigate({ from: '/blocked' });
  const list = useInfiniteQuery(blockedQuery({ by, session }));
  useDocumentTitle(BLOCKED_PAGE);
  const first = list.data?.pages[0];
  const events = useMemo(() => list.data?.pages.flatMap((p) => p.events) ?? [], [list.data]);
  const titles = useMemo(
    () => new Map((first?.sessions ?? []).map((s) => [s.id, s.title])),
    [first],
  );
  // The filter is of all that is listed: a blocker only its session told of has no refuser.
  const blockers = (first?.blockers ?? []).filter((b) => !by || b.by === by);
  const hosted = new Map((first?.sessions ?? []).map((s) => [s.id, s.hostedId]));
  const show = (next: BlockedSearch) => void navigate({ search: next, replace: true });
  const counts = first?.by ?? {};
  const shown = BLOCKED_BY.filter((one) => counts[one] || one === by);
  return (
    <PageFrame crumb={BLOCKED_PAGE} underBoard={false}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <p className={GROUP_NOTE}>{REFUSED.about}</p>
        {blockers.map((b) => (
          <div key={b.id} className="grid gap-1">
            {!session && titles.get(b.sessionId) && (
              <p className={GROUP_NOTE}>{titles.get(b.sessionId)}</p>
            )}
            <BlockerCard blocker={b} hostedId={hosted.get(b.sessionId) ?? b.hostedId} />
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-2">
          <Chips<BlockedBy | typeof ALL>
            label={REFUSED.by}
            value={by ?? ALL}
            options={[
              { value: ALL, label: REFUSED.all },
              ...shown.map((one) => ({
                value: one,
                label: `${REFUSER[one]} ${counts[one] ?? 0}`,
              })),
            ]}
            onChange={(next) => show({ session, ...(next === ALL ? {} : { by: next }) })}
          />
          <Select
            value={session ?? ALL}
            onValueChange={(next) => show({ by, ...(next === ALL ? {} : { session: next }) })}
          >
            <SelectTrigger
              size="sm"
              aria-label={REFUSED.session}
              className="ml-auto max-w-full pointer-coarse:h-11 sm:max-w-72"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{REFUSED.everySession}</SelectItem>
              {(first?.sessions ?? []).map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.title}
                </SelectItem>
              ))}
              {session && !titles.has(session) && (
                <SelectItem value={session}>{session}</SelectItem>
              )}
            </SelectContent>
          </Select>
        </div>
        {list.isError ? (
          <p role="alert" className={GROUP_NOTE}>
            {REFUSED.failed}: {list.error.message}
          </p>
        ) : first && events.length === 0 ? (
          <EmptyLine>{by || session ? REFUSED.noneOf : REFUSED.none}</EmptyLine>
        ) : (
          events.length > 0 && <BlockedGroups events={events} now={now} titles={titles} />
        )}
        {list.hasNextPage && (
          <Button
            variant="outline"
            size="sm"
            className="justify-self-start pointer-coarse:h-11"
            disabled={list.isFetchingNextPage}
            onClick={() => void list.fetchNextPage()}
          >
            {REFUSED.older}
          </Button>
        )}
      </div>
    </PageFrame>
  );
}
