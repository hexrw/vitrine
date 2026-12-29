// How a session's work was confirmed: the hints `vitrine card` and `vitrine ls` add under
// "worth a look", the block `vitrine verified` prints for the end of a reply, the small state
// the board shows per session, and the owner's own word on it ("Looks right", "Not right").
// Nothing here is required: the session chooses what fits its work and may say why something
// does not apply (`--na`), which silences the hint. None of it applies to sessions that
// started before the store first ran this code (`checksSince`, set by a migration).
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { ownersCheck, ownerVerdict, reportedCheck } from '../shared/owners-check.ts';
import { criterionProof, decisionGroup, watchedFailing } from '../shared/record-view.ts';
import type {
  CheckBrief,
  CheckLabel,
  HumanActionRecord,
  SessionStatus,
  VerificationRecord,
  WorkRecord,
} from '../shared/types.ts';
import type { Db } from './db.ts';
import { labelOf, recordsOfKinds } from './records.ts';
import * as t from './schema.ts';
import type { TaskTypeDef } from './task-types.ts';

/** The settings row that holds when this store first ran a build with checks that say how. */
export const CHECKS_SINCE = 'checksSince';
/** At most this many hints at once. */
export const HINTS_MAX = 3;

/** When checks began to say how they were confirmed in this store; null when unknown. */
export function checksSince(db: Db): number | null {
  const row = db
    .select({ value: t.settings.value })
    .from(t.settings)
    .where(eq(t.settings.key, CHECKS_SINCE))
    .get();
  const value = row ? Number(row.value) : Number.NaN;
  return Number.isFinite(value) ? value : null;
}

/** True for a session that started once checks said how (hints and the board's state apply). */
export const isGated = (startedAt: number | null | undefined, since: number | null) =>
  since !== null && typeof startedAt === 'number' && startedAt >= since;

const ofKind = <K extends WorkRecord['kind']>(records: readonly WorkRecord[], kind: K) =>
  records.filter((r): r is Extract<WorkRecord, { kind: K }> => r.kind === kind);

const label = (c: VerificationRecord): CheckLabel => c.label ?? labelOf(c);
const byTime = (a: WorkRecord, b: WorkRecord) =>
  a.createdAt - b.createdAt || a.position - b.position;
const squash = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();

/** What makes two checks the same check: the same command, else the same place, else the same words. */
function sameCheck(a: VerificationRecord, b: VerificationRecord): boolean {
  if (a.command && b.command) return squash(a.command) === squash(b.command);
  if (a.at && b.at) return squash(a.at) === squash(b.at);
  return squash(a.text) === squash(b.text);
}

// ------------------------------------------------------------------ hints

/** A suggestion, never a failure: what looks missing, and how to add it or say why not. */
export interface Hint {
  text: string;
  fix: string;
}

export interface HintInput {
  type: TaskTypeDef | null;
  records: readonly WorkRecord[];
  /** The session edited files a person sees (pages, components, styles). */
  uiChanged: boolean;
  /** The session's page holds a screenshot or a video. */
  captures: boolean;
  /** The work was reported done: a summary, a goal met, or a line for the owner to check. */
  reportedDone: boolean;
}

/** Types whose visible changes deserve steps, a capture and a way for the owner to check. */
const VISIBLE = new Set(['feature', 'bugfix']);
/** Types where something can usually be run, not only read. */
const RUNNABLE = new Set(['feature', 'bugfix', 'refactor', 'ops']);

const ref = (letter: string, r: WorkRecord) => `${letter}${r.position}`;
const orList = (parts: string[]) =>
  parts.length < 2 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} or ${parts.at(-1)}`;

/**
 * What looks missing given the task type and what happened, at most HINTS_MAX: a visible
 * change nobody can see or check, a bugfix whose passing check does not repeat the failing
 * one, a criterion met with no check behind it, work reported done on read-only checks. A
 * reason given with --na (on any check for the session's hints, on the criterion for its own)
 * answers a hint for good.
 */
export function checkHints({
  type,
  records,
  uiChanged,
  captures,
  reportedDone,
}: HintInput): Hint[] {
  const hints: Hint[] = [];
  const checks = ofKind(records, 'verification').sort(byTime);
  const done = checks.filter((c) => !c.notVerified);
  const passing = done.filter((c) => c.state === 'passed');
  const answered = checks.some((c) => !!c.na);
  const verdict = ownerVerdict(records);
  const last = checks.at(-1);
  const name = type?.name ?? '';

  if (!answered && VISIBLE.has(name) && (uiChanged || done.some((c) => label(c) === 'seen'))) {
    const steps = checks.some((c) => (c.steps?.length ?? 0) > 0);
    const yourself = checks.some((c) => !!c.checkYourself);
    if (!yourself || (!captures && !steps)) {
      const missing = [
        captures ? '' : 'capture',
        steps ? '' : 'steps to reproduce',
        yourself ? '' : 'check-it-yourself line',
      ].filter(Boolean);
      hints.push({
        text: `a visible change, with no ${orList(missing)} yet`,
        fix: `vitrine mark ${last ? ref('v', last) : 'vN'} --step ... --check-yourself ... -e ID, or --na "why not"`,
      });
    }
  }

  if (!answered && name === 'bugfix') {
    const failing = done.filter((c) => c.state === 'failed' || c.state === 'blocked');
    const repeated = failing.some((f) =>
      passing.some((p) => p.createdAt >= f.createdAt && sameCheck(f, p)),
    );
    const first = failing[0];
    // A passing check that says how it was seen failing has shown it already.
    if (first && passing.length > 0 && !repeated && !passing.some((p) => p.red)) {
      hints.push({
        text: `no passing check repeats the failing one (${ref('v', first)})`,
        fix: 'run the same command or steps again and record it, or --na "why not"',
      });
    }
  }

  const bare = ofKind(records, 'criterion').filter(
    (c) => criterionProof(c, records)?.by === 'none',
  );
  if (bare.length > 0) {
    const refs = bare.slice(0, 3).map((c) => ref('c', c));
    hints.push({
      text: `${refs.join(' ')}${bare.length > 3 ? '...' : ''} met with no check behind it`,
      fix: `vitrine verify ... --meets ${refs[0]}, or vitrine mark ${refs[0]} --na "why"`,
    });
  }
  const reported = ofKind(records, 'criterion').filter(
    (c) => criterionProof(c, records)?.by === 'report',
  );
  if (reported.length > 0) {
    const refs = reported.slice(0, 3).map((c) => ref('c', c));
    hints.push({
      text: `${refs.join(' ')}${reported.length > 3 ? '...' : ''} met only on your report of the owner's check`,
      fix: `they press Confirm on the session's page, or vitrine verify ... --meets ${refs[0]}`,
    });
  }

  if (
    !answered &&
    RUNNABLE.has(name) &&
    reportedDone &&
    passing.length > 0 &&
    passing.every((c) => label(c) === 'read') &&
    !(verdict && ownersCheck(verdict))
  ) {
    hints.push({
      text: 'only read the code so far',
      fix: 'run or open it if you can, or say why not: --na "why" or --not-verified --why "..."',
    });
  }
  return hints.slice(0, HINTS_MAX);
}

/** Pages, components and styles: a change to one is a change a person sees. */
const UI_FILE = /\.(tsx|jsx|vue|svelte|astro|html?|css|scss|sass|less)$/i;
const TEST_FILE = /(^|\/)(tests?|e2e|__tests__|spec)\/|\.(test|spec|stories)\.[^/]+$/i;
const SCRATCH = /\/scratchpad\/|^\/(private\/)?tmp\/|^\/(private\/)?var\/folders\//;

/** Whether the session edited a page, component or style (not a test), as its transcript says. */
export function uiChanged(db: Db, sessionId: string): boolean {
  try {
    return db
      .select({ path: t.activityFiles.path })
      .from(t.activityFiles)
      .where(eq(t.activityFiles.sessionId, sessionId))
      .all()
      .some((f) => UI_FILE.test(f.path) && !TEST_FILE.test(f.path) && !SCRATCH.test(f.path));
  } catch {
    return false;
  }
}

/** Whether the session's page holds a screenshot or a video. */
export function hasCaptures(db: Db, sessionId: string): boolean {
  return (
    db
      .select({ id: t.items.id })
      .from(t.items)
      .where(
        and(
          eq(t.items.sessionId, sessionId),
          inArray(t.items.kind, ['image', 'video']),
          isNull(t.items.trashedAt),
        ),
      )
      .get() !== undefined
  );
}

/** Reported done: a summary, a goal met, or a line for the owner to check. */
export function reportedDone(summary: string | null | undefined, records: readonly WorkRecord[]) {
  return (
    !!summary?.trim() ||
    records.some(
      (r) =>
        (r.kind === 'goal' && r.state === 'met') ||
        (r.kind === 'verification' && !!r.checkYourself),
    )
  );
}

// -------------------------------------------------------- vitrine verified

const LABEL_WORD: Record<CheckLabel, string> = {
  ran: 'Ran',
  seen: 'Seen',
  read: 'Read only',
  'not-checked': 'Not checked',
};

const evidenceOf = (c: VerificationRecord) =>
  c.evidence.length > 0 ? ` (${c.evidence.map((id) => `#${id}`).join(' ')})` : '';

function how(c: VerificationRecord): string {
  if (c.command) return ` \`${c.command}\``;
  if (c.at) return ` at ${c.at}`;
  return '';
}

/** Newest first, one per check: the same command (or place, or words) run again counts once. */
function latest(list: readonly VerificationRecord[]): VerificationRecord[] {
  const out: VerificationRecord[] = [];
  for (const c of [...list].sort(byTime).reverse()) {
    if (!out.some((o) => sameCheck(o, c))) out.push(c);
  }
  return out;
}

/**
 * The block a reply that reports work done can end with: what was verified and how (Ran,
 * Seen, Read only, watched failing first), what did not pass, what was not checked and why,
 * what the owner can do to check it themselves (shortest first), their word on it while no
 * passing check is newer (said or confirmed on the page; a check only the session reports they
 * did is printed as reported), what was seen and left out, and the session's page.
 */
export function verifiedText(records: readonly WorkRecord[], view: string): string {
  const checks = ofKind(records, 'verification').sort(byTime);
  const done = checks.filter((c) => !c.notVerified);
  const lines: string[] = [];
  const section = (title: string, rows: string[]) => {
    if (rows.length > 0) lines.push(`${title}:`, ...rows.map((r) => `- ${r}`));
  };
  const newest = latest(done);
  const passed = newest.filter((c) => c.state === 'passed');
  const red = (c: VerificationRecord) => {
    const watched = watchedFailing(
      c,
      done.filter((f) => f.createdAt <= c.createdAt && f.id !== c.id && sameCheck(f, c)),
    );
    if (!watched) return '';
    return ` (watched failing first${watched.red ? `: ${watched.red}` : ''})`;
  };
  section(
    'Verified',
    passed.map(
      (c) =>
        `${LABEL_WORD[label(c)]}${how(c)}: ${c.text}${red(c)}` +
        `${c.expect ? `. Expected: ${c.expect}` : ''}${evidenceOf(c)}`,
    ),
  );
  section(
    'Did not pass',
    newest
      .filter((c) => c.state !== 'passed')
      .map(
        (c) =>
          `${LABEL_WORD[label(c)]}${how(c)}: ${c.text} (${c.state})${c.notes ? `: ${c.notes}` : ''}`,
      ),
  );
  section('Not checked', [
    ...checks.filter((c) => c.notVerified).map((c) => `${c.text}: ${c.why ?? 'no reason given'}`),
    ...[...new Set(checks.flatMap((c) => (c.na ? [c.na] : [])))],
  ]);
  const yourself = [...new Set(checks.flatMap((c) => (c.checkYourself ? [c.checkYourself] : [])))];
  if (yourself.length === 0) {
    // No line for the owner: the steps of a check they can repeat stand in for one.
    for (const c of newest) {
      if (c.state !== 'passed' || (c.steps?.length ?? 0) === 0) continue;
      const at = c.at ? `At ${c.at}: ` : '';
      yourself.push(`${at}${c.steps?.join('; ')}${c.expect ? `. Expected: ${c.expect}` : ''}`);
    }
  }
  section(
    'Check it yourself',
    yourself.sort((a, b) => a.length - b.length),
  );
  if (lines.length === 0) {
    lines.push('Verified: nothing recorded yet. Record each check with vitrine verify.');
  }
  const word = ownerVerdict(records);
  const lastPass = Math.max(0, ...done.filter((c) => c.state === 'passed').map((c) => c.createdAt));
  if (word && word.createdAt >= lastPass) {
    if (reportedCheck(word)) {
      section('Reported as checked by you, until you confirm it on the page', [word.text]);
    } else {
      section('Your word', [word.category === 'rejected' ? word.text : `Confirmed: ${word.text}`]);
    }
  }
  // What was seen on the way and left (--out-of-scope), so the report says it unasked.
  section(
    'Left out',
    ofKind(records, 'decision')
      .filter((d) => d.state === 'made' && decisionGroup(d) === 'leftOut')
      .map((d) => `${d.text}${d.why ? `: ${d.why}` : ''}`),
  );
  lines.push(`view: ${view}`);
  return lines.join('\n');
}

// --------------------------------------------------------------- the board

const DONE_KINDS = ['verification', 'human', 'goal'] as const;

/**
 * The check state of each session that started once checks said how, for the board: whether
 * its work was verified (and how), what the owner said, and whether it waits for their look.
 * Sessions with nothing to say are left out.
 */
export function checkBriefs(db: Db, ids: readonly string[] | null): Map<string, CheckBrief> {
  const out = new Map<string, CheckBrief>();
  const since = checksSince(db);
  if (since === null) return out;
  const sessions = db
    .select({
      id: t.sessions.id,
      startedAt: t.sessions.startedAt,
      summary: t.sessions.summary,
      status: t.sessions.status,
    })
    .from(t.sessions)
    .where(ids ? inArray(t.sessions.id, [...ids]) : undefined)
    .all()
    .filter((s) => isGated(s.startedAt, since));
  if (sessions.length === 0) return out;
  const withRecords = new Set(
    db
      .select({ sessionId: t.workRecords.sessionId })
      .from(t.workRecords)
      .where(
        and(
          inArray(t.workRecords.kind, ['verification', 'human']),
          inArray(
            t.workRecords.sessionId,
            sessions.map((s) => s.id),
          ),
        ),
      )
      .all()
      .map((r) => r.sessionId),
  );
  // One read for all of them: the board asks again at every change.
  const records = recordsOfKinds(db, [...withRecords], DONE_KINDS);
  for (const s of sessions) {
    if (!withRecords.has(s.id)) continue;
    const brief = checkBrief(
      records.get(s.id) ?? [],
      s.summary,
      (s.status as SessionStatus) ?? 'ended',
    );
    if (brief) out.set(s.id, brief);
  }
  return out;
}

/** One session's check state from its records; null when there is nothing to say. */
export function checkBrief(
  records: readonly WorkRecord[],
  summary: string | null,
  status: SessionStatus,
): CheckBrief | null {
  const checks = ofKind(records, 'verification');
  const verdict = ownerVerdict(records);
  if (checks.length === 0 && !verdict) return null;
  // Each check once (the newest run of it), as the page and `vitrine verified` count them.
  const confirmed = latest(checks.filter((c) => !c.notVerified)).filter(
    (c) => c.state === 'passed',
  );
  const count = (l: CheckLabel) =>
    l === 'not-checked'
      ? checks.filter((c) => c.notVerified).length
      : confirmed.filter((c) => label(c) === l).length;
  const passing = checks.filter((c) => c.state === 'passed' && !c.notVerified);
  const lastPass = Math.max(0, ...passing.map((c) => c.createdAt));
  const newest = Math.max(0, ...checks.map((c) => c.createdAt), verdict?.createdAt ?? 0);
  let state: CheckBrief['state'] | null = null;
  if (verdict && verdict.createdAt >= lastPass) {
    state = verdict.category === 'checked' ? 'checked' : 'wrong';
  } else if (passing.some((c) => label(c) !== 'read')) state = 'verified';
  else if (passing.length > 0) state = 'read';
  if (!state) return null;
  const reported = state === 'checked' && verdict !== null && reportedCheck(verdict);
  return {
    state,
    ...(reported ? { recorded: true } : {}),
    // A check only the session reports is no look of the owner's: it waits for them as before.
    waiting:
      (state === 'verified' || state === 'read' || reported) &&
      status !== 'busy' &&
      reportedDone(summary, records),
    ran: count('ran'),
    seen: count('seen'),
    read: count('read'),
    notChecked: count('not-checked'),
    at: newest,
  };
}

// -------------------------------------------------------------- the hooks

/** The owner's answers to checks the session reported they did, in the last `withinMs`. */
export function reportAnswers(
  records: readonly WorkRecord[],
  now = Date.now(),
  withinMs = 7 * 86_400_000,
): HumanActionRecord[] {
  return ofKind(records, 'human')
    .filter((h) => !!h.ownerWord && now - h.ownerWord.at <= withinMs)
    .sort((a, b) => (a.ownerWord?.at ?? 0) - (b.ownerWord?.at ?? 0));
}

/** The owner's "Looks right" and "Not right" on this session in the last `withinMs`, oldest first. */
export function ownerVerdicts(
  records: readonly WorkRecord[],
  now = Date.now(),
  withinMs = 7 * 86_400_000,
): HumanActionRecord[] {
  return ofKind(records, 'human')
    .filter(
      (h) =>
        h.createdBy === 'owner' &&
        h.state === 'done' &&
        (h.category === 'checked' || h.category === 'rejected') &&
        now - h.createdAt <= withinMs,
    )
    .sort(byTime);
}
