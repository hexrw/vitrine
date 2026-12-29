// A finished-work notice in the Inbox's detail, read without opening the session: the whole of what
// the session said last, what it made since its prompt, and the newest picture it had by then. The
// notice's own line stands until the reply has come, and where it cannot be read any more.
import type { InboxNotification } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense } from 'react';
import { hostedSessionsQuery, repliesQuery } from '@/api/hosted';
import { sessionQuery } from '@/api/queries';
import { useNow } from '@/hooks/use-now';
import { loadMarkdown } from '@/lazy';
import { fileUrl } from '@/lib/files';
import { stamp } from '@/lib/format';
import { INBOX } from '@/lib/glossary-inbox';
import { hostedFor } from '@/lib/hosted';
import { finishedParts, pictureBy, replyBy } from '@/lib/inbox';

const ReplyMarkdown = lazy(() => loadMarkdown().then((m) => ({ default: m.ReplyMarkdown })));

export function Finished({
  n,
  sessionId,
  goTo,
}: {
  n: InboxNotification;
  sessionId: string;
  /** Opens a page of the app, marking the notice read. */
  goTo: (path: string) => void;
}) {
  const now = useNow();
  const hosted = useQuery({
    ...hostedSessionsQuery,
    select: (list) => hostedFor(list.sessions, sessionId)?.id ?? null,
  }).data;
  const replies = useQuery({ ...repliesQuery(hosted ?? ''), enabled: !!hosted }).data?.replies;
  const items = useQuery(sessionQuery(sessionId)).data?.items;
  const { said, made } = finishedParts(n.body);
  const reply = replies ? replyBy(replies, n.latestAt) : null;
  const picture = items ? pictureBy(items, n.latestAt) : null;
  const line = said && (
    <p className="max-w-[70ch] whitespace-pre-wrap break-words text-base">{said}</p>
  );
  const name = picture?.item.kind === 'video' ? INBOX.newestVideo : INBOX.newestPicture;
  const path = picture ? `/s/${encodeURIComponent(sessionId)}#item-${picture.item.id}` : null;
  return (
    <>
      {reply ? (
        <div data-inbox-reply="" className="min-w-0">
          <Suspense fallback={line}>
            <ReplyMarkdown text={reply} />
          </Suspense>
        </div>
      ) : (
        line
      )}
      {made && (
        <p className="text-muted-foreground">
          {INBOX.made}: <span className="text-foreground">{made}</span>
        </p>
      )}
      {picture && path && (
        <figure data-inbox-picture={picture.item.id} className="grid justify-items-start gap-1">
          <a
            href={path}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
              event.preventDefault();
              goTo(path);
            }}
            className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <img
              src={fileUrl(picture.key)}
              alt={picture.item.title ?? name}
              width={picture.item.thumbWidth ?? undefined}
              height={picture.item.thumbHeight ?? undefined}
              className="h-auto max-h-80 w-auto max-w-full rounded-md border"
            />
          </a>
          <figcaption className="text-muted-foreground text-xs">
            {name}
            {picture.item.title && `: ${picture.item.title}`}{' '}
            <span className="fact">{stamp(picture.item.createdAt, now)}</span>
          </figcaption>
        </figure>
      )}
    </>
  );
}
