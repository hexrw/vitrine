// A session's card: its task type, its work records, and what the type still
// expects that is missing or stale. `vitrine card` prints it, `vitrine ls`
// ends with its gaps, and the SessionStart hook injects a short form of it.
import { homedir } from 'node:os';
import { and, eq, max, notLike } from 'drizzle-orm';
import { type Noticed, readNoticed } from '../hooks/state.ts';
import { waitsOnOwner } from '../shared/late-answer.ts';
import { reportedCheck } from '../shared/owners-check.ts';
import type { RecordKind, Session, WorkRecord } from '../shared/types.ts';
import {
  checkHints,
  checksSince,
  type Hint,
  hasCaptures,
  isGated,
  reportedDone,
  uiChanged,
} from './checks.ts';
import type { Db } from './db.ts';
import { sectionGaps } from './project-sections.ts';
import { listRecords } from './records.ts';
import * as t from './schema.ts';
import { getSession } from './store.ts';
import { NOTHING_UNTRACKED, type TaskTypeDef, taskTypeDef } from './task-types.ts';

/** The letter of each kind in a record's short name: c2 is the second criterion. */
export const KIND_LETTERS: Record<RecordKind, string> = {
  goal: 'g',
  criterion: 'c',
  decision: 'd',
  verification: 'v',
  untracked: 'u',
  question: 'q',
  human: 'h',
  action: 'a',
};

export const refOf = (r: Pick<WorkRecord, 'kind' | 'position'>) =>
  `${KIND_LETTERS[r.kind]}${r.position}`;

/** The kind and position a short name such as c2 points at, or null. */
export function parseRef(ref: string): { kind: RecordKind; position: number } | null {
  const m = /^([a-z])(\d{1,6})$/.exec(ref.trim().toLowerCase());
  if (!m?.[1] || !m[2]) return null;
  const letter = m[1];
  const kind = (Object.keys(KIND_LETTERS) as RecordKind[]).find((k) => KIND_LETTERS[k] === letter);
  return kind ? { kind, position: Number(m[2]) } : null;
}

/** Something the card still lacks, and the command that adds it. */
export interface Gap {
  text: string;
  fix: string;
  /** One of its project's sections (said in a block of its own at session start). */
  section?: boolean;
}

export interface Card {
  session: Session | null;
  type: TaskTypeDef | null;
  records: WorkRecord[];
  noticed: Noticed[];
  /** Noticed targets that no untracked record mentions. */
  unrecorded: Noticed[];
  gaps: Gap[];
  /**
   * Suggestions on how the work was confirmed ("worth a look"), at most three; none for a
   * session that started before checks said how.
   */
  hints: Hint[];
  /** The session started once checks said how they were confirmed: hints and reminders apply. */
  gated: boolean;
}

const refs = (list: WorkRecord[]) => list.map(refOf).join(' ');

/** A place as compared: ~ expanded, lower case, no trailing slash. */
function place(text: string): string {
  const trimmed = text.trim();
  const expanded =
    trimmed === '~' || trimmed.startsWith('~/') ? homedir() + trimmed.slice(1) : trimmed;
  return expanded.replace(/\/+$/, '').toLowerCase();
}

/** True when `inner` is `outer` or lies beneath it: /etc/nginx/x.conf under /etc/nginx, web-1:/etc/x under web-1:/etc. */
export function placeCovers(outer: string, inner: string): boolean {
  const o = place(outer);
  const i = place(inner);
  if (!o || !i) return false;
  if (o === i) return true;
  const folder = o.endsWith(':') ? o : `${o}/`;
  return i.startsWith(folder);
}

/**
 * A noticed target counts as recorded when an untracked record names its
 * place: in its text or --where, or as a folder above it. --where may list
 * several places, separated by commas.
 */
export function mentions(record: WorkRecord, noticed: Noticed): boolean {
  if (record.kind !== 'untracked') return false;
  const text = `${record.text} ${record.where}`.toLowerCase();
  if (text.includes(noticed.where.toLowerCase())) return true;
  return record.where.split(',').some((where) => placeCovers(where, noticed.where));
}

export interface CardInput {
  type: TaskTypeDef | null;
  records: WorkRecord[];
  noticed: Noticed[];
  /** When a file that is not scratch was last edited, from the transcript; null when unknown. */
  lastEditAt: number | null;
}

/** What the card still lacks, in the order to fix it. */
export function cardGaps({ type, records, noticed, lastEditAt }: CardInput): Gap[] {
  const gaps: Gap[] = [];
  const of = <K extends RecordKind>(kind: K) =>
    records.filter((r): r is Extract<WorkRecord, { kind: K }> => r.kind === kind);
  const expects = new Set(type?.expects ?? []);
  const goals = of('goal').filter((r) => r.state !== 'dropped');
  const criteria = of('criterion').filter((r) => r.state !== 'dropped');
  // A check recorded as not verified reproduces nothing and proves nothing.
  const checks = of('verification')
    .filter((r) => !r.notVerified)
    .sort((a, b) => a.createdAt - b.createdAt);
  const decisions = of('decision').filter((r) => r.state === 'made');
  // A check of the owner's that only the session reports stands for nothing until they confirm it.
  const humans = of('human').filter((r) => r.state === 'done' && !reportedCheck(r));

  if (expects.has('goal') && goals.length === 0) gaps.push({ text: 'goal', fix: 'vitrine goal' });
  if (expects.has('criteria') && criteria.length === 0) {
    gaps.push({ text: 'acceptance criteria', fix: 'vitrine criterion' });
  }
  const open = criteria.filter((r) => r.state === 'open');
  if (open.length > 0) {
    gaps.push({ text: `open criteria ${refs(open)}`, fix: 'vitrine mark REF met -e ID' });
  }
  if (type?.evidence) {
    const bare = criteria.filter((r) => r.state === 'met' && r.evidence.length === 0);
    const humanBacked = (r: WorkRecord) => humans.some((h) => h.relatesTo === r.id);
    const unproven = bare.filter((r) => !humanBacked(r));
    if (unproven.length > 0) {
      gaps.push({ text: `evidence for ${refs(unproven)}`, fix: 'vitrine mark REF -e ID' });
    }
  }
  const passed = checks.filter((r) => r.state === 'passed');
  if (expects.has('reproduction')) {
    const firstPass = passed[0]?.createdAt ?? Number.POSITIVE_INFINITY;
    // A failing check before the first pass, or a check that says how it was seen failing (--red).
    const reproduced = checks.some(
      (r) =>
        !!r.red || ((r.state === 'failed' || r.state === 'blocked') && r.createdAt <= firstPass),
    );
    if (!reproduced) {
      gaps.push({ text: 'reproduction (a failing check before the fix)', fix: 'vitrine verify' });
    }
  }
  if (expects.has('verification')) {
    const lastPass = passed.at(-1);
    const last = checks.at(-1);
    const humanChecked = humans.some((h) => h.category === 'checked' || h.category === 'approved');
    if (!lastPass) {
      if (!humanChecked) gaps.push({ text: 'passing check', fix: 'vitrine verify' });
    } else if (last && last.state !== 'passed') {
      gaps.push({ text: `last check ${refOf(last)} ${last.state}`, fix: 'vitrine verify' });
    } else if (lastEditAt !== null && lastEditAt > lastPass.createdAt) {
      gaps.push({
        text: `fresh check (${refOf(lastPass)} is older than the last edit)`,
        fix: 'vitrine verify',
      });
    }
  }
  if (expects.has('findings') && decisions.length === 0) {
    gaps.push({ text: 'findings', fix: 'vitrine decision' });
  }
  const untracked = of('untracked');
  if (
    expects.has('untracked') &&
    untracked.length === 0 &&
    !decisions.some((d) => d.text === NOTHING_UNTRACKED)
  ) {
    gaps.push({ text: 'untracked changes, or --none', fix: 'vitrine untracked' });
  }
  const unrecorded = noticed.filter((n) => !untracked.some((r) => mentions(r, n)));
  if (unrecorded.length > 0) {
    const where = [...new Set(unrecorded.map((n) => n.where))];
    gaps.push({
      text: `untracked change on ${where.slice(0, 3).join(', ')}${where.length > 3 ? '...' : ''}`,
      fix: 'vitrine untracked',
    });
  }
  const noUndo = untracked.filter((r) => r.state === 'open' && !r.undo);
  if (noUndo.length > 0) {
    gaps.push({ text: `undo for ${refs(noUndo)}`, fix: 'vitrine mark REF --undo' });
  }
  return gaps;
}

/**
 * When a file that is not scratch was last edited in the session, as the
 * transcript index has it; null when the transcript was not read yet.
 */
export function lastEditAt(db: Db, sessionId: string): number | null {
  try {
    const row = db
      .select({ at: max(t.activityFiles.lastAt) })
      .from(t.activityFiles)
      .where(
        and(
          eq(t.activityFiles.sessionId, sessionId),
          notLike(t.activityFiles.path, '%/scratchpad/%'),
          notLike(t.activityFiles.path, '/tmp/%'),
          notLike(t.activityFiles.path, '/private/tmp/%'),
          notLike(t.activityFiles.path, '/var/folders/%'),
          notLike(t.activityFiles.path, '/private/var/folders/%'),
        ),
      )
      .get();
    return row?.at ?? null;
  } catch {
    return null;
  }
}

export function buildCard(db: Db, sessionId: string): Card {
  const session = getSession(db, sessionId);
  const type = taskTypeDef(session?.taskType);
  const records = listRecords(db, sessionId);
  const noticed = readNoticed(sessionId);
  const untracked = records.filter((r) => r.kind === 'untracked');
  const gaps: Gap[] = [
    ...cardGaps({ type, records, noticed, lastEditAt: lastEditAt(db, sessionId) }),
    ...sectionGaps(db, sessionId).map((g) => ({ ...g, section: true })),
  ];
  const gated = isGated(session?.startedAt, checksSince(db));
  const hints = gated
    ? checkHints({
        type,
        records,
        uiChanged: uiChanged(db, sessionId),
        captures: hasCaptures(db, sessionId),
        reportedDone: reportedDone(session?.summary, records),
      })
    : [];
  return {
    session,
    type,
    records,
    noticed,
    unrecorded: noticed.filter((n) => !untracked.some((r) => mentions(r, n))),
    gaps,
    hints,
    gated,
  };
}

const clip = (text: string, n: number) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);

const BY: Record<string, string> = {
  classifier: 'the classifier',
  agent: 'this session',
  owner: 'the owner',
};

/**
 * The card in one short paragraph, for the SessionStart hook: the type, the
 * goal, what is still expected, what waits for the owner. Null for a session
 * without a type (nothing is injected).
 */
export function briefCard(card: Card): string | null {
  const { type, session } = card;
  if (!type || !session) return null;
  const parts: string[] = [];
  const by = session.taskTypeBy ? `, set by ${BY[session.taskTypeBy] ?? session.taskTypeBy}` : '';
  parts.push(`Vitrine card: ${type.name}${by}.`);
  const goal = card.records.find((r) => r.kind === 'goal' && r.state !== 'dropped');
  if (goal) parts.push(`Goal ${refOf(goal)}: ${clip(goal.text, 90)}.`);
  const questions = card.records.filter((r) => r.kind === 'question' && r.state === 'open');
  const held = questions.filter(waitsOnOwner);
  const without = questions.filter((q) => !waitsOnOwner(q));
  if (held.length > 0) parts.push(`Waiting on the owner: ${refs(held)}.`);
  if (without.length > 0) parts.push(`You went on without an answer to: ${refs(without)}.`);
  const actions = card.records.filter((r) => r.kind === 'action' && r.state === 'open');
  if (actions.length > 0) parts.push(`Open actions for the owner: ${refs(actions)}.`);
  const gaps = card.gaps.filter((g) => !g.section).map((g) => g.text);
  parts.push(
    gaps.length > 0
      ? `Still expected: ${clip(gaps.join('; '), 160)}.`
      : 'Nothing missing; keep it current.',
  );
  parts.push('`vitrine card` shows it all.');
  return parts.join(' ');
}
