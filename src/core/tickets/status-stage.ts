// Where a GitHub Project's Status stands, told from its name (docs/tickets-board.md, "The board"):
// GitHub gives the options of a Status and their order, and not which of them mean that a ticket is
// worked on or over. The columns are the Project's own whatever this says; it decides which of them
// start folded, and under what a ticket is counted on the project's page.
import type { TicketStage } from '../../shared/types.ts';

type Stage = Exclude<TicketStage, 'gone'>;

/** The first that fits, in the name's own words: "Ready for review" is in review, "Not started" to do. */
const WORDS: readonly (readonly [Stage, RegExp])[] = [
  ['todo', /\b(not started|to ?do|backlog|ready for (dev|development|work)|triage|inbox)\b/],
  [
    'review',
    /\b(review(ing|ed)?|qa|test(ing)?|verif(y|ying|ication)|approv(e|al)|ready (to|for) (merge|ship|release|deploy(ment)?))\b/,
  ],
  [
    'done',
    /\b(done|closed|completed?|finished|shipped|released|deployed|live|merged|resolved|fixed|cancell?ed|won ?t (do|fix)|wontfix|duplicate|declined|rejected|archived?)\b/,
  ],
  [
    'work',
    /\b(progress|doing|working|in work|started|active|wip|develop(ing|ment)|implementing|building|coding|blocked|on hold|paused|waiting)\b/,
  ],
  [
    'todo',
    /\b(new|open|ready|planned|next|up next|later|someday|ideas?|icebox|queued?|selected)\b/,
  ],
];

/** What a name says by itself; null when none of its words is known. */
export function stageOfName(name: string): Stage | null {
  const words = name
    .toLowerCase()
    .replace(/['’]/g, ' ')
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return WORDS.find(([, pattern]) => pattern.test(words))?.[0] ?? null;
}

/**
 * The stage of each Status, in the Project's order. One whose name says nothing (another language,
 * words of a team) stands where the one before it does, and is over when it has tickets and every
 * one of them is closed.
 */
export function stagesOf(
  names: readonly string[],
  /** Whether a Status has tickets, and none that is open. */
  allClosed: (name: string) => boolean,
): Map<string, Stage> {
  const out = new Map<string, Stage>();
  let before: Stage = 'todo';
  for (const name of names) {
    const known = stageOfName(name);
    const stage: Stage = known ?? (allClosed(name) ? 'done' : before);
    out.set(name, stage);
    // What follows an end by its looks alone is no end for that.
    if (known || stage !== 'done') before = stage;
  }
  return out;
}
