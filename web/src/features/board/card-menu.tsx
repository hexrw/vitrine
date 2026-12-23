// A card's menu on the board, and a row's in its list (docs/web.md, "Where an action lives"):
// what lib/board-menu.ts offers for the card, each entry running what its key or button runs
// (h and p through the board's keys, Enter as the card's link). Loaded the first time one opens.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import {
  Archive,
  ArchiveRestore,
  Copy,
  Eye,
  FolderKanban,
  FolderOpen,
  History,
  type LucideIcon,
  MessageSquareReply,
  PanelTop,
  Pin,
  PinOff,
  SquareArrowOutUpRight,
  SquareTerminal,
  Tag,
} from 'lucide-react';
import { api } from '@/api/client';
import { hostedSessionsQuery } from '@/api/hosted';
import { boardQuery } from '@/api/queries';
import { MenuEntries, RowMenu, type RowMenuControl } from '@/components/row-menu';
import { isPairedDevice } from '@/features/remote/caller';
import type { BoardEntry } from '@/lib/board';
import { answerOnCard } from '@/lib/board-answer';
import { type CardAction, cardMenu } from '@/lib/board-menu';
import { ROW_MENU } from '@/lib/glossary-menus';
import { hostedFor } from '@/lib/hosted';
import { resumeCommand } from '@/lib/names';
import { useContinueHere, useSessionCan } from '../session/use-continue-here';
import { copyText } from '../terminal/clipboard';
import {
  type CardMenuState,
  cardTriggers,
  closeCardMenu,
  openCardAnswer,
  openCardMenu,
} from './card-menu-store';
import { entryTitle } from './entry-title';

const hrefOf = (entry: BoardEntry) =>
  entry.kind === 'ticket'
    ? `/t/${encodeURIComponent(entry.ticket)}`
    : `/s/${encodeURIComponent(entry.session.id)}`;

const nameOf = (entry: BoardEntry) => {
  const title = entryTitle(entry);
  return title.ticket ? `${title.ticket} ${title.name}` : title.name;
};

export default function CardMenu({
  state,
  onHide,
  onPin,
}: {
  state: CardMenuState;
  onHide: (entry: BoardEntry) => void;
  onPin: (entry: BoardEntry) => void;
}) {
  const navigate = useNavigate();
  const client = useQueryClient();
  // Sessions may be off on this server: then no card is open in Sessions.
  const hosted = useQuery({ ...hostedSessionsQuery, retry: false }).data?.sessions ?? [];
  const control: RowMenuControl<BoardEntry> = {
    state,
    openAt: openCardMenu,
    close: closeCardMenu,
    triggers: cardTriggers,
    isOpenFor: (entry) => entry.key === state.target.key,
  };
  const hostedOf = (entry: BoardEntry) =>
    entry.kind === 'session' ? (hostedFor(hosted, entry.session.id)?.id ?? null) : null;

  // The card whose menu is open: whether it can go on in Vitrine, and what that costs.
  const { can, cost } = useSessionCan(
    state.target.kind === 'session' ? state.target.session : null,
  );
  const goOn = useContinueHere();

  const run = (entry: BoardEntry, id: CardAction) => {
    const session = entry.kind === 'session' ? entry.session : null;
    switch (id) {
      case 'answer':
        // The same box as the card's own Answer button, where the board can answer it.
        if (answerOnCard(entry)) {
          openCardAnswer(entry.key);
          return;
        }
        if (entry.kind === 'ticket') {
          void navigate({ to: '/t/$ticket', params: { ticket: entry.ticket } });
        } else void navigate({ to: '/s/$id', params: { id: entry.session.id } });
        return;
      case 'open':
        if (entry.kind === 'ticket') {
          void navigate({ to: '/t/$ticket', params: { ticket: entry.ticket } });
        } else void navigate({ to: '/s/$id', params: { id: entry.session.id } });
        return;
      case 'openTab':
        window.open(hrefOf(entry), '_blank', 'noopener');
        return;
      case 'openInSessions': {
        const to = hostedOf(entry);
        if (to) void navigate({ to: '/sessions/{-$id}', params: { id: to } });
        return;
      }
      case 'continueHere':
        if (session) goOn.run(session);
        return;
      case 'project':
        if (session?.projectId) void navigate({ to: '/p/$id', params: { id: session.projectId } });
        return;
      case 'pin':
        onPin(entry);
        return;
      case 'archive':
        onHide(entry);
        return;
      case 'markRead':
        if (!session) return;
        void api(`/api/sessions/${encodeURIComponent(session.id)}/viewed`, { method: 'POST' }).then(
          () => client.invalidateQueries({ queryKey: boardQuery.queryKey }),
        );
        return;
      case 'copyId':
        if (session) copyText(session.id, ROW_MENU.what.id);
        return;
      case 'copyResume':
        if (session) copyText(resumeCommand(session), ROW_MENU.what.resume);
        return;
      case 'copyPath':
        if (session?.cwd) copyText(session.cwd, ROW_MENU.what.path);
        return;
      case 'copyKey':
        if (entry.kind === 'ticket') copyText(entry.ticket, ROW_MENU.what.key);
        return;
    }
  };

  return (
    <RowMenu menu={control} label={(entry) => ROW_MENU.menuFor(nameOf(entry))}>
      {(entry) => (
        <MenuEntries<CardAction>
          entries={cardMenu(entry, {
            hostedId: hostedOf(entry),
            can,
            cost,
            away: isPairedDevice(),
          })}
          run={(id) => run(entry, id)}
          icons={
            {
              open: PanelTop,
              openTab: SquareArrowOutUpRight,
              openInSessions: SquareTerminal,
              project: FolderKanban,
              answer: MessageSquareReply,
              continueHere: History,
              pin: entry.pinned ? PinOff : Pin,
              markRead: Eye,
              archive: entry.archived ? ArchiveRestore : Archive,
              copyId: Copy,
              copyResume: SquareTerminal,
              copyPath: FolderOpen,
              copyKey: Tag,
            } satisfies Partial<Record<CardAction, LucideIcon>>
          }
        />
      )}
    </RowMenu>
  );
}
