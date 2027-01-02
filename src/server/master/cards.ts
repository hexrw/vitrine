// A card's act, run on the server with no model: when the owner presses it, or at once when the
// server's "asked now" rule let it (rules.ts). Before a press it checks the card still means what
// it said: the session is there and in the state the card was made for; otherwise the card goes
// stale and says why. Each act is recorded (master_actions) for the session's Activity, with what
// puts it back for the reversible ones (archive, keep awake, rename).
//
// A send types its exact text into each ticked target that can take it: the record for the
// prompt hook is written before the typing (master_sends), each target's caps are checked again,
// and the reply is watched under the card. An answer goes through To do's own functions: a
// recorded question is given (now or with the next prompt), a held request answered.
import { AnswerError, giveAnswer } from '../../core/answers.ts';
import { changeAnswer } from '../../core/changed-answers.ts';
import { type Db, newId } from '../../core/db.ts';
import { forgetSend, recordSend } from '../../core/master-sends.ts';
import { readLive } from '../../core/sessions.ts';
import { getSettings } from '../../core/settings.ts';
import {
  createTeam,
  membersOf,
  ownerGoesOn,
  pauseTeam,
  standing,
  teamRules,
} from '../../core/teams.ts';
import { worktreeNameOf } from '../../shared/start-where.ts';
import type {
  ChatAnswer,
  HostedSession,
  MasterCardTeam,
  MasterPress,
  MasterSendTarget,
  MasterTarget,
} from '../../shared/types.ts';
import type { MasterActs, MasterAnswers } from './acts.ts';
import {
  addAction,
  type CardPayload,
  type DecidedBy,
  type StoredCard,
  type TargetFacts,
  type Undo,
  updateCard,
} from './store.ts';

export interface CardDeps {
  db: Db;
  acts: MasterActs;
  now: () => number;
  hosted: () => Promise<HostedSession[]>;
  /** Watch a session for the reply to what was just typed into it. */
  watch: (target: MasterTarget, actionId: string | null, messageId: string | null) => void;
  /** Why a send to this session would pass a cap now, or null (rules.ts sendCap). */
  cap?: (hosted: { id: string; title: string }) => string | null;
  /** How answers reach a session (To do's functions); absent: answer cards fail and say so. */
  answers?: MasterAnswers | null;
}

export interface CardRun {
  state: 'done' | 'failed' | 'stale';
  outcome: string;
}

export function factsOf(h: HostedSession): TargetFacts {
  return {
    state: h.state,
    status: h.state === 'running' ? (h.status ?? null) : null,
    archived: h.archivedAt != null,
    keepAwake: h.keepAwake === true,
    title: h.title,
  };
}

const quote = (text: string | null) => `“${text ?? ''}”`;

const GONE = 'the session is gone';

/** An archive card's rule: why archiving (on) or bringing back (off) is done already, or null. */
const archivedAlready = (facts: TargetFacts, on: boolean): string | null =>
  facts.archived === on ? (on ? 'it is archived already' : 'it is back already') : null;

/** Why a card no longer means what it said, or null: the target now against when it was made. */
export function staleWhy(card: StoredCard, now: HostedSession | null): string | null {
  const p = card.payload;
  // A team's sessions are checked as it is made, or as the act runs (src/core/teams.ts).
  if (card.kind === 'start' || card.kind === 'team' || card.kind === 'team_act') return null;
  if (card.kind === 'resume') {
    const id = p.start?.resume;
    return id && readLive().has(id) ? 'that session runs now' : null;
  }
  if (!now) return GONE;
  const seen = p.seen ?? null;
  const facts = factsOf(now);
  switch (card.kind) {
    case 'wake':
      return facts.state === 'running' ? 'it is running already' : null;
    case 'stop':
      return facts.state === 'running' && facts.status === 'busy'
        ? null
        : 'it is no longer working';
    case 'sleep':
      if (facts.state !== 'running') return 'it is asleep already';
      if (facts.status === 'busy' && seen?.status !== 'busy') return 'it started working since';
      return null;
    case 'archive':
      return archivedAlready(facts, p.on ?? true);
    case 'keep_awake':
      return facts.keepAwake === (p.on ?? true)
        ? `Keep awake is ${p.on === false ? 'off' : 'on'} already`
        : null;
    case 'rename':
      if (seen && facts.title !== seen.title)
        return `its title changed since, to ${quote(facts.title)}`;
      return null;
    case 'compact':
      return seen && facts.state !== seen.state ? `it is ${facts.state} now` : null;
  }
  return null;
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Why a start's Undo (Stop and archive it) no longer means what it said, or null. The card rules'
 * own words where they apply (an archive card's: the session gone, archived already), and two of
 * its own: someone wrote to it after the start (`prompts`: its transcript's prompts since then,
 * more than the start's own), or its process was started again since (woken or resumed; the
 * daemon's own resume after a restart does not count). A rename or Keep awake does not make it
 * stale, as the facts a rename or keep_awake card compares are left out: the owner may still want
 * the start put back after either.
 */
export function startUndoStale(
  plan: Extract<Undo, { kind: 'start' }>,
  now: HostedSession | null,
  prompts: number | null,
): string | null {
  if (!now) return GONE;
  const archived = archivedAlready(factsOf(now), true);
  if (archived) return archived;
  if ((prompts ?? 0) > plan.own) return 'someone wrote to it since it was started';
  const resumed =
    typeof plan.startedAt === 'number' &&
    now.startedAt != null &&
    now.startedAt > plan.startedAt &&
    now.restartResumedAt == null;
  return resumed ? 'it was woken or resumed since it was started' : null;
}

/** An answer to a held request in a few words, for the card's record and the Activity. */
export function answerWords(answer: ChatAnswer): string {
  switch (answer.kind) {
    case 'allow':
      return 'Allow once';
    case 'always':
      return 'Always allow';
    case 'deny':
      return answer.message ? `Deny: ${answer.message}` : 'Deny';
    case 'answers':
      return Object.values(answer.answers).join('; ');
    case 'approve':
      return `Approve, then ${answer.mode}`;
    case 'keep-planning':
      return `Keep planning: ${answer.message}`;
    case 'elicit':
      return answer.action === 'accept' ? 'Send' : answer.action;
    case 'refusal':
      return answer.choice;
  }
}

type Finish = (run: CardRun, extra?: Partial<CardPayload>) => CardRun;

/** A send card: the exact text into each ticked target that can take it. */
async function runSend(
  deps: CardDeps,
  card: StoredCard,
  by: DecidedBy,
  ticks: readonly string[] | undefined,
  finish: Finish,
): Promise<CardRun> {
  const { db, acts } = deps;
  const send = card.payload.send;
  if (!send) return finish({ state: 'failed', outcome: 'the card holds no message' });
  let sessions: HostedSession[] = [];
  try {
    sessions = await deps.hosted();
  } catch {
    sessions = [];
  }
  const byId = new Map(sessions.map((h) => [h.id, h]));
  const targets: MasterSendTarget[] = send.targets.map((x) => ({ ...x }));
  let sent = 0;
  let tried = 0;
  for (const x of targets) {
    if (x.refused) continue;
    if (ticks && !ticks.includes(x.target.hosted)) {
      x.outcome = 'Not ticked.';
      continue;
    }
    tried++;
    const h = byId.get(x.target.hosted);
    if (!h) {
      x.outcome = 'The session is gone.';
      continue;
    }
    const capped = deps.cap?.({ id: h.id, title: x.target.title }) ?? null;
    if (capped) {
      x.outcome = capped;
      continue;
    }
    // Recorded before the typing: the prompt hook may read it before the daemon answers.
    const id = newId();
    const sessionId = h.claudeSessionId ?? null;
    recordSend(db, { actionId: id, sessionId, hostedId: h.id, text: send.text, now: deps.now() });
    const record = (outcome: string, session: string | null) =>
      addAction(db, {
        id,
        cardId: card.id,
        tool: 'send',
        hostedId: h.id,
        sessionId: session,
        title: x.target.title,
        text: send.text,
        why: send.why,
        approvedBy: by,
        outcome,
        now: deps.now(),
      });
    try {
      const after = await acts.prompt(h.id, send.text);
      record('Sent.', after.claudeSessionId ?? sessionId);
      deps.watch(x.target, id, card.messageId);
      x.outcome = 'Sent.';
      sent++;
    } catch (error) {
      forgetSend(db, id);
      const said = errorText(error);
      record(`failed: ${said}`, sessionId);
      x.outcome = `Did not go: ${said}`;
    }
  }
  const extra = { send: { ...send, targets } };
  if (sent > 0) {
    const outcome =
      sent === tried ? (sent === 1 ? 'Sent.' : `Sent to ${sent}.`) : `Sent to ${sent} of ${tried}.`;
    return finish({ state: 'done', outcome }, extra);
  }
  const why =
    tried === 0
      ? targets.every((x) => x.refused)
        ? (targets[0]?.refused ?? 'no session can take it')
        : 'nothing was ticked'
      : (targets.find((x) => x.outcome && x.outcome !== 'Not ticked.')?.outcome ?? 'it did not go');
  return finish({ state: 'failed', outcome: why }, extra);
}

/** An answer card: through To do's own functions, the owner's choice on it, else the suggestion. */
async function runAnswer(
  deps: CardDeps,
  card: StoredCard,
  by: DecidedBy,
  choice: MasterPress,
  finish: Finish,
): Promise<CardRun> {
  const { db } = deps;
  const a = card.payload.answer;
  const target = card.payload.target;
  if (!a) return finish({ state: 'failed', outcome: 'the card holds no answer' });
  let text: string;
  let outcome: string;
  try {
    if (a.question) {
      // A changed answer wakes no session unless the owner chose so.
      const via = choice.via ?? (a.change ? 'next' : 'now');
      text = a.text ?? '';
      let record = a.question;
      try {
        if (a.change) {
          // The card's id is the change's: pressed twice, it is one change.
          const change = { text, via, id: card.id, from: 'master' as const };
          record = changeAnswer(db, a.question, change, deps.now()).record.id;
        } else giveAnswer(db, a.question, text, via, deps.now(), 'master');
      } catch (error) {
        if (error instanceof AnswerError && error.status !== 400) {
          return finish({
            state: 'stale',
            outcome: a.change ? error.message : `the question is not open now (${error.message})`,
          });
        }
        throw error;
      }
      if (via === 'now') {
        if (!deps.answers) throw new Error('answers cannot be typed in from here');
        await deps.answers.deliver(record);
      }
      const done = a.change ? 'Answer changed' : 'Answered';
      outcome = via === 'now' ? `${done} now.` : `${done}; it goes with the next prompt.`;
    } else {
      const answer = choice.answer ?? a.answer;
      if (!a.request || !answer) throw new Error('the card holds no answer');
      if (!deps.answers) throw new Error('held requests cannot be answered from here');
      text = answerWords(answer);
      const result = await deps.answers.answer(a.request, answer);
      if (result.outcome === 'gone') {
        return finish({ state: 'stale', outcome: 'it was answered elsewhere, or it ended' });
      }
      outcome = `Answered: ${text}.`;
    }
  } catch (error) {
    const said = errorText(error);
    addAction(db, {
      cardId: card.id,
      tool: card.kind,
      hostedId: target?.hosted ?? null,
      sessionId: a.sessionId,
      title: target?.title ?? null,
      text: a.text,
      why: a.reason,
      approvedBy: by,
      outcome: `failed: ${said}`,
      now: deps.now(),
    });
    return finish({ state: 'failed', outcome: said });
  }
  addAction(db, {
    cardId: card.id,
    tool: card.kind,
    hostedId: target?.hosted ?? null,
    sessionId: a.sessionId,
    title: target?.title ?? null,
    text,
    why: a.reason,
    approvedBy: by,
    outcome,
    now: deps.now(),
  });
  return finish({ state: 'done', outcome });
}

/** A worktree's name for a new session: from its ticket, else its title; one not taken. */
async function newWorktree(
  acts: MasterActs,
  p: NonNullable<CardPayload['start']>,
  folder: string,
): Promise<string> {
  const base = worktreeNameOf(p.ticket ?? p.title ?? '') || 'session';
  let last: unknown = null;
  for (let n = 1; n <= 5; n++) {
    const name = n === 1 ? base : `${base}-${n}`;
    try {
      return await acts.worktree({ project: p.project ?? '', folder, name });
    } catch (error) {
      last = error;
      if (!/already exists/.test(errorText(error))) throw error;
    }
  }
  throw last instanceof Error ? last : new Error('no free worktree name');
}

/**
 * What a press does to a team, by the owner's own word. Stop and archive reach the sessions the card
 * named that are still in the team, one by one; one that fails does not keep the others.
 */
async function runTeamAct(deps: CardDeps, plan: MasterCardTeam): Promise<string> {
  const { db, acts } = deps;
  if (teamRules(getSettings(db)).teams === 'off') {
    throw new Error('teams are off (Settings, Sessions: Teams)');
  }
  const team = standing(db, plan.id ?? '');
  if (plan.act === 'pause') {
    pauseTeam(db, team.id, 'owner', null, deps.now());
    return `Paused the team ${quote(team.name)}. What works goes on to its end.`;
  }
  if (plan.act === 'go_on') {
    ownerGoesOn(db, team.id, deps.now());
    return `The team ${quote(team.name)} goes on.`;
  }
  const inside = new Set(membersOf(db, team.id).map((m) => m.hostedId));
  const hosted = new Map((await deps.hosted()).map((h) => [h.id, h]));
  const reach = plan.members.filter((m) => {
    const h = hosted.get(m.hosted);
    if (!h || !inside.has(m.hosted)) return false;
    return plan.act === 'stop'
      ? h.state === 'running' && h.status === 'busy'
      : h.archivedAt == null;
  });
  if (reach.length === 0) {
    throw new Error(
      plan.act === 'stop' ? 'none of them works any more' : 'none is left to archive',
    );
  }
  const failed: string[] = [];
  const reached: string[] = [];
  for (const m of reach) {
    try {
      await (plan.act === 'stop' ? acts.stop(m.hosted) : acts.archive(m.hosted, true));
      reached.push(quote(m.title));
    } catch (error) {
      failed.push(`${quote(m.title)} (${errorText(error)})`);
    }
  }
  if (reached.length === 0) throw new Error(failed.join(', '));
  const did = reached.join(', ');
  const said = plan.act === 'stop' ? `Stopped the turn of ${did}.` : `Archived ${did}.`;
  return failed.length > 0 ? `${said} Not ${failed.join(', ')}.` : said;
}

/**
 * Runs a card's act. `by` says who decided: the owner's press (the card is checked against the
 * session first), the asked-now rule or "Act right away" (the tool read the session just now). The card's row and
 * its record are written here; a failure leaves the card failed with the words why.
 */
export async function runCard(
  deps: CardDeps,
  card: StoredCard,
  by: DecidedBy,
  choice: MasterPress = {},
): Promise<CardRun> {
  const { db, acts } = deps;
  const p = card.payload;
  const target = p.target;
  const done: Finish = (run, extra = {}) => {
    updateCard(db, card.id, {
      state: run.state,
      outcome: run.outcome,
      decidedAt: deps.now(),
      decidedBy: by,
      ...(Object.keys(extra).length > 0 ? { payload: { ...p, ...extra } } : {}),
    });
    return run;
  };
  if (card.kind === 'send') return runSend(deps, card, by, choice.ticks, done);
  if (
    card.kind === 'answer_question' ||
    card.kind === 'answer_permission' ||
    card.kind === 'answer_plan'
  ) {
    return runAnswer(deps, card, by, choice, done);
  }
  let now: HostedSession | null = null;
  if (target) {
    try {
      now = (await deps.hosted()).find((h) => h.id === target.hosted) ?? null;
    } catch {
      now = null;
    }
  }
  const finish = done;
  if (by === 'press') {
    const why = staleWhy(card, now);
    if (why) return finish({ state: 'stale', outcome: why });
  }

  let undo: Undo | null = null;
  let text: string | null = null;
  let outcome = '';
  let started: HostedSession | null = null;
  let made: string | null = null;
  const id = target?.hosted ?? '';
  try {
    switch (card.kind) {
      case 'wake':
        await acts.wake(id);
        outcome = 'Woke it.';
        break;
      case 'stop':
        await acts.stop(id);
        outcome = 'Stopped its turn (Esc).';
        break;
      case 'sleep':
        await acts.sleep(id);
        outcome = 'Put it to sleep.';
        break;
      case 'compact':
        text = p.focus ?? '';
        await acts.compact(id, text);
        outcome = text ? `Typed /compact ${text}` : 'Typed /compact';
        break;
      case 'archive': {
        const on = p.on ?? true;
        await acts.archive(id, on);
        undo = { kind: 'archive', hosted: id, archived: !on };
        outcome = on ? 'Archived it.' : 'Brought it back.';
        break;
      }
      case 'keep_awake': {
        const on = p.on ?? true;
        await acts.keepAwake(id, on);
        undo = { kind: 'keep_awake', hosted: id, on: !on };
        outcome = on ? 'Keep awake is on.' : 'Keep awake is off.';
        break;
      }
      case 'rename': {
        const to = p.rename?.to ?? '';
        const before = now?.title ?? p.rename?.from ?? null;
        await acts.rename(id, to);
        undo = { kind: 'rename', hosted: id, title: before, set: to };
        text = to;
        outcome = `Renamed it ${quote(to)}.`;
        break;
      }
      case 'start':
      case 'resume': {
        const s = p.start;
        if (!s) throw new Error('the card holds no session to start');
        let cwd: string | null = s.folder;
        if (card.kind === 'start' && s.where) {
          if (s.where.kind === 'worktree') cwd = s.where.worktree;
          else if (s.where.kind === 'folder') cwd = s.where.folder;
          else if (s.where.folder) cwd = await newWorktree(acts, s, s.where.folder);
        }
        if (!cwd) throw new Error('no folder to start it in');
        // The message the card shows is the one sent, also one made from its ticket.
        const prompt = card.kind === 'start' ? s.prompt || s.ticketPrompt || null : null;
        started = await acts.start({
          cwd,
          title: s.title,
          prompt,
          model: s.model,
          resume: card.kind === 'resume' ? (s.resume ?? null) : null,
          trust: s.project !== null,
          // The session's own ticket, and its first message on a card that holds none.
          ...(card.kind === 'start' && s.ticket ? { ticket: s.ticket } : {}),
          ...(s.backing ? { backing: s.backing } : {}),
          ...(by === 'right-away' ? { byItself: true } : {}),
        });
        text = prompt;
        // Started right away: its Undo stops and archives it, until someone writes to it.
        if (by === 'right-away') {
          const own = card.kind === 'start' && (s.prompt || s.ticket) ? 1 : 0;
          undo = {
            kind: 'start',
            hosted: started.id,
            at: card.createdAt,
            own,
            startedAt: started.startedAt ?? null,
          };
        }
        outcome =
          card.kind === 'start'
            ? `Started it in ${cwd}${s.model ? ` on ${s.model}` : ''}.`
            : 'Resumed it.';
        break;
      }
      case 'team': {
        const plan = p.team;
        if (!plan) throw new Error('the card holds no team');
        const rules = teamRules(getSettings(db));
        if (rules.teams === 'off') throw new Error('teams are off (Settings, Sessions: Teams)');
        made = createTeam(
          db,
          {
            name: plan.name,
            goal: plan.goal,
            members: plan.members.map((m) => m.hosted),
            lead: plan.lead,
          },
          // One that is in another team by now stays there, and the card says so.
          { by: 'master', move: false, most: rules.most },
          deps.now(),
        );
        undo = { kind: 'team', team: made };
        text = plan.name;
        outcome = `Made the team ${quote(plan.name)}.`;
        break;
      }
      case 'team_act': {
        if (!p.team?.act) throw new Error('the card holds no team');
        outcome = await runTeamAct(deps, p.team);
        text = p.team.name;
        break;
      }
      default:
        throw new Error(`no such act: ${card.kind}`);
    }
  } catch (error) {
    const said = errorText(error);
    addAction(db, {
      cardId: card.id,
      tool: card.kind,
      hostedId: target?.hosted ?? null,
      sessionId: now?.claudeSessionId ?? null,
      title: target?.title ?? p.start?.title ?? null,
      text,
      why: card.why,
      approvedBy: by,
      outcome: `failed: ${said}`,
      now: deps.now(),
    });
    return finish({ state: 'failed', outcome: said });
  }
  const action = addAction(db, {
    cardId: card.id,
    tool: card.kind,
    hostedId: started?.id ?? target?.hosted ?? null,
    sessionId: started?.claudeSessionId ?? now?.claudeSessionId ?? p.start?.resume ?? null,
    title: target?.title ?? p.start?.title ?? null,
    text,
    why: card.why,
    approvedBy: by,
    outcome,
    undo,
    now: deps.now(),
  });
  if (started && card.kind === 'start' && p.start?.prompt) {
    deps.watch(
      {
        hosted: started.id,
        title: p.start.title ?? started.title ?? started.cwd,
        project: p.start.projectName,
      },
      action.id,
      card.messageId,
    );
  }
  return finish(
    { state: 'done', outcome },
    {
      ...(started ? { started: started.id } : {}),
      ...(made && p.team ? { team: { ...p.team, id: made } } : {}),
    },
  );
}
