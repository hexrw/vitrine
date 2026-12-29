// Answering a session's question, however the words came about (typed, an option, its default): one
// call and one set of toasts. An answer kept for the next prompt can be taken back; one the session
// has heard cannot.
import type { AnswerTarget } from '@shared/answers';
import type { AnswerVia, TodoItem } from '@shared/types';
import { toast } from 'sonner';
import { useGiveAnswer, useWithdrawAnswer } from '@/api/answers';
import { toastFailure } from '@/features/errors/toast-failure';
import { ANSWER, DEFAULTS } from '@/lib/glossary-todo';
import { type DefaultLine, defaultAnswer, defaultsToast, defaultWay } from '@/lib/todo-default';
import { putBack, toastUndo } from '../todo/undo';
import { dropDraft } from './answer-drafts';

type Asked = Pick<TodoItem['record'], 'id' | 'text'>;

export function useAnswerQuestion() {
  const give = useGiveAnswer();
  const withdraw = useWithdrawAnswer();
  const failed = (error: Error) => toastFailure(ANSWER.sendFailed, error);
  // mutateAsync: the box goes once the question leaves the list, and its toasts with it would not
  // show with mutate's callbacks.
  const send = (question: Asked, text: string, via: AnswerVia) =>
    give.mutateAsync({ question: question.id, text, via }).then(() => dropDraft(question.id));
  /** `atOnce`: the session hears it now, so nothing takes it back. */
  const answer = (question: Asked, text: string, via: AnswerVia, atOnce = via === 'now') =>
    send(question, text, via).then(() => {
      if (atOnce) {
        toast.success(ANSWER.sentToast, { description: question.text });
        return;
      }
      toastUndo(
        ANSWER.keptToast,
        () =>
          void withdraw.mutateAsync(question.id).then(() => {
            toast.success(ANSWER.withdrawnToast);
            putBack([question.id]);
          }, failed),
        question.text,
      );
    }, failed);
  return {
    pending: give.isPending,
    answer,
    /** Goes with one question's default. */
    goWithDefault: ({
      item: { record, session },
      words,
    }: {
      item: { record: TodoItem['record']; session: AnswerTarget };
      words: string;
    }) => {
      const { via, atOnce } = defaultWay(record, session, Date.now());
      return answer(record, defaultAnswer(words), via, atOnce);
    },
    /** Goes with the default of each, one after the other, and says so once. */
    goWithDefaults: async (lines: readonly DefaultLine[]) => {
      const kept: string[] = [];
      let sent = 0;
      let problem: Error | null = null;
      for (const { item, words } of lines) {
        const { via, atOnce } = defaultWay(item.record, item.session, Date.now());
        try {
          await send(item.record, defaultAnswer(words), via);
          if (atOnce) sent += 1;
          else kept.push(item.record.id);
        } catch (error) {
          problem ??= error as Error;
        }
      }
      if (problem) failed(problem);
      if (sent + kept.length === 0) return;
      const { words, note } = defaultsToast(sent, kept.length);
      if (kept.length === 0) {
        toast.success(words, { description: note });
        return;
      }
      toastUndo(
        words,
        () =>
          void Promise.all(kept.map((id) => withdraw.mutateAsync(id))).then(() => {
            toast.success(DEFAULTS.takenBack(kept.length));
            putBack(kept);
          }, failed),
        note,
      );
    },
  };
}
