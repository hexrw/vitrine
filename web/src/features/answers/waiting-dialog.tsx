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

export function WaitingDialogBox({
  dialog: d,
  wait,
  className,
}: {
  dialog: TodoDialog;
  /**
   * What shows when the board cannot answer it here: To do says what it waits for with a way to
   * the session (the default); a session's own page says it in full (the plan, the command).
   */
  wait?: ReactNode;
  className?: string;
}) {
  const waiting = wait ?? <DialogWait dialog={d} />;
  return (
    <HeldRequest
      sessionId={d.session.id}
      className={className}
      fallback={
        d.kind === 'question' && d.asking ? (
          <DialogAnswerBox
            sessionId={d.session.id}
            asking={d.asking}
            target={d.session}
            className={className}
          />
        ) : d.kind === 'other' && d.session.hostedState === 'running' ? (
          <SessionDialogBox sessionId={d.session.id} className={className} fallback={waiting} />
        ) : (
          waiting
        )
      }
    />
  );
}
