// A card's act, run on the server with no model: when the owner presses it, or at once when the
// server's "asked now" rule let it (rules.ts). Before a press it checks the card still means what
// it said: the session is there and in the state the card was made for; otherwise the card goes
// stale and says why. Each act is recorded (master_actions) for the session's Activity, with what
// puts it back for the reversible ones (archive, keep awake, rename).
import type { Db } from '../../core/db.ts';
import { readLive } from '../../core/sessions.ts';
import { worktreeNameOf } from '../../shared/start-where.ts';
import type { HostedSession, MasterTarget } from '../../shared/types.ts';
import type { MasterActs } from './acts.ts';
import {
  addAction,
  type CardPayload,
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

/** Why a card no longer means what it said, or null: the target now against when it was made. */
export function staleWhy(card: StoredCard, now: HostedSession | null): string | null {
  const p = card.payload;
  if (card.kind === 'start') return null;
  if (card.kind === 'resume') {
    const id = p.start?.resume;
    return id && readLive().has(id) ? 'that session runs now' : null;
  }
  if (!now) return 'the session is gone';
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
      return facts.archived === (p.on ?? true)
        ? p.on === false
          ? 'it is back already'
          : 'it is archived already'
        : null;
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
 * Runs a card's act. `by` says who decided: the owner's press (the card is checked against the
 * session first) or the asked-now rule (the tool read the session just now). The card's row and
 * its record are written here; a failure leaves the card failed with the words why.
 */
export async function runCard(
  deps: CardDeps,
  card: StoredCard,
  by: 'press' | 'asked-now',
): Promise<CardRun> {
  const { db, acts } = deps;
  const p = card.payload;
  const target = p.target;
  let now: HostedSession | null = null;
  if (target) {
    try {
      now = (await deps.hosted()).find((h) => h.id === target.hosted) ?? null;
    } catch {
      now = null;
    }
  }
  const finish = (run: CardRun, extra: Partial<CardPayload> = {}) => {
    updateCard(db, card.id, {
      state: run.state,
      outcome: run.outcome,
      decidedAt: deps.now(),
      decidedBy: by,
      ...(Object.keys(extra).length > 0 ? { payload: { ...p, ...extra } } : {}),
    });
    return run;
  };
  if (by === 'press') {
    const why = staleWhy(card, now);
    if (why) return finish({ state: 'stale', outcome: why });
  }

  let undo: Undo | null = null;
  let text: string | null = null;
  let outcome = '';
  let started: HostedSession | null = null;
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
        started = await acts.start({
          cwd,
          title: s.title,
          prompt: card.kind === 'start' ? s.prompt : null,
          model: s.model,
          resume: card.kind === 'resume' ? (s.resume ?? null) : null,
          trust: s.project !== null,
        });
        text = s.prompt;
        outcome =
          card.kind === 'start'
            ? `Started it in ${cwd}${s.model ? ` on ${s.model}` : ''}.`
            : 'Resumed it.';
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
  return finish({ state: 'done', outcome }, started ? { started: started.id } : {});
}
