// The two dialogs of teams (docs/teams.md): New team…, its name and its goal, with the sessions it
// was asked for already in it; and the question after a row was dropped on a team, since a drag
// lands somewhere by accident more often than a menu does.
import type { HostedSession } from '@shared/types';
import { useNavigate } from '@tanstack/react-router';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { useTeamWrites } from '@/api/teams';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { InlineError } from '@/features/errors/error-box';
import { modEnter } from '@/lib/composing';
import { TEAM } from '@/lib/glossary-team';
import { hostedTitle, shortName } from '@/lib/hosted';
import { GOAL_MAX, leaving, NAME_MAX } from '@/lib/team';
import { closeTeamAsk, useTeamAsk } from './team-store';
import { useTeamActions } from './use-team-actions';

export function TeamDialogs() {
  const { open, seq, ask, from } = useTeamAsk();
  const { add } = useTeamActions();
  if (!ask) return null;
  const close = (next: boolean) => {
    if (!next) closeTeamAsk();
  };
  const focusBack = (event: Event) => {
    if (!from?.isConnected) return;
    event.preventDefault();
    from.focus();
  };
  const title = ask.sessions[0] ? shortName(hostedTitle(ask.sessions[0])) : '';
  const n = ask.sessions.length;

  if (ask.kind === 'add') {
    const { sessions, team } = ask;
    const moving = leaving(sessions, team.id).length;
    return (
      <AlertDialog open={open} onOpenChange={close}>
        <AlertDialogContent data-team-add="" onCloseAutoFocus={focusBack}>
          <AlertDialogHeader>
            <AlertDialogTitle className="break-words">
              {TEAM.askAdd(n, title, team.name)}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {TEAM.askAddBody}
              {moving > 0 && ` ${TEAM.askMoves(moving, n)}`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{TEAM.cancel}</AlertDialogCancel>
            <AlertDialogAction onClick={() => add(sessions, team)}>{TEAM.add}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    );
  }
  const moving = leaving(ask.sessions, null).length;
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent data-team-new="" className="sm:max-w-md" onCloseAutoFocus={focusBack}>
        <DialogHeader>
          <DialogTitle>{TEAM.newTitle}</DialogTitle>
          <DialogDescription className="break-words">
            {TEAM.newAbout}
            {n > 0 && ` ${TEAM.newOf(n, title)}`}
            {moving > 0 && ` ${TEAM.askMoves(moving, n)}`}
          </DialogDescription>
        </DialogHeader>
        <NewTeamForm key={seq} sessions={ask.sessions} startName={ask.name ?? ''} />
      </DialogContent>
    </Dialog>
  );
}

function NewTeamForm({
  sessions,
  startName,
}: {
  sessions: readonly HostedSession[];
  startName: string;
}) {
  const id = useId();
  const navigate = useNavigate();
  const { create } = useTeamWrites();
  const [name, setName] = useState(startName);
  const [goal, setGoal] = useState('');
  const submit = () => {
    const called = name.trim();
    if (!called || create.isPending) return;
    // One session leads the team made of it, as the session that makes one itself does.
    const lead = sessions.length === 1 ? sessions[0]?.id : undefined;
    create.mutate(
      {
        name: called,
        ...(goal.trim() ? { goal: goal.trim() } : {}),
        ...(sessions.length > 0 ? { members: sessions.map((s) => s.id) } : {}),
        ...(lead ? { lead } : {}),
      },
      {
        onSuccess: ({ team }) => {
          closeTeamAsk();
          // Made of nothing, its page is where it is filled; made of rows, they show it.
          if (sessions.length === 0) void navigate({ to: '/team/$id', params: { id: team.id } });
          else toast.success(TEAM.made(team.name));
        },
      },
    );
  };
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="grid gap-2">
        <Label htmlFor={`${id}-name`}>{TEAM.name}</Label>
        <Input
          id={`${id}-name`}
          value={name}
          maxLength={NAME_MAX}
          autoComplete="off"
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-goal`}>{TEAM.goal}</Label>
        <Textarea
          id={`${id}-goal`}
          value={goal}
          rows={3}
          maxLength={GOAL_MAX}
          placeholder={TEAM.goalHint}
          onChange={(event) => setGoal(event.target.value)}
          onKeyDown={(event) => {
            if (!modEnter(event.nativeEvent)) return;
            event.preventDefault();
            submit();
          }}
        />
      </div>
      {create.error && <InlineError title={TEAM.notMade} error={create.error} />}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => closeTeamAsk()}>
          {TEAM.cancel}
        </Button>
        <Button type="submit" disabled={create.isPending || name.trim() === ''}>
          {TEAM.make}
        </Button>
      </DialogFooter>
    </form>
  );
}
