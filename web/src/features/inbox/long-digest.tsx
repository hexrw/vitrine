// A long-living session's daily digest in the Inbox's detail (docs/long-living.md, "The digest"): its
// words, and under them each lesson it names with what its owner can do about it there: take it back,
// or suggest one that was seen three times for every session. What the lessons are now is read from
// the session's memory; where that cannot be read, the words stand alone.
import type { InboxNotification, LongLesson } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { longQuery, useLongWrite } from '@/api/long';
import { GROUP, GROUP_HEADING } from '@/components/page-group';
import { Button } from '@/components/ui/button';
import { toastFailure } from '@/features/errors/toast-failure';
import { LONG_DIGEST as WORDS } from '@/lib/glossary-long';
import { digestLessons } from '@/lib/long';
import { cn } from '@/lib/utils';

const TOUCH = 'pointer-coarse:min-h-11';

export function LongDigestDetail({ n, sessionId }: { n: InboxNotification; sessionId: string }) {
  const memory = useQuery(longQuery(sessionId)).data?.memory;
  const { mutate, isPending } = useLongWrite();
  const lessons = memory ? digestLessons(memory, n.latestAt) : [];
  const act = (lesson: LongLesson, body: { act: 'drop' | 'keep' | 'suggest' }) =>
    mutate(
      { id: sessionId, write: { to: 'lesson', lesson: lesson.id, body } },
      { onError: (error) => toastFailure(WORDS.failed, error) },
    );
  return (
    <>
      <p className="max-w-[70ch] whitespace-pre-wrap break-words text-base">{n.body}</p>
      {lessons.length > 0 && (
        <section aria-label={WORDS.lessons} data-long-digest="" className="min-w-0">
          <h3 className={GROUP_HEADING}>{WORDS.lessons}</h3>
          <ul className={GROUP}>
            {lessons.map(({ lesson, learned, suggest }) => {
              const undone = lesson.state === 'dropped';
              return (
                <li
                  key={lesson.id}
                  data-long-lesson={lesson.ref}
                  className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5"
                >
                  <p
                    className={cn(
                      'min-w-0 flex-1 basis-60 break-words text-sm',
                      undone && 'text-muted-foreground line-through',
                    )}
                  >
                    <span className="text-muted-foreground">{lesson.ref}</span> {lesson.rule}
                  </p>
                  {learned && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isPending}
                      aria-label={`${undone ? WORDS.keep : WORDS.undo}: ${lesson.ref}`}
                      title={undone ? undefined : WORDS.undoAbout}
                      className={TOUCH}
                      onClick={() => act(lesson, { act: undone ? 'keep' : 'drop' })}
                    >
                      {undone ? WORDS.keep : WORDS.undo}
                    </Button>
                  )}
                  {suggest && !undone && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isPending || lesson.suggested === true}
                      aria-label={`${WORDS.suggest}: ${lesson.ref}`}
                      title={WORDS.suggestAbout}
                      className={TOUCH}
                      onClick={() => act(lesson, { act: 'suggest' })}
                    >
                      {lesson.suggested ? WORDS.suggested : WORDS.suggest}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
}
