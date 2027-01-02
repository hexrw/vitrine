// A proposed routine in the Inbox's detail: everything it would do, read before it is accepted: its
// check, its whole prompt or command, its folder, its times, and what it may do without asking.
import { PERMISSION_MODES } from '@shared/start-options';
import type { RoutineView } from '@shared/types';
import { CodeBlock } from '@/components/code-block';
import { formatDateTime } from '@/lib/format';
import { INBOX } from '@/lib/glossary-inbox';
import { ROUTINE_DETAIL, ROUTINE_DIALOG, ROUTINES } from '@/lib/glossary-routines';
import { cn } from '@/lib/utils';

export function Proposal({ routine }: { routine: RoutineView }) {
  const mode = PERMISSION_MODES.find((m) => m.value === routine.permissionMode);
  const command = routine.action === 'run';
  const facts: { name: string; value: string; mono?: boolean }[] = [
    { name: ROUTINE_DIALOG.kind, value: ROUTINES.kinds[routine.action] },
    { name: ROUTINE_DIALOG.folder, value: routine.cwd, mono: true },
    { name: ROUTINE_DIALOG.when, value: routine.whenText },
  ];
  if (routine.nextTimes?.length) {
    const times = routine.nextTimes.map((at) => formatDateTime(at, { weekday: true }));
    facts.push({ name: INBOX.nextTimes, value: times.join(', '), mono: true });
  }
  if (mode) facts.push({ name: INBOX.permissions, value: mode.label });
  return (
    <div data-inbox-proposal={routine.id} className="grid grid-cols-[minmax(0,1fr)] gap-3">
      {routine.check && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
          <CodeBlock
            code={routine.check.command}
            language={null}
            label={ROUTINE_DETAIL.check}
            copies={ROUTINE_DETAIL.copiesCheck}
          />
          <p className="text-muted-foreground text-xs">{ROUTINE_DETAIL.checkFiles}</p>
        </div>
      )}
      <CodeBlock
        code={(command ? routine.command : routine.prompt) ?? ''}
        language={null}
        label={command ? ROUTINE_DIALOG.command : ROUTINE_DIALOG.prompt}
        copies={command ? INBOX.theCommand : INBOX.thePrompt}
      />
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
        {facts.map(({ name, value, mono }) => (
          <div key={name} className="contents">
            <dt className="text-muted-foreground">{name}</dt>
            <dd
              className={cn(
                'min-w-0 break-words',
                mono && 'fact font-mono leading-5 text-foreground',
              )}
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
