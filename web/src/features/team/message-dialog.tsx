// Writing to a team (docs/teams.md, "Messages, tasks and reports"): to everyone in it, its lead or
// one session, as a message or as a task, with what will happen to it said for each before it is
// sent, and first what it costs where the owner's rule asks before a large context is read again.
// Opened by `askTeam` from anywhere; a file of its own, loaded the first time.
import type { HostedSession, TeamResponse, TeamSend } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { type ReactNode, useId, useRef, useState } from 'react';
import { toast } from 'sonner';
import { hostedSessionsQuery } from '@/api/hosted';
import { teamQuery, useTeamSend } from '@/api/teams';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useColdRule } from '@/features/chat/cold-confirm';
import { InlineError } from '@/features/errors/error-box';
import { StateMark } from '@/features/terminal/state-mark';
import { useMode } from '@/hooks/use-mode';
import { useNow } from '@/hooks/use-now';
import { modEnter } from '@/lib/composing';
import { COLD } from '@/lib/glossary-context';
import { TEAM_SEND } from '@/lib/glossary-team-messages';
import { hostedTitle } from '@/lib/hosted';
import { partShows } from '@/lib/modes';
import {
  reachable,
  type SendPlan,
  type SendTo,
  sendPlan,
  sentTo,
  sentWords,
  sleeping,
  TEXT_MAX,
} from '@/lib/team-messages';
import { stateOf } from '@/lib/terminal-list';
import { closeTeamAsk, focusBackTo, useTeamAsk } from './team-store';

/** What was typed and not sent, by team and by whom it was begun for, while the page stays open. */
const unsent = new Map<string, string>();

const draftOf = (team: string, to: SendTo): string =>
  `${team}:${typeof to === 'string' ? to : to.hostedId}`;

/** How little of the text may be left before the dialog counts it. */
const NEARLY_FULL = 300;

export function MessageDialog(): ReactNode {
  const { open, seq, ask, from } = useTeamAsk();
  const asked = ask?.kind === 'message' ? ask : null;
  const list = useQuery(hostedSessionsQuery).data;
  const { data, error } = useQuery({ ...teamQuery(asked?.team ?? ''), enabled: asked !== null });
  if (!asked) return null;
  const name = data?.team.name ?? list?.teams?.find((t) => t.id === asked.team)?.name ?? '';
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) closeTeamAsk();
      }}
    >
      <DialogContent
        data-team-message-dialog=""
        className="max-h-[92dvh] overflow-y-auto sm:max-w-lg"
        onCloseAutoFocus={(event) => focusBackTo(from, event)}
      >
        {data && list ? (
          <MessageForm
            key={seq}
            data={data}
            sessions={list.sessions}
            start={asked.to}
            asTask={asked.task === true}
          />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="break-words pr-6">{TEAM_SEND.title(name)}</DialogTitle>
              <DialogDescription>{TEAM_SEND.about}</DialogDescription>
            </DialogHeader>
            {error ? <InlineError title={TEAM_SEND.failed} error={error} /> : <Spinner />}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function MessageForm({
  data,
  sessions,
  start,
  asTask,
}: {
  data: TeamResponse;
  sessions: readonly HostedSession[];
  start: SendTo;
  asTask: boolean;
}) {
  const id = useId();
  const now = useNow();
  const navigate = useNavigate();
  const rule = useColdRule();
  const { ctx } = useMode();
  const { team } = data;
  const send = useTeamSend(team.id);
  const all = reachable(data.members, sessions);
  const draft = draftOf(team.id, start);
  const [to, setTo] = useState<SendTo>(() => {
    // The lead as the session it is now: whom it goes to does not change while the dialog is open.
    const lead = start === 'lead' ? sentTo('lead', all)[0] : undefined;
    return lead ? { hostedId: lead.session.id } : start;
  });
  const [text, setText] = useState(() => unsent.get(draft) ?? '');
  const [taskOn, setTaskOn] = useState(asTask);
  const [wakeOn, setWakeOn] = useState(false);
  /** The same press twice is one message; a text changed after a refusal is another. */
  const press = useRef({ of: '', id: '' });

  const recipients = sentTo(to, all);
  const one = to !== 'all';
  const task = one && taskOn;
  const asleep = partShows('teamWake', ctx) ? sleeping(recipients) : 0;
  const wake = asleep > 0 && wakeOn;
  const plan = sendPlan(recipients, { task, wake, paused: !!team.paused, rule, now });
  const costs = plan.some((p) => p.cost !== null);
  const left = TEXT_MAX - text.length;
  const ready = text.trim() !== '' && recipients.length > 0 && !send.isPending;

  const type = (next: string) => {
    setText(next);
    if (next) unsent.set(draft, next);
    else unsent.delete(draft);
  };
  const submit = () => {
    if (!ready) return;
    const body: TeamSend = { text, to, ...(task ? { task } : {}), ...(wake ? { wake } : {}) };
    const of = JSON.stringify(body);
    if (press.current.of !== of)
      press.current = { of, id: `${team.id}-${Date.now().toString(36)}` };
    const words = sentWords(plan, task);
    send.mutate(
      { ...body, sendId: press.current.id },
      {
        onSuccess: () => {
          unsent.delete(draft);
          closeTeamAsk();
          const page = `/team/${encodeURIComponent(team.id)}`;
          toast.success(words.title, {
            description: words.description,
            // On its page the message stands under Messages already.
            action:
              window.location.pathname === page
                ? undefined
                : {
                    label: TEAM_SEND.show,
                    onClick: () => void navigate({ to: '/team/$id', params: { id: team.id } }),
                  },
          });
        },
      },
    );
  };

  return (
    <form
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      onKeyDown={(event) => {
        if (!modEnter(event.nativeEvent)) return;
        event.preventDefault();
        submit();
      }}
    >
      <DialogHeader>
        <DialogTitle className="break-words pr-6">
          {task ? TEAM_SEND.taskTitle(team.name) : TEAM_SEND.title(team.name)}
        </DialogTitle>
        <DialogDescription>{one ? TEAM_SEND.about : TEAM_SEND.aboutMany}</DialogDescription>
      </DialogHeader>

      {all.length === 0 ? (
        <p className="text-muted-foreground text-sm">{TEAM_SEND.nobody}</p>
      ) : (
        <>
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-to`}>{TEAM_SEND.to}</Label>
            <Select
              value={to === 'all' ? 'all' : (recipients[0]?.session.id ?? '')}
              onValueChange={(next) => setTo(next === 'all' ? 'all' : { hostedId: next })}
            >
              <SelectTrigger id={`${id}-to`} className="w-full min-w-0 pointer-coarse:h-11!">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all" className="pointer-coarse:min-h-11">
                  {TEAM_SEND.everyone(all.length)}
                </SelectItem>
                {all.map(({ member, session }) => (
                  <SelectItem
                    key={session.id}
                    value={session.id}
                    className="pointer-coarse:min-h-11"
                  >
                    <span className="truncate">{hostedTitle(session)}</span>
                    {member.role === 'lead' && (
                      <span className="shrink-0 text-muted-foreground">{TEAM_SEND.lead}</span>
                    )}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-text`}>{task ? TEAM_SEND.taskText : TEAM_SEND.text}</Label>
            <Textarea
              id={`${id}-text`}
              // The person asked to write: what they type next goes into it.
              autoFocus
              rows={4}
              value={text}
              maxLength={TEXT_MAX}
              aria-describedby={left <= NEARLY_FULL ? `${id}-left` : undefined}
              onChange={(event) => type(event.target.value)}
              className="max-h-[32dvh]"
            />
            {left <= NEARLY_FULL && (
              <p
                id={`${id}-left`}
                className="text-right text-muted-foreground text-xs tabular-nums"
              >
                {TEAM_SEND.left(left)}
              </p>
            )}
          </div>

          <div className="grid gap-3">
            <Choice
              id={`${id}-task`}
              label={TEAM_SEND.asTask}
              about={one ? TEAM_SEND.asTaskAbout : TEAM_SEND.asTaskOne}
              checked={task}
              disabled={!one}
              onChange={setTaskOn}
            />
            {asleep > 0 && (
              <Choice
                id={`${id}-wake`}
                label={TEAM_SEND.wake(asleep)}
                about={TEAM_SEND.wakeAbout(asleep, recipients.length)}
                checked={wake}
                onChange={setWakeOn}
              />
            )}
          </div>

          <Plan plan={plan} />
        </>
      )}

      {send.error && <InlineError title={TEAM_SEND.failed} error={send.error} />}
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          className="pointer-coarse:h-11"
          onClick={() => closeTeamAsk()}
        >
          {TEAM_SEND.cancel}
        </Button>
        <Button type="submit" className="pointer-coarse:h-11" disabled={!ready}>
          {costs ? COLD.sendAnyway : task ? TEAM_SEND.giveTask : TEAM_SEND.send}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** A switch with its name and what it does: a press anywhere on the words works it. */
function Choice({
  id,
  label,
  about,
  checked,
  disabled = false,
  onChange,
}: {
  id: string;
  label: string;
  about: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-3 pointer-coarse:min-h-11">
      <Label htmlFor={id} className="grid min-w-0 flex-1 gap-0.5 font-normal">
        <span className="font-medium">{label}</span>
        <span id={`${id}-about`} className="text-muted-foreground text-xs leading-normal">
          {about}
        </span>
      </Label>
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        aria-label={label}
        aria-describedby={`${id}-about`}
        onCheckedChange={onChange}
      />
    </div>
  );
}

/** What will happen to it, a line for each it goes to; what one costs stands before that. */
function Plan({ plan }: { plan: readonly SendPlan[] }) {
  if (plan.length === 0) return null;
  const many = plan.length > 1;
  return (
    <section aria-label={TEAM_SEND.plan} aria-live="polite" className="grid gap-1.5">
      <h3 className="font-medium text-sm">{TEAM_SEND.plan}</h3>
      <ul data-team-plan="" className="grid max-h-[28dvh] gap-2 overflow-y-auto text-sm">
        {plan.map((p) => (
          <li
            key={p.id}
            data-team-plan-for={p.id}
            className="grid grid-cols-[var(--gutter-w)_minmax(0,1fr)] gap-x-1"
          >
            <span className="grid h-5 place-items-center">
              <StateMark state={stateOf(p.session)} />
            </span>
            <span className="grid min-w-0">
              {many && (
                <span className="flex min-w-0 gap-1.5">
                  <span className="truncate">{hostedTitle(p.session)}</span>
                  {p.lead && (
                    <span className="shrink-0 text-muted-foreground">{TEAM_SEND.lead}</span>
                  )}
                </span>
              )}
              {p.cost && <span>{p.cost}</span>}
              <span className={many ? 'text-muted-foreground text-xs phone:text-sm' : undefined}>
                {p.words}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
