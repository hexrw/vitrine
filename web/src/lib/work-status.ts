// Where a pull request or a work item stands, as chips: one mapping from state to tone for
// every page that shows them (work-chips.tsx draws them).
import type {
  CiState,
  PullRequestForge,
  PullRequestState,
  ReviewState,
  SessionLink,
  StateCategory,
} from '@shared/types';

/**
 * accent: moving (open, running, in progress); good: done well (passed,
 * approved, finished); bad: needs a fix (failed, changes requested); done: over
 * (merged); neutral: waiting or set aside; outline: a fact, not a state (a type).
 */
export type Tone = 'neutral' | 'accent' | 'good' | 'bad' | 'done' | 'outline';

export interface StatusChip {
  key: 'state' | 'ci' | 'review' | 'type';
  label: string;
  tone: Tone;
}

const PR_STATE: Record<PullRequestState, { label: string; tone: Tone }> = {
  open: { label: 'Open', tone: 'accent' },
  draft: { label: 'Draft', tone: 'neutral' },
  merged: { label: 'Merged', tone: 'done' },
  closed: { label: 'Closed', tone: 'neutral' },
};

const CI_STATE: Record<CiState, { label: string; tone: Tone }> = {
  pending: { label: 'CI pending', tone: 'neutral' },
  running: { label: 'CI running', tone: 'accent' },
  passed: { label: 'CI passed', tone: 'good' },
  failed: { label: 'CI failed', tone: 'bad' },
  canceled: { label: 'CI canceled', tone: 'neutral' },
};

const REVIEW_STATE: Record<ReviewState, { label: string; tone: Tone }> = {
  approved: { label: 'Approved', tone: 'good' },
  changes_requested: { label: 'Changes requested', tone: 'bad' },
  review_required: { label: 'Review needed', tone: 'neutral' },
};

const CATEGORY_TONE: Record<StateCategory, Tone> = {
  todo: 'neutral',
  in_progress: 'accent',
  done: 'good',
};

export const NO_TITLE = 'No title yet';

/** A pull request's state, CI and review, each a chip once the provider sync has said. */
export function pullRequestChips(pr: {
  state: PullRequestState | null;
  ciState: CiState | null;
  reviewState: ReviewState | null;
}): StatusChip[] {
  const chips: StatusChip[] = [];
  if (pr.state) chips.push({ key: 'state', ...PR_STATE[pr.state] });
  if (pr.ciState) chips.push({ key: 'ci', ...CI_STATE[pr.ciState] });
  // A review only matters while the pull request can still be merged.
  if (pr.reviewState && pr.state !== 'merged' && pr.state !== 'closed') {
    chips.push({ key: 'review', ...REVIEW_STATE[pr.reviewState] });
  }
  return chips;
}

/** What wants the owner first: a failure, then something that waits, then what moves or is well. */
const WORST: readonly Tone[] = ['bad', 'neutral', 'accent', 'good', 'done', 'outline'];

/**
 * The one chip of a pull request where a line has room for one (a phone's): how it ended once it is
 * merged or closed, else its worst, of equals the first (its state, CI, review).
 */
export function worstChip(pr: Parameters<typeof pullRequestChips>[0]): StatusChip[] {
  const chips = pullRequestChips(pr);
  const over = pr.state === 'merged' || pr.state === 'closed';
  const worst = over
    ? chips[0]
    : [...chips].sort((a, b) => WORST.indexOf(a.tone) - WORST.indexOf(b.tone))[0];
  return worst ? [worst] : [];
}

/** A work item's state in the tracker's own word, toned by its category, then its type. */
export function workItemChips(item: {
  state: string | null;
  stateCategory: StateCategory | null;
  type?: string | null;
}): StatusChip[] {
  const chips: StatusChip[] = [];
  const state = item.state?.trim();
  if (state) {
    chips.push({
      key: 'state',
      // Sentence case like every other chip ("Merged", "Closed"); the tracker's capitals stay.
      label: (state[0] ?? '').toUpperCase() + state.slice(1),
      tone: item.stateCategory ? CATEGORY_TONE[item.stateCategory] : 'neutral',
    });
  }
  const type = item.type?.trim();
  if (type) chips.push({ key: 'type', label: type, tone: 'outline' });
  return chips;
}

/** The record's title, or null while the provider sync has not read one. */
export function titleOf(record: { title: string | null }): string | null {
  return record.title?.trim() || null;
}

/** Why the last read of the record failed; null when it worked or was never tried. */
export function syncProblem(record: { syncError?: string | null }): string | null {
  return record.syncError?.trim() || null;
}

/** "#123" on GitHub, "!123" on GitLab. */
export function pullRequestLabel(pr: { forge: PullRequestForge; number: number }): string {
  return `${pr.forge === 'gitlab' ? '!' : '#'}${pr.number}`;
}

/** "Pull request #12: Open, CI failed", for a screen reader or a tooltip. */
export function pullRequestSentence(pr: {
  forge: PullRequestForge;
  number: number;
  state: PullRequestState | null;
  ciState: CiState | null;
  reviewState: ReviewState | null;
}): string {
  const noun = pr.forge === 'gitlab' ? 'Merge request' : 'Pull request';
  const chips = pullRequestChips(pr).map((c) => c.label);
  const head = `${noun} ${pullRequestLabel(pr)}`;
  return chips.length > 0 ? `${head}: ${chips.join(', ')}` : head;
}

/** "PRJ-12: In Progress, Bug". */
export function workItemSentence(item: {
  key: string;
  state: string | null;
  type?: string | null;
}): string {
  const parts = [item.state?.trim(), item.type?.trim()].filter((p): p is string => Boolean(p));
  return parts.length > 0 ? `${item.key}: ${parts.join(', ')}` : item.key;
}

/**
 * How a session relates to a work item or pull request. main: its own; mention: its transcript
 * only named the key; linked: anything more (an item, the owner, the agent, a pull request).
 */
export type LinkStrength = 'main' | 'linked' | 'mention';

export function linkStrength(link: SessionLink): LinkStrength {
  if (link.main) return 'main';
  return link.source === 'transcript' && !link.created ? 'mention' : 'linked';
}
