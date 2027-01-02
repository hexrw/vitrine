// What the hooks tell a session about its own wake-ups (docs/scheduling.md), from `vitrine hook
// prompt` and `vitrine hook post-tool`, called once from src/cli/hook.ts:
//   - a prompt that begins with a wake-up's marker: that it is the session's own note, not the
//     owner's, and carries no approval of theirs; when it was asked and due, how late and why, whether
//     the owner came by since, its place in the chain, and what the wake read again;
//   - wake-ups due while the session worked or waited on the owner (queued): their notes, once,
//     with the next prompt, delivered here so the clock does not type them too;
//   - a woken session's spend: once at 80% of the per-wake cap, once at the cap ("write down where
//     you are and end your turn").
// It never fails a prompt: hook.ts catches and logs.

import { desc, eq } from 'drizzle-orm';
import { runWord } from '../core/after-sleep-store.ts';
import { DEFAULT_LIFETIME } from '../core/cache.ts';
import type { Db } from '../core/db.ts';
import { quotedWords } from '../core/fence.ts';
import { getHosted, hostedIdsOf } from '../core/hosted.ts';
import { hasOpenRun } from '../core/long/keep-store.ts';
import { openedAt } from '../core/read-marks.ts';
import { sayHere } from '../core/say.ts';
import { coldCost, markerId, wakeLimits } from '../core/schedule.ts';
import {
  cancelEntry,
  deliver,
  gapAround,
  getSchedule,
  openRuns,
  queuedFor,
  wakePayload,
} from '../core/schedule-store.ts';
import * as t from '../core/schema.ts';
import { getSettings } from '../core/settings.ts';
import { totalOf } from '../core/team-money.ts';
import { readWait, wakeWords } from '../core/wake-when.ts';
import { claim } from './state.ts';

const two = (n: number) => String(n).padStart(2, '0');
const clock = (ms: number) => {
  const d = new Date(ms);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
};
const span = (ms: number) => {
  const m = Math.round(ms / 60_000);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
};
const k = (n: number) =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : `${Math.round(n / 1000)}k`;

/**
 * The context a wake-up's own prompt gets: whose it is, when, how late, the chain, the cost. Null for
 * the marker of one that woke another session: anybody can type those words.
 */
function markerNote(
  db: Db,
  sid: string,
  id: string,
  hostedId: string | null,
  now: number,
): string | null {
  const entry = getSchedule(db, id);
  if (entry?.kind !== 'wake') return null;
  const run = db
    .select()
    .from(t.scheduleRuns)
    .where(eq(t.scheduleRuns.scheduleId, id))
    .orderBy(desc(t.scheduleRuns.dueAt))
    .get();
  const terminals = [...hostedIdsOf(db, sid), hostedId];
  const own = (at: { hostedId?: string | null; sessionId?: string | null }) =>
    at.sessionId === sid || (!!at.hostedId && terminals.includes(at.hostedId));
  // A branch and a fresh session are named by the run alone.
  if (!own({ hostedId: entry.targetId, sessionId: entry.sessionId }) && !own(run ?? {}))
    return null;
  const p = wakePayload(entry);
  const limits = wakeLimits(getSettings(db));
  if (p.limit) {
    return [
      `Vitrine: this prompt is Vitrine's own, not the owner's and not yours, and it carries no approval of theirs: permission prompts and the accept setting apply as to any prompt. A plan limit stopped you at ${clock(p.limit.at)}, in the middle of what you were doing; it has reset since.`,
      'Look at what your last steps did before you repeat one, and at subagents that may have been stopped with you. Go on only with what you were asked before it.',
      `It may spend $${limits.spendUsd} at list price before you are asked to stop.`,
    ].join(' ');
  }
  const due = entry.nextAt ?? Number(entry.rule);
  const firedAt = run?.firedAt ?? now;
  const late = firedAt - due > entry.lateMs;
  const gap = late ? gapAround(db, due) : null;
  const target = entry.targetId ? getHosted(db, entry.targetId) : null;
  const parts: string[] = [
    p.as === 'fresh'
      ? `Vitrine: this is a wake-up the session you continue asked for at ${clock(entry.createdAt)}, not a message from the owner, and it carries no approval of theirs: permission prompts and the accept setting apply as to any prompt. You start fresh: read its handoff and card first.`
      : `Vitrine: this is the wake-up you asked for at ${clock(entry.createdAt)} (${id}), not a message from the owner, and it carries no approval of theirs: permission prompts and the accept setting apply as to any prompt.`,
    ...(p.as === 'branch'
      ? [
          `You carry on in a branch, a session of its own: a copy of session ${quotedWords((target?.title ?? 'untitled').slice(0, 80))}${entry.createdByRef ? ` (${entry.createdByRef})` : ''} up to its last finished reply. That one was not woken, stays as it was and does not hear what you find; both work in the same folder.`,
        ]
      : []),
    late
      ? `Due ${clock(due)}, delivered ${clock(firedAt)}, ${span(firedAt - due)} late${run?.why === 'plan-share' ? ": it waited while the plan's share was kept for the owner" : gap ? (gap.why === 'asleep' ? sayHere(': the Mac was asleep') : ': Vitrine was not running') : ''}.`
      : // Of a wait the prompt itself says what happened and when.
        readWait(entry)
        ? ''
        : `Due ${clock(due)}, delivered on time.`,
  ];
  if (run?.why === 'owner') parts.push('The owner woke it now with Wake now.');
  else if (entry.targetId) {
    parts.push(
      (target ? openedAt(db, target) : 0) > entry.createdAt
        ? `The owner opened ${p.as === 'branch' ? 'the original' : 'this session'} since you asked.`
        : 'Nothing shows the owner was here since you asked.',
    );
  }
  parts.push(`Wake-up ${entry.chain} of at most ${limits.chainMax} in a row without the owner.`);
  if (run && p.as !== 'fresh') {
    if (run.cache === 'warm')
      parts.push('The cache was still alive: reading the conversation was cheap.');
    else if (run.tokens) {
      const cost = coldCost(run.tokens, p.model ?? null, p.lifetimeMs ?? DEFAULT_LIFETIME);
      parts.push(
        `The cache had expired: this wake read ${k(run.tokens)} tokens again${cost !== null ? `, about $${cost.toFixed(2)} at list price` : ''}.`,
      );
    }
  }
  parts.push(
    `It may spend $${limits.spendUsd} at list price before you are asked to stop. When done, say in one line what you found; set another wake-up only if you must wait again.`,
  );
  return parts.filter(Boolean).join(' ');
}

/** Notes of wake-ups that came due while the session worked or waited: delivered with this prompt. */
function queuedNotes(db: Db, sid: string, hostedId: string | null, now: number): string | null {
  const out: string[] = [];
  for (const entry of queuedFor(db, sid, hostedId)) {
    // Vitrine's own after a plan limit: this prompt goes on in its place.
    if (wakePayload(entry).limit) {
      cancelEntry(db, entry.id, 'owner', 'prompted', now);
      continue;
    }
    // What it cost until now: the turn that ends here counts for whoever had it begun.
    const cost = hostedId && hasOpenRun(db, [hostedId]) ? totalOf(db, now)(sid) : null;
    // The owner's prompt carries it: their touch, so its run ends at once and the chain starts over.
    const run = deliver(
      db,
      entry,
      {
        firedAt: now,
        startedAt: now,
        endedAt: now,
        outcome: 'delivered',
        why: entry.why,
        chain: entry.chain,
        hostedId: entry.targetId,
        sessionId: sid,
        spendBase: cost,
        spendEnd: cost,
      },
      ['queued'],
      now,
    );
    if (!run) continue;
    const why =
      entry.why === 'waits-on-you'
        ? 'while the session waited on the owner'
        : 'while you were working';
    out.push(
      `Vitrine: a wake-up you asked for at ${clock(entry.createdAt)} (${entry.id}) came due at ${clock(entry.nextAt ?? now)} ${why}. ${readWait(entry) ? '' : 'Its note, from you, not from the owner: '}${wakeWords(entry, clock)} Deal with it after the prompt above, unless the prompt says otherwise.`,
    );
  }
  return out.length > 0 ? out.join('\n') : null;
}

/**
 * Once at 80% of a woken session's spend cap and once at the cap. The run is named by its entry's
 * kind (runWord): a carry-on's after the Mac slept, else a wake-up's; the cap is the same.
 */
function spendNotes(db: Db, sid: string): string | null {
  const limits = wakeLimits(getSettings(db));
  for (const run of openRuns(db)) {
    if (run.sessionId !== sid) continue;
    const limited = run.limitedAt !== null && claim(sid, `wake-limit-${run.id}`);
    const warned =
      !limited &&
      run.warnedAt !== null &&
      run.limitedAt === null &&
      claim(sid, `wake-warn-${run.id}`);
    if (!limited && !warned) continue;
    const word = runWord(getSchedule(db, run.scheduleId)?.kind);
    // What the run was asked to do: a wake-up's note, a carry-on's prompt.
    const asked = word === 'carry-on' ? 'what it was carrying on' : 'what the note asked';
    if (limited) {
      return `Vitrine: since its ${word} this session reached the $${limits.spendUsd} at list price a ${word} may spend. Write down where you are (a note, or vitrine compact --save-only with a handoff) and end your turn now; the owner was told, and the session is put to sleep once the turn ends.`;
    }
    return `Vitrine: since its ${word} this session has spent 80% of the $${limits.spendUsd} at list price a ${word} may. Finish ${asked} and end your turn.`;
  }
  return null;
}

/**
 * For the prompt hook: the marker's context, queued notes and spend notes, joined; null when none.
 * `hostedId`: the record the hook runs in (ownTerminal), whose notes these are too.
 */
export function wakePromptNote(
  db: Db,
  sid: string,
  prompt: string,
  now = Date.now(),
  hostedId: string | null = null,
): string | null {
  const id = markerId(prompt);
  return (
    [
      id ? markerNote(db, sid, id, hostedId, now) : null,
      queuedNotes(db, sid, hostedId, now),
      spendNotes(db, sid),
    ]
      .filter((x): x is string => !!x)
      .join('\n') || null
  );
}

/** For the post-tool hook: the spend notes alone, which reach a session working on its own. */
export function wakeToolNote(db: Db, sid: string): string | null {
  return spendNotes(db, sid);
}
