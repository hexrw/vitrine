// The top of a team's page (docs/teams.md): its icon, its goal, changed where it stands, how its
// sessions are and who made it. Its name is the page's, in the bar; Rename puts a field here. A team
// that has ended says so instead, with the way back.
import type { HostedSession, TeamResponse } from '@shared/types';
import { Pencil, Undo2 } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { IconMark } from '@/components/icon-mark';
import { GROUP } from '@/components/page-group';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ChangeIconButton } from '@/features/icons/change-icon-button';
import type { PickerTarget } from '@/features/icons/picker-host';
import { type RenameEnd, RenameField } from '@/features/terminal/rename-field';
import { modEnter } from '@/lib/composing';
import { ago } from '@/lib/format';
import { TEAM, TEAM_PAGE } from '@/lib/glossary-team';
import { GOAL_MAX, NAME_MAX, teamHead, teamMark } from '@/lib/team';
import { madeWords } from '@/lib/team-page';
import { cn } from '@/lib/utils';

/** Its words begin where those of the cards under it do. */
const WORDS_EDGE = 'gap-[calc(var(--list-indent)-1.75rem)]';

export function TeamHead({
  team,
  icon,
  members,
  now,
  renaming,
  onRenamed,
  onGoal,
  onBringBack,
  children,
}: {
  team: TeamResponse['team'];
  icon: PickerTarget;
  /** Its sessions as the list has them; null until the list has come. */
  members: readonly HostedSession[] | null;
  now: number;
  renaming: boolean;
  /** The new name, or null when it stays. */
  onRenamed: (name: string | null, how: RenameEnd) => void;
  onGoal: (goal: string | null) => void;
  onBringBack: () => void;
  /** What is done with all of it, under its facts: Message…, Pause. */
  children?: ReactNode;
}): ReactNode {
  if (team.dissolvedAt !== null) {
    return (
      <>
        <div className={GROUP}>
          <div
            data-team-ended=""
            className="flex min-h-(--group-two-h) flex-wrap items-center gap-x-6 gap-y-2 px-2 py-2"
          >
            <div className="grid min-w-0 flex-[1_1_16rem] gap-0.5">
              <h2 className="font-semibold text-sm">{TEAM_PAGE.endedTitle}</h2>
              <p className="text-muted-foreground text-xs phone:text-sm">
                {TEAM_PAGE.endedOn(ago(team.dissolvedAt, now))}
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="pointer-coarse:h-11"
              onClick={onBringBack}
            >
              <Undo2 aria-hidden="true" />
              {TEAM.bringBack}
            </Button>
          </div>
        </div>
        <div className={cn('mt-4 flex items-start', WORDS_EDGE)}>
          <IconMark {...teamMark(team)} size="md" />
          <div className="grid min-w-0 flex-1 gap-1">
            {team.goal && (
              <p data-team-goal="" className="max-w-prose whitespace-pre-wrap break-words text-sm">
                {team.goal}
              </p>
            )}
            <p className="text-muted-foreground text-xs">{madeWords(team)}</p>
          </div>
        </div>
      </>
    );
  }
  const head = members && teamHead(team, members);
  return (
    <div className={cn('flex items-start', WORDS_EDGE)}>
      <ChangeIconButton target={icon} />
      <div className="grid min-w-0 flex-1 gap-1">
        {renaming && (
          <RenameField
            className="max-w-sm"
            label={TEAM_PAGE.editName}
            title={team.name}
            placeholder={team.name}
            onDone={(name, how) => onRenamed(name?.trim().slice(0, NAME_MAX) || null, how)}
          />
        )}
        <Goal goal={team.goal} onSave={onGoal} />
        <p
          data-team-facts=""
          className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground text-xs"
        >
          {/* How it goes is what one comes for: in ink, before who made it. */}
          {head && (
            <span className="text-foreground">{TEAM_PAGE.working(head.working, head.shown)}</span>
          )}
          {head && head.blocked > 0 && (
            <span className="text-foreground">{TEAM.blocked(head.blocked)}</span>
          )}
          <span>{madeWords(team)}</span>
        </p>
        {children}
      </div>
    </div>
  );
}

/** The goal, and a field in its place while it is changed: ⌘ or Ctrl+Enter saves, Esc puts it back. */
function Goal({ goal, onSave }: { goal: string | null; onSave: (goal: string | null) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  const editing = typed !== null;
  useEffect(() => {
    if (editing || !refocus.current) return;
    refocus.current = false;
    button.current?.focus();
  }, [editing]);
  const close = () => {
    refocus.current = true;
    setTyped(null);
  };
  if (typed === null) {
    const open = () => setTyped(goal ?? '');
    if (!goal) {
      return (
        <Button
          ref={button}
          variant="ghost"
          size="sm"
          data-team-goal-edit=""
          onClick={open}
          className="-my-0.5 -ml-2.5 justify-self-start text-muted-foreground pointer-coarse:-my-2 pointer-coarse:h-11"
        >
          <Pencil aria-hidden="true" />
          {TEAM_PAGE.addGoal}
        </Button>
      );
    }
    return (
      <div className="flex items-start gap-1">
        <p
          data-team-goal=""
          className="min-w-0 max-w-prose whitespace-pre-wrap break-words pt-1 text-sm"
        >
          {goal}
        </p>
        <Button
          ref={button}
          variant="ghost"
          size="icon-sm"
          data-team-goal-edit=""
          aria-label={TEAM_PAGE.editGoal}
          title={TEAM_PAGE.editGoal}
          onClick={open}
          className="-my-0.5 shrink-0 text-muted-foreground pointer-coarse:-my-2 pointer-coarse:size-11"
        >
          <Pencil aria-hidden="true" />
        </Button>
      </div>
    );
  }
  const save = () => {
    const next = typed.trim() || null;
    if (next !== goal) onSave(next);
    close();
  };
  return (
    <form
      className="grid max-w-prose gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <Textarea
        // The person asked for this field: what they type next goes into it.
        autoFocus
        rows={3}
        value={typed}
        maxLength={GOAL_MAX}
        aria-label={TEAM.goal}
        placeholder={TEAM.goalHint}
        onChange={(event) => setTyped(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            close();
          } else if (modEnter(event.nativeEvent)) {
            event.preventDefault();
            save();
          }
        }}
      />
      <div className="mb-2 flex gap-2">
        <Button type="submit" size="sm" className="pointer-coarse:h-11">
          {TEAM_PAGE.save}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="pointer-coarse:h-11"
          onClick={close}
        >
          {TEAM_PAGE.cancel}
        </Button>
      </div>
    </form>
  );
}
