// One message of the Master page's chat: the owner's (with whom it went to), a note a watch posted
// (a session's reply, a question, why it ended; with Open and Reply), or the master's answer: the
// steps it took, its text, its cards, what it changed through the helper's tools (with Undo) and
// the helper's proposal cards, rows to open and how it ended.
import type { HostedSession, MasterMessage, MasterState } from '@shared/types';
import { undoChanges } from '@/api/master';
import { CardFrame } from '@/features/conversation/card-frame';
import { OwnerBubble } from '@/features/conversation/owner-bubble';
import { useReadOnly } from '@/features/conversation/read-only';
import { EndNote, ReplyBlock } from '@/features/conversation/reply-block';
import { StepLine } from '@/features/conversation/step-line';
import { ChangeList } from '@/features/helper/change-list';
import { RowLink } from '@/features/helper/helper-rows';
import { SectionCard } from '@/features/helper/section-card';
import { MASTER_TEXT } from '@/lib/glossary-master';
import { undoable } from '@/lib/helper';
import { askedAnswer, doneLine, endNote, rowsUnder, stepLabel } from '@/lib/master';
import { checkInMark } from '@/lib/master-checkins';
import { Card, DoneLineCard, RememberCard } from './master-cards';
import { NoteBody } from './master-note';

export function Message({
  message,
  answering,
  now,
  go,
  run,
  onReply,
  under,
  hostedOf,
}: {
  message: MasterMessage;
  answering: boolean;
  now: number;
  go: (path: string) => void;
  run: (call: () => Promise<MasterState>) => Promise<boolean>;
  onReply: (hosted: string) => void;
  under: Map<string, MasterMessage[]>;
  hostedOf: (id: string) => HostedSession | undefined;
}) {
  const readOnly = useReadOnly();
  if (message.role === 'owner') {
    return (
      <li>
        <OwnerBubble
          text={message.text}
          className="gap-1"
          above={
            (message.picks.length > 0 || message.direct) && (
              <p className="flex flex-wrap justify-end gap-1 text-muted-foreground text-xs">
                {message.direct ? (
                  <span>{MASTER_TEXT.directTo(message.direct.target.title)}</span>
                ) : (
                  message.picks.map((p) => <span key={p.hosted}>@{p.title}</span>)
                )}
              </p>
            )
          }
        />
      </li>
    );
  }
  if (message.role === 'event') {
    const note = message.note;
    // Vitrine's own line (a conversation continued without the master's side of it).
    if (!note) {
      return message.text ? (
        <li data-master-line="">
          <EndNote text={message.text} className="pl-[var(--chat-gutter,1.75rem)]" />
        </li>
      ) : null;
    }
    const answer = askedAnswer(message);
    // An event's entry carries its proposal, a card of the master's own kinds, under its line.
    return (
      <li className="grid min-w-0 gap-2" data-master-note={note.kind}>
        <CardFrame className="gap-1.5">
          <NoteBody note={note} go={go} onReply={onReply} />
          {answer && (
            <div className="border-t pt-1.5 text-sm" data-master-asked={message.state}>
              <p className="text-muted-foreground">{answer.line}</p>
              {answer.text && (
                <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{answer.text}</p>
              )}
            </div>
          )}
        </CardFrame>
        {message.cards.map((card) => (
          <Card
            key={card.id}
            card={card}
            now={now}
            go={go}
            run={run}
            onReply={onReply}
            replies={under.get(card.id) ?? []}
            hosted={card.target ? hostedOf(card.target.hosted) : undefined}
          />
        ))}
      </li>
    );
  }
  const end = endNote(message);
  const changes = message.changes ?? [];
  const rows = rowsUnder(message);
  // A check-in the master wrote at a set time (or for Check in now): marked so, with its time.
  const mark = checkInMark(message);
  return (
    <li
      className="grid gap-2"
      aria-busy={answering || undefined}
      data-master-checkin={mark ? message.checkIn?.by : undefined}
    >
      {mark && (
        <p className="pl-[var(--chat-gutter,1.75rem)] text-muted-foreground text-xs">{mark}</p>
      )}
      {message.steps.length > 0 && (
        <ul className="grid text-muted-foreground text-xs">
          {message.steps.map((step, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: steps only ever grow at the end
            <li key={i}>
              <StepLine verb={stepLabel(step)} />
            </li>
          ))}
        </ul>
      )}
      {(message.text || answering) && (
        <ReplyBlock text={message.text} waiting={answering ? MASTER_TEXT.thinking : null} />
      )}
      {/* What comes with the answer takes the column, edge to edge with the box under it. */}
      <div className="grid min-w-0 gap-2 empty:hidden" data-master-cards="">
        {message.cards.map((card) =>
          card.kind === 'remember' ? (
            <RememberCard key={card.id} card={card} now={now} run={run} go={go} />
          ) : doneLine(card) ? (
            <DoneLineCard
              key={card.id}
              card={card}
              go={go}
              run={run}
              onReply={onReply}
              replies={under.get(card.id) ?? []}
            />
          ) : (
            <Card
              key={card.id}
              card={card}
              now={now}
              go={go}
              run={run}
              onReply={onReply}
              replies={under.get(card.id) ?? []}
              hosted={card.target ? hostedOf(card.target.hosted) : undefined}
            />
          ),
        )}
        {(message.proposals ?? []).map((card, i) =>
          card.kind === 'project-section' ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: an answer's proposals never move
            <SectionCard key={i} card={card} go={go} />
          ) : null,
        )}
        {changes.length > 0 && (
          <div data-master-changes="" className="pl-[var(--chat-gutter,1.75rem)]">
            <ChangeList
              changes={changes}
              undo={
                undoable({ changes }) && !readOnly
                  ? () => void run(() => undoChanges(message.id))
                  : null
              }
            />
          </div>
        )}
        {rows.length > 0 && (
          <ul>
            {rows.map((row) => (
              <RowLink key={`${row.id}-${row.path}`} row={row} now={now} go={go} />
            ))}
          </ul>
        )}
      </div>
      {end && (
        <EndNote
          text={end.text}
          warn={end.kind === 'failed'}
          className="pl-[var(--chat-gutter,1.75rem)]"
        />
      )}
    </li>
  );
}
