// Task types: what kind of work a session is, and which records its card
// expects. The one place to edit or extend them: the classifier's list,
// `vitrine type`, the card and the hooks all read TASK_TYPE_DEFS. Keep the
// names in step with TASK_TYPES in shared/types.ts.

/**
 * What a card can expect, beyond what every session owes (a record for each
 * change outside version control, with how to undo it):
 * - goal: what the session is for, in one line
 * - criteria: acceptance criteria, each closed by the end (met, failed or dropped)
 * - reproduction: a check that failed (or was blocked) before the fix
 * - verification: a passing check newer than the last edit, or the human's own check
 * - findings: what was found or concluded, as decisions
 * - untracked: the changes made outside version control, or the statement that
 *   there were none (NOTHING_UNTRACKED)
 */
export type Expectation =
  | 'goal'
  | 'criteria'
  | 'reproduction'
  | 'verification'
  | 'findings'
  | 'untracked';

/** The decision `vitrine untracked --none` records. */
export const NOTHING_UNTRACKED = 'Changed nothing outside version control';

export interface TaskTypeDef {
  name: string;
  /** One line on what this kind of work is. The classifier chooses by it. */
  description: string;
  expects: readonly Expectation[];
  /** Criteria met need items as evidence. */
  evidence: boolean;
  /** How to keep this card, in one line, told to the session when the type is set. */
  keep: string;
}

export const TASK_TYPE_DEFS: readonly TaskTypeDef[] = [
  {
    name: 'feature',
    description:
      'add something new or change on purpose how it works: a screen, an endpoint, an option, a flow',
    expects: ['goal', 'criteria', 'verification'],
    evidence: true,
    keep: 'goal, acceptance criteria, then a passing check for each with evidence',
  },
  {
    name: 'bugfix',
    description:
      'something does not work as it should (an error, a crash, a wrong or missing result); find why and fix it',
    expects: ['goal', 'reproduction', 'verification'],
    evidence: true,
    keep: 'goal, a failing check that reproduces the bug, then the passing check after the fix',
  },
  {
    name: 'investigation',
    description:
      'find out why or how something works, or answer a question about a system, without changing it',
    expects: ['goal', 'findings'],
    evidence: false,
    keep: 'goal, then each finding as a decision with why',
  },
  {
    name: 'review',
    description: "review someone's change, pull request, plan or document and report findings",
    expects: ['goal', 'findings'],
    evidence: false,
    keep: 'goal, then each finding or verdict as a decision with why',
  },
  {
    name: 'ops',
    description:
      'change running systems: servers, deployments, databases, cloud resources, accounts, settings',
    expects: ['goal', 'untracked', 'verification'],
    evidence: false,
    keep: 'goal, every change outside git or Ansible with how to undo it, then a check it works',
  },
  {
    name: 'docs',
    description: 'write or update documentation, READMEs, guides, tickets or other prose',
    expects: ['goal'],
    evidence: false,
    keep: 'goal, and the decisions about what to say',
  },
  {
    name: 'refactor',
    description: 'restructure code without changing what it does',
    expects: ['goal', 'verification'],
    evidence: false,
    keep: 'goal, then a passing check (tests) after the last edit',
  },
  {
    name: 'chore',
    description: 'routine upkeep: dependency bumps, CI, formatting, small configuration changes',
    expects: ['goal'],
    evidence: false,
    keep: 'goal, and a check when something could break',
  },
];

export const taskTypeDef = (name: string | null | undefined): TaskTypeDef | null =>
  TASK_TYPE_DEFS.find((d) => d.name === name) ?? null;

export const TASK_TYPE_NAMES = TASK_TYPE_DEFS.map((d) => d.name);
