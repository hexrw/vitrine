// A dialog of Claude Code's own that a session waits on, with the control the board has for it: the
// chat view's held request when there is one, else the question dialog's answer box (or why only
// the session can answer it), else what it waits for. To do's "Claude Code asks" and a session's
// own Overview show it the same way.
import type { TodoDialog } from '@shared/types';
import type { ReactNode } from 'react';
import { HeldRequest } from '@/features/chat/held-request';
import { ANSWER } from '@/lib/glossary-todo';
import { DialogAnswerBox, OpenSession, SessionDialogBox } from './dialog-box';

/** What a dialog the board does not answer waits for, and the way to its session. */
function DialogWait({ dialog: d }: { dialog: TodoDialog }) {
  return (
    <div className="grid gap-2">
      <p className="font-medium text-waiting-ink">
        {d.kind === 'permission' ? ANSWER.permission : ANSWER.otherWait}
        {d.tool && <span className="text-foreground">: {d.tool}</span>}
      </p>
      {d.action && <p className="break-words text-muted-foreground text-sm">{d.action}</p>}
      <OpenSession hostedId={d.session.hostedId} />
    </div>
  );
}

/** A dialog whose request is not held: its answer box where it has one, else what it waits for. */
export function ScreenDialogBox({
  dialog: d,
  wait,
  className,
  onAnswered,
}: {
  dialog: TodoDialog;
  /**
   * What shows when the board cannot answer it here: To do says what it waits for with a way to
   * the session (the default); a session's own page says it in full (the plan, the command).
   */
  wait?: ReactNode;
  className?: string;
  /** Told once its answer is in the session, in place of the toast (the needs-you panel). */
  onAnswered?: () => void;
}) {
  const waiting = wait ?? <DialogWait dialog={d} />;
  if (d.kind === 'question' && d.asking) {
    return (
      <DialogAnswerBox
        sessionId={d.session.id}
        asking={d.asking}
        target={d.session}
        className={className}
        onAnswered={onAnswered}
      />
    );
  }
  if (d.kind === 'other' && d.session.hostedState === 'running') {
    return (
      <SessionDialogBox
        sessionId={d.session.id}
        className={className}
        fallback={waiting}
        onAnswered={onAnswered}
      />
    );
  }
  return waiting;
}

export function WaitingDialogBox({
  dialog,
  wait,
  className,
}: {
  dialog: TodoDialog;
  /** As ScreenDialogBox takes it. */
  wait?: ReactNode;
  className?: string;
}) {
  return (
    <HeldRequest
      sessionId={dialog.session.id}
      className={className}
      fallback={<ScreenDialogBox dialog={dialog} wait={wait} className={className} />}
    />
  );
}
