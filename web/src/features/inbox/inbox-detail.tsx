// What the Inbox's chosen line leads to: the notice's whole text, what it is about, who sent it and
// what can be done with it, each button's key in its tooltip. Beside the list; under its line in a
// narrow pane; a page of its own on a phone. The words scroll and the buttons stay in view.
import type { InboxAct, InboxNotification } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  BellOff,
  Mail,
  MailOpen,
  MessageSquareOff,
  SquareArrowOutUpRight,
  Undo2,
  Users,
  VolumeX,
  X,
} from 'lucide-react';
import { Fragment, type ReactNode, useId } from 'react';
import { routineQuery } from '@/api/routines';
import { UNDER_ROW } from '@/components/group-list';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { isPairedDevice } from '@/features/remote/caller';
import { stamp } from '@/lib/format';
import { INBOX, kindLabel } from '@/lib/glossary-inbox';
import { TEAM } from '@/lib/glossary-team';
import { appPath, type InboxLine, kindsOf, namedLines, senderOfNotice } from '@/lib/inbox';
import { ACTS, actsOf, keyAct, proposalOf, settled, teamOfNotice } from '@/lib/inbox-acts';
import { canDismiss, canMute } from '@/lib/inbox-menu';
import type { ShortcutId } from '@/lib/keymap';
import { keyHint } from '@/lib/row-menu';
import { cn } from '@/lib/utils';
import { Finished } from './finished';
import { LongDigestDetail } from './long-digest';
import { Proposal } from './proposal';

/** What the detail's buttons do; the menu's entries and the keys run the same functions. */
export interface DetailActions {
  /** Does one of the things that can be done about it. */
  act: (n: InboxNotification, act: InboxAct) => void;
  /** One is on its way. */
  acting: boolean;
  go: (n: InboxNotification) => void;
  /** Opens one of the pages a notice names. */
  goTo: (n: InboxNotification, path: string) => void;
  /** Marks it read (true) or unread again (false). */
  read: (n: InboxNotification, read: boolean) => void;
  dismiss: (n: InboxNotification) => void;
  /** Brings a dismissed one back. */
  restore: (n: InboxNotification) => void;
  /** Keeps its kind quiet, or counts it again; absent where the server knows no quiet kinds. */
  quiet?: (n: InboxNotification) => void;
  isQuiet: (n: InboxNotification) => boolean;
  mute: (n: InboxNotification) => void;
  /** Mutes its session, or counts it again. */
  muteSession: (n: InboxNotification) => void;
  /** Whether its session is muted; undefined where it has none, or the server cannot mute one. */
  sessionMuted: (n: InboxNotification) => boolean | undefined;
}

/** A label with its key, as a tooltip: "Dismiss (E)". */
export const withKey = (label: string, id: ShortcutId): string =>
  `${label} (${keyHint({ shortcut: id })})`;

/** A finger gets 44 px. */
const TOUCH = 'pointer-coarse:h-11';

/** A link to a page of the app: a plain click also marks the notice read (`go`). */
function PageLink({
  path,
  go,
  className,
  children,
}: {
  path: string;
  go: () => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <a
      href={path}
      data-touch=""
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
        event.preventDefault();
        go();
      }}
      className={cn('text-link no-underline hover:underline', className)}
    >
      {children}
    </a>
  );
}

/** The detail's frame: words that scroll, and one row of buttons under them that never does. */
function Frame({
  titleId,
  inline,
  children,
  buttons,
  ...data
}: {
  titleId: string;
  inline: boolean;
  children: ReactNode;
  buttons: ReactNode;
  'data-inbox-detail': string;
}) {
  return (
    <section
      {...data}
      aria-labelledby={titleId}
      className={cn('flex min-w-0 flex-col', inline ? UNDER_ROW : 'min-h-0 flex-1')}
    >
      <div
        className={cn(
          'grid min-h-0 grid-cols-[minmax(0,1fr)] content-start gap-3',
          !inline && 'overflow-y-auto overflow-x-hidden px-6 pt-4 phone:px-4',
        )}
      >
        {children}
      </div>
      <div
        className={cn(
          'flex shrink-0 flex-wrap items-center gap-1.5 pt-3',
          !inline && 'px-6 pb-4 phone:px-4',
        )}
      >
        {buttons}
      </div>
    </section>
  );
}

const TITLE = 'break-words font-semibold text-base';
const FACTS = 'flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-muted-foreground text-xs';
const TEXT = 'max-w-[70ch] whitespace-pre-wrap break-words text-base';

/** A notice's text; one that several folded into names each, with a link to its own page. */
function Body({ n, actions }: { n: InboxNotification; actions: DetailActions }) {
  const lines = namedLines(n);
  if (n.kind === 'work-finished' && n.sessionId) {
    return <Finished n={n} sessionId={n.sessionId} goTo={(path) => actions.goTo(n, path)} />;
  }
  // A session's, or a routine's whose runs share a memory.
  const digestOf = n.sessionId ?? (n.about?.type === 'routine' ? n.about.id : null);
  if (n.kind === 'long-digest' && digestOf) {
    return <LongDigestDetail n={n} sessionId={digestOf} />;
  }
  if (!lines) return n.body && <p className={TEXT}>{n.body}</p>;
  return (
    <div className={TEXT}>
      <ul data-inbox-members="">
        {lines.named.map(({ title, path: to }, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: two may share a title; the order is the server's
          <li key={i}>
            {to ? (
              <PageLink path={to} go={() => actions.goTo(n, to)}>
                {title}
              </PageLink>
            ) : (
              title
            )}
          </li>
        ))}
      </ul>
      {lines.rest && <p>{lines.rest}</p>}
    </div>
  );
}

export function NoticeDetail({
  n,
  now,
  inline,
  actions,
}: {
  n: InboxNotification;
  now: number;
  inline: boolean;
  actions: DetailActions;
}) {
  const titleId = useId();
  const path = appPath(n.about?.path);
  const sender = senderOfNotice(n);
  const kind = kindLabel(n.kind);
  const quietLabel = actions.isQuiet(n) ? INBOX.loud(kind) : INBOX.quiet(kind);
  const sessionMuted = actions.sessionMuted(n);
  const sessionLabel = sessionMuted ? INBOX.unmuteSession : INBOX.muteSession;
  const gone = !!n.dismissedAt;
  const acts = actsOf(n);
  const main = keyAct(n);
  const team = teamOfNotice(n);
  // A proposal is read before it is accepted: no Accept until all of it stands here.
  const proposed = proposalOf(n);
  const proposal = useQuery({ ...routineQuery(proposed ?? ''), enabled: proposed !== null });
  return (
    <Frame
      titleId={titleId}
      inline={inline}
      data-inbox-detail={n.id}
      buttons={
        <>
          {gone && (
            <Button
              size="sm"
              className={TOUCH}
              title={withKey(INBOX.bringBack, 'inbox.dismiss')}
              onClick={() => actions.restore(n)}
            >
              <Undo2 aria-hidden="true" />
              {INBOX.bringBack}
            </Button>
          )}
          {team && (
            <Button
              size="sm"
              className={TOUCH}
              onClick={() => actions.goTo(n, `/team/${encodeURIComponent(team)}`)}
            >
              <Users aria-hidden="true" />
              {TEAM.open}
            </Button>
          )}
          {acts.map((a, i) => (
            <Button
              key={a.act}
              size="sm"
              variant={i === 0 && !team ? 'default' : 'outline'}
              data-inbox-act={a.act}
              className={TOUCH}
              disabled={actions.acting || (a.act === 'accept' && !proposal.data)}
              title={a === main ? withKey(ACTS[a.act].label, 'inbox.act') : ACTS[a.act].note}
              onClick={() => actions.act(n, a)}
            >
              {ACTS[a.act].label}
            </Button>
          ))}
          {path && n.about && (
            <Button
              size="sm"
              variant={gone || acts.length > 0 ? 'outline' : 'default'}
              className={TOUCH}
              title={withKey(INBOX.goTo(n.about.label), 'inbox.go')}
              onClick={() => actions.go(n)}
            >
              <SquareArrowOutUpRight aria-hidden="true" />
              <span className="max-w-[16rem] truncate">{INBOX.goTo(n.about.label)}</span>
            </Button>
          )}
          {!gone && canDismiss(n.kind, isPairedDevice()) && (
            <Button
              size="sm"
              variant="outline"
              className={TOUCH}
              title={withKey(INBOX.dismiss, 'inbox.dismiss')}
              onClick={() => actions.dismiss(n)}
            >
              <X aria-hidden="true" />
              {INBOX.dismiss}
            </Button>
          )}
          {!gone && (
            <Button
              size="sm"
              variant="ghost"
              className={TOUCH}
              title={withKey(n.readAt ? INBOX.markUnread : INBOX.markRead, 'inbox.read')}
              onClick={() => actions.read(n, n.readAt === null)}
            >
              {n.readAt ? <Mail aria-hidden="true" /> : <MailOpen aria-hidden="true" />}
              {n.readAt ? INBOX.markUnread : INBOX.markRead}
            </Button>
          )}
          {canMute(n.kind) && actions.quiet && (
            <Button
              size="sm"
              variant="ghost"
              className={TOUCH}
              title={withKey(quietLabel, 'inbox.quiet')}
              onClick={() => actions.quiet?.(n)}
            >
              <VolumeX aria-hidden="true" />
              {actions.isQuiet(n) ? quietLabel : INBOX.quietName}
            </Button>
          )}
          {canMute(n.kind) && (
            <Button
              size="sm"
              variant="ghost"
              className={TOUCH}
              title={withKey(INBOX.mute(kind), 'inbox.mute')}
              onClick={() => actions.mute(n)}
            >
              <BellOff aria-hidden="true" />
              {INBOX.mute(kind)}
            </Button>
          )}
          {sessionMuted !== undefined && (
            <Button
              size="sm"
              variant="ghost"
              className={TOUCH}
              title={withKey(sessionLabel, 'inbox.muteSession')}
              onClick={() => actions.muteSession(n)}
            >
              <MessageSquareOff aria-hidden="true" />
              {sessionLabel}
            </Button>
          )}
        </>
      }
    >
      <header className="grid grid-cols-[minmax(0,1fr)] gap-0.5">
        <p className={FACTS}>
          <span>{kind}</span>
          {n.about && (
            <span className="inline-flex min-w-0 max-w-full items-baseline gap-1">
              <span className="shrink-0">{INBOX.about}</span>
              {path ? (
                // The words alone are cut, not the area a finger hits.
                <PageLink path={path} go={() => actions.go(n)} className="min-w-0">
                  <span className="block truncate">{n.about.label}</span>
                </PageLink>
              ) : (
                <span className="min-w-0 truncate">
                  {n.about.label} ({INBOX.gone})
                </span>
              )}
            </span>
          )}
        </p>
        <h2 id={titleId} className={TITLE}>
          {n.title}
        </h2>
      </header>
      <Body n={n} actions={actions} />
      {proposed &&
        (proposal.data ? (
          <Proposal routine={proposal.data.routine} />
        ) : proposal.isError ? (
          <p role="alert" className="text-destructive">
            {INBOX.proposalFailed}
          </p>
        ) : (
          <Skeleton role="status" aria-label={INBOX.proposalLoading} className="h-24 rounded-md" />
        ))}
      <p className={FACTS}>
        {n.dismissedAt && (
          <span>
            {INBOX.dismissed} {stamp(n.dismissedAt, now)}
          </span>
        )}
        {settled(n) && <span>{INBOX.settled}</span>}
        <span>
          {INBOX.lastAt(stamp(n.latestAt, now))}
          {n.count > 1 && `, ${INBOX.firstAt(stamp(n.createdAt, now))}, ${INBOX.times(n.count)}`}
        </span>
        {sender && (
          <PageLink path={sender.path} go={() => actions.goTo(n, sender.path)}>
            {INBOX.from(sender.label)}
          </PageLink>
        )}
        {n.from === 'outside' && <span>{INBOX.fromOutside}</span>}
      </p>
    </Frame>
  );
}

/** What a folded line leads to: which kinds it holds, and what can be done with all of them. */
export function FoldDetail({
  line,
  open,
  inline,
  onShow,
  onDismiss,
}: {
  line: Extract<InboxLine, { fold: string }>;
  open: boolean;
  inline: boolean;
  onShow: () => void;
  onDismiss: () => void;
}) {
  const titleId = useId();
  return (
    <Frame
      titleId={titleId}
      inline={inline}
      data-inbox-detail={line.fold}
      buttons={
        <>
          <Button
            size="sm"
            className={TOUCH}
            title={withKey(open ? INBOX.hideThem : INBOX.showThem, 'inbox.open')}
            onClick={onShow}
          >
            {open ? INBOX.hideThem : INBOX.showThem}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className={TOUCH}
            title={withKey(INBOX.dismissThem, 'inbox.dismiss')}
            onClick={onDismiss}
          >
            <X aria-hidden="true" />
            {INBOX.dismissThem}
          </Button>
          <Button asChild size="sm" variant="ghost" className={TOUCH}>
            <Link to="/settings" search={{ q: 'inbox' }}>
              {INBOX.kindsLink}
            </Link>
          </Button>
        </>
      }
    >
      <header className="grid gap-0.5">
        <h2 id={titleId} className={TITLE}>
          {INBOX.quietMany(line.items.length)}
        </h2>
        <p className="max-w-[70ch] text-muted-foreground">{INBOX.quietAbout}</p>
      </header>
      <dl className="grid w-fit grid-cols-[auto_auto] gap-x-6 gap-y-1">
        {kindsOf(line.items).map(({ kind, count }) => (
          <Fragment key={kind}>
            <dt>{kindLabel(kind)}</dt>
            <dd className="fact self-center text-right">{count}</dd>
          </Fragment>
        ))}
      </dl>
    </Frame>
  );
}
