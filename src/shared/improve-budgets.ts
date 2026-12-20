// The improvement loop's size budgets per kind of instruction file (docs/improvements.md, "Closing
// the loop"), the one place they are set: applying's check 3 (src/core/improve-apply.ts), the
// budget lines on the Improvements page, the prune schedule and `vitrine doctor` all read these.
// Over budget, a change must cut at least as much as it adds.

/** Characters per token on current models: an approximation, for estimates only. */
export const CHARS_PER_TOKEN = 3.1;

/** A file at this share of its budget or more is warned about, and asks for a prune run. */
export const WARN_SHARE = 0.9;

/** Days after its apply that a loop-added rule is due for review (the provenance's review date). */
export const REVIEW_DAYS = 60;

/** Days between prune runs started by the schedule (monthly). */
export const PRUNE_EVERY_DAYS = 30;

/** The kinds of file a budget is kept for. */
export type BudgetKind = 'global' | 'project' | 'local' | 'rules' | 'skill' | 'skillDescription';

export interface FileBudget {
  /** At most this many characters (a skill's body: its 5,000 tokens at CHARS_PER_TOKEN). */
  chars?: number;
  /** At most this many lines. */
  lines?: number;
  /** The file in words, as a sentence starts. */
  label: string;
}

/** The design's budgets table. */
export const FILE_BUDGETS: Record<BudgetKind, FileBudget> = {
  // Claude Code's docs: "under 200 lines", and a warning at 40,000 characters.
  global: { chars: 20_000, lines: 150, label: 'The global instructions' },
  project: { lines: 200, label: "The project's CLAUDE.md" },
  local: { lines: 200, label: "The project's CLAUDE.local.md" },
  rules: { lines: 100, label: 'The path-scoped rule file' },
  // Only a skill's first 5,000 tokens come back after a compaction.
  skill: { chars: Math.round(5_000 * CHARS_PER_TOKEN), label: "The skill's body" },
  // Read on every turn; Claude Code truncates at 1,536.
  skillDescription: { chars: 300, label: "The skill's description" },
};

/** The approximate tokens of a text of `chars` characters. */
export const tokensOf = (chars: number): number => Math.ceil(chars / CHARS_PER_TOKEN);

/** Lines in a text, a final line break not counted. */
export const linesOf = (text: string): number =>
  text === '' ? 0 : text.replace(/\n$/, '').split('\n').length;

export interface BudgetUse {
  chars: number;
  lines: number;
  /** The larger of chars and lines against their budgets (1 = full); null without a budget. */
  share: number | null;
  /** At WARN_SHARE or more. */
  warn: boolean;
  /** Over the budget. */
  over: boolean;
}

/** A text's size against a kind's budget. */
export function budgetUse(kind: BudgetKind, text: string): BudgetUse {
  const b = FILE_BUDGETS[kind];
  const chars = text.length;
  const lines = linesOf(text);
  const shares = [b.chars ? chars / b.chars : null, b.lines ? lines / b.lines : null].filter(
    (x): x is number => x !== null,
  );
  const share = shares.length > 0 ? Math.max(...shares) : null;
  return {
    chars,
    lines,
    share,
    warn: share !== null && share >= WARN_SHARE,
    over: share !== null && share > 1,
  };
}
