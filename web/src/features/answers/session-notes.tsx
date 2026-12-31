// Under a question, wherever it is answered or its answer changed (docs/questions.md, "A late
// answer"): how it stands once an answer comes late, and, folded, what the session noted for
// itself, which goes back to it alone.
import type { AnswerTarget } from '@shared/answers';
import type { QuestionRecord } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { settingsQuery } from '@/api/queries';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { useNow } from '@/hooks/use-now';
import { ago, stamp } from '@/lib/format';
import { LATE } from '@/lib/glossary-todo';
import { ownNotes, standing } from '@/lib/late-answer';

/** "Asked 6 h ago; the session went on with: …"; nothing while an answer comes in time. */
export function Standing({
  question,
  target,
}: {
  question: QuestionRecord;
  target?: AnswerTarget | null;
}) {
  const now = useNow();
  const after = useQuery(settingsQuery).data?.settings.answerLateAfterMinutes;
  const words = standing(question, target, now, after);
  if (!words) return null;
  return (
    <p data-question-standing="" className="text-muted-foreground text-xs [overflow-wrap:anywhere]">
      {words}
    </p>
  );
}

/** What the session noted for its later self, folded; nothing when it noted nothing. */
export function OwnNotes({ question }: { question: QuestionRecord }) {
  const now = useNow();
  const notes = ownNotes(question);
  if (notes.length === 0) return null;
  return (
    <Collapsible data-own-notes="" className="grid min-w-0 justify-items-start gap-1">
      <CollapsibleTrigger asChild>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          className="group/notes -ml-2 text-muted-foreground phone:h-11"
        >
          <ChevronRight aria-hidden="true" className="group-aria-expanded/notes:rotate-90" />
          {LATE.noted}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="grid min-w-0 gap-2 pl-4 text-xs">
        {notes.map((n) => (
          <div key={n.key} className="grid min-w-0 gap-0.5">
            {n.label && <p className="font-medium">{n.label}</p>}
            <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{n.text}</p>
            <time title={stamp(n.at, now)} className="text-muted-foreground">
              {ago(n.at, now)}
            </time>
          </div>
        ))}
        <p className="text-muted-foreground">{LATE.notedAbout}</p>
      </CollapsibleContent>
    </Collapsible>
  );
}
