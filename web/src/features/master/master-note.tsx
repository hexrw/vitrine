// A note a watch posted in the Master page's chat: a session's reply, its question, or why it
// ended; with Open and Reply. On its own in the chat, or under the card whose send it answers.
import type { MasterNote } from '@shared/types';
import { Button } from '@/components/ui/button';
import { NOTE } from '@/lib/glossary-master';
import { cn } from '@/lib/utils';

/** What a watch posted: a reply, a question, or why it ended; with Open and Reply. */
export function NoteBody({
  note,
  go,
  onReply,
}: {
  note: MasterNote;
  go: (path: string) => void;
  onReply: (hosted: string) => void;
}) {
  const title =
    note.kind === 'reply'
      ? NOTE.reply(note.target.title)
      : note.kind === 'question'
        ? NOTE.question(note.target.title)
        : NOTE.ended(note.target.title);
  return (
    <>
      <p className="font-medium">{title}</p>
      <p
        className={cn(
          'whitespace-pre-wrap text-sm',
          note.kind === 'ended' && 'text-muted-foreground',
        )}
      >
        {note.text}
      </p>
      {note.kind !== 'ended' && (
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="outline"
            className="h-7"
            onClick={() => go(`/sessions/${note.target.hosted}`)}
          >
            {NOTE.open}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-7"
            aria-label={NOTE.replyLabel(note.target.title)}
            onClick={() => onReply(note.target.hosted)}
          >
            {NOTE.reply_}
          </Button>
        </div>
      )}
    </>
  );
}
