// A note a watch posted in the Master page's chat: a session's reply, its question, or why it
// ended; with Open and Reply. On its own in the chat, or under the card whose send it answers.
import type { MasterNote } from '@shared/types';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useReadOnly } from '@/features/conversation/read-only';
import { NOTE } from '@/lib/glossary-master';
import { longNote, noteTitle } from '@/lib/master';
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
  const title = noteTitle(note);
  return (
    <>
      <p className="font-semibold">{title}</p>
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
          <Button size="sm" variant="outline" onClick={() => go(`/sessions/${note.target.hosted}`)}>
            {NOTE.open}
          </Button>
          <NoteReply title={note.target.title} onReply={() => onReply(note.target.hosted)} />
        </div>
      )}
    </>
  );
}

/**
 * The same in the row of the session it is about, under the card that was sent to it: what came
 * back in one word, then its text, two lines of a long one until asked for the rest. The row names
 * the session and has its Reply.
 */
export function NoteLine({ note }: { note: MasterNote }) {
  const [all, setAll] = useState(false);
  const word = NOTE.word[note.kind];
  const long = longNote(note.text);
  return (
    <div className="min-w-0 text-sm" data-master-note={note.kind}>
      <p
        className={cn(
          'whitespace-pre-wrap [overflow-wrap:anywhere]',
          note.kind === 'ended' && 'text-muted-foreground',
          long && !all && 'line-clamp-2',
        )}
      >
        {word && <span className="text-muted-foreground">{word}: </span>}
        {note.text}
      </p>
      {long && (
        <Button
          size="sm"
          variant="link"
          className="h-auto p-0 text-xs"
          aria-expanded={all}
          onClick={() => setAll((a) => !a)}
        >
          {all ? NOTE.showLess : NOTE.showAll}
        </Button>
      )}
    </div>
  );
}

/** Reply: picks the session in the message box. */
export function NoteReply({
  title,
  onReply,
  className,
}: {
  title: string;
  onReply: () => void;
  className?: string;
}) {
  if (useReadOnly()) return null;
  return (
    <Button
      size="sm"
      variant="ghost"
      className={className}
      aria-label={NOTE.replyLabel(title)}
      onClick={onReply}
    >
      {NOTE.reply_}
    </Button>
  );
}
