// A session's checks as its page shows them in the Verified block: each check once (the newest
// run of the same command, place or words), how it was confirmed in one word, whether the
// transcript shows its command running, what was not checked and why, the lines for the owner
// to check it themselves, the one line its header shows, and the owner's word on it.
import { ownerVerdict } from '@shared/owners-check';
import { watchedFailing } from '@shared/record-view';
import type {
  CheckLabel,
  CheckRun,
  HumanActionRecord,
  VerificationRecord,
  WorkRecord,
} from '@shared/types';

/** How a check was confirmed; derived when an older server sends no label. */
export function labelOf(c: VerificationRecord): CheckLabel {
  if (c.label) return c.label;
  if (c.notVerified) return 'not-checked';
  if (c.method === 'browser' || c.method === 'screen') return 'seen';
  if (c.method === 'code') return 'read';
  return 'ran';
}

const squash = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();

/** The same check: the same command, else the same place, else the same words. */
export function sameCheck(a: VerificationRecord, b: VerificationRecord): boolean {
  if (a.command && b.command) return squash(a.command) === squash(b.command);
  if (a.at && b.at) return squash(a.at) === squash(b.at);
  return squash(a.text) === squash(b.text);
}

/**
 * The run of the check's command the transcript shows, newest first; null when it shows none
 * (said nothing about then). A run inside a longer line (`cd web && bun test x`) counts.
 */
export function seenRun(command: string | null | undefined, runs: readonly CheckRun[]) {
  if (!command?.trim()) return null;
  const wanted = squash(command);
  for (let i = runs.length - 1; i >= 0; i--) {
    const run = runs[i];
    if (run && squash(run.command).includes(wanted)) return run;
  }
  return null;
}

export interface CheckRow {
  record: VerificationRecord;
  label: CheckLabel;
  /** It was seen failing first: an earlier run of it failed, or the session says how (`red`). */
  failedFirst: boolean;
  /** How it was seen failing, in the session's words; null when only an earlier run says so. */
  red: string | null;
  /** The transcript's run of its command, when it shows one. */
  run: CheckRun | null;
}

export interface VerifiedView {
  /** Each check once, newest first; those not verified are in `notChecked`. */
  rows: CheckRow[];
  notChecked: VerificationRecord[];
  /** Why a usual field does not apply, as the session said, each once. */
  doesNotApply: string[];
  /** Passing checks by how they were confirmed. */
  confirmed: Record<Exclude<CheckLabel, 'not-checked'>, number>;
  /** Checks whose newest run did not pass. */
  open: number;
  /** The owner's newest word, and whether it still stands (no passing check is newer). */
  verdict: HumanActionRecord | null;
  verdictStands: boolean;
  /** The newest report the owner said is not what they said, while nothing said since stands. */
  disputed: HumanActionRecord | null;
  /** The newest passing check, which an owner's answer is about. */
  latestPass: VerificationRecord | null;
  /** The session left the owner something to check themselves. */
  asksOwner: boolean;
}

const byTime = (a: WorkRecord, b: WorkRecord) =>
  a.createdAt - b.createdAt || a.position - b.position;

/** The newest report the owner said is not what they said; null when they said something since. */
function disputedOf(
  records: readonly WorkRecord[],
  verdict: HumanActionRecord | null,
): HumanActionRecord | null {
  const newest = records
    .filter((r): r is HumanActionRecord => r.kind === 'human' && r.ownerWord?.word === 'disputed')
    .sort((a, b) => (a.ownerWord?.at ?? 0) - (b.ownerWord?.at ?? 0))
    .at(-1);
  if (!newest) return null;
  return verdict && verdict.createdAt >= (newest.ownerWord?.at ?? 0) ? null : newest;
}

/** The Verified block's content; null when there are no checks and no word from the owner. */
export function verifiedView(
  records: readonly WorkRecord[],
  runs: readonly CheckRun[] = [],
): VerifiedView | null {
  const checks = records
    .filter((r): r is VerificationRecord => r.kind === 'verification')
    .sort(byTime);
  const verdict = ownerVerdict(records);
  const disputed = disputedOf(records, verdict);
  if (checks.length === 0 && !verdict && !disputed) return null;
  const done = checks.filter((c) => !c.notVerified);
  const rows: CheckRow[] = [];
  for (const c of [...done].reverse()) {
    if (rows.some((r) => sameCheck(r.record, c))) continue;
    const watched = watchedFailing(
      c,
      done.filter((f) => f.id !== c.id && f.createdAt <= c.createdAt && sameCheck(f, c)),
    );
    rows.push({
      record: c,
      label: labelOf(c),
      failedFirst: watched !== null,
      red: watched?.red ?? null,
      run: seenRun(c.command, runs),
    });
  }
  const confirmed = { ran: 0, seen: 0, read: 0 };
  for (const r of rows) {
    if (r.record.state === 'passed' && r.label !== 'not-checked') confirmed[r.label]++;
  }
  const passing = done.filter((c) => c.state === 'passed');
  const latestPass = passing.at(-1) ?? null;
  return {
    rows,
    notChecked: checks.filter((c) => c.notVerified),
    doesNotApply: [...new Set(checks.flatMap((c) => (c.na ? [c.na] : [])))],
    confirmed,
    open: rows.filter((r) => r.record.state !== 'passed').length,
    verdict,
    verdictStands: verdict !== null && verdict.createdAt >= (latestPass?.createdAt ?? 0),
    disputed,
    latestPass,
    asksOwner: checks.some((c) => !!c.checkYourself),
  };
}

/**
 * The block's state in one line, from the words given: "2 ran, 1 seen · 1 did not pass ·
 * 1 not checked"; `none` when nothing passed or was left unchecked.
 */
export function stateLine(
  view: VerifiedView,
  words: { label: Record<CheckLabel, string>; didNotPass: string; none: string },
): string {
  const parts: string[] = [];
  const confirmed = (['ran', 'seen', 'read'] as const)
    .filter((l) => view.confirmed[l] > 0)
    .map((l) => `${view.confirmed[l]} ${words.label[l].toLowerCase()}`);
  if (confirmed.length > 0) parts.push(confirmed.join(', '));
  if (view.open > 0) parts.push(`${view.open} ${words.didNotPass.toLowerCase()}`);
  if (view.notChecked.length > 0) {
    parts.push(`${view.notChecked.length} ${words.label['not-checked'].toLowerCase()}`);
  }
  return parts.join(' · ') || words.none;
}
