// The words of improvements (docs/improvements.md): the Improvements page, a session page's
// Suggestions block and their rows' menus. Loaded with those pages only; the column's entry and
// the palette take the page's name from glossary.ts.
import type {
  ImproveFlag,
  ImproveHold,
  ImproveRunOutcome,
  PromptAuditOutcome,
  SuggestionOrigin,
  SuggestionQuickReject,
  SuggestionSource,
  SuggestionState,
  SuggestionTarget,
  SuggestionVerdict,
} from '@shared/types';
import { IMPROVE_ACTIONS, IMPROVEMENTS_PAGE } from './glossary';

export const IMPROVE = {
  page: IMPROVEMENTS_PAGE,
  /** A session page's block: that session's own suggestions. */
  block: 'Suggestions',
  one: 'suggestion',
  many: 'suggestions',
  /** Each state, by the word its tab, its chip and the block use. */
  state: {
    new: 'New',
    'in review': 'In review',
    proposed: 'Proposed',
    approved: 'Approved',
    applied: 'Applied',
    rejected: 'Rejected',
    parked: 'Parked',
    expired: 'Expired',
    merged: 'Merged',
    withdrawn: 'Withdrawn',
  } satisfies Record<SuggestionState, string>,
  all: 'All',
  /** The way back from a suggestion or a change to its list, where only one shows. */
  back: 'Back to the list',
  /** What a suggestion would change, without its scope. */
  target: {
    global: 'Global instructions',
    project: 'Project instructions',
    rules: 'Rules',
    skill: 'Skill',
    section: 'Project section',
    setting: 'Setting',
    hook: 'Hook',
    permission: 'Permission',
    memory: 'Memory',
    vitrine: 'Vitrine',
  } satisfies Record<SuggestionTarget, string>,
  /** Who filed it. */
  source: {
    session: 'A session',
    owner: 'You',
    vitrine: 'Vitrine',
    audit: 'Prompt audit',
  } satisfies Record<SuggestionSource, string>,
  /** What it came from (`--from`). */
  origin: {
    owner: 'your correction',
    failure: 'a failure',
    denial: 'a denied permission',
    repeat: 'a repeat',
    cost: 'the cost',
  } satisfies Record<SuggestionOrigin, string>,
  /** Who moved it to its state last. */
  by: {
    session: 'its session',
    owner: 'you',
    reviewer: 'the reviewer',
    vitrine: 'Vitrine',
    audit: 'the prompt audit',
  } as Record<string, string>,
  stateBy: (state: string, by: string | null) => (by ? `${state} by ${by}` : state),
  /** A session not on the board: its id's start. */
  sessionShort: (id: string) => `Session ${id.slice(0, 8)}`,
  // filters and search
  filters: 'Filters',
  filterBy: {
    state: 'State',
    target: 'Target',
    project: 'Project',
    session: 'Session',
    source: 'Source',
  },
  any: {
    target: 'Any target',
    project: 'Any project',
    session: 'Any session',
    source: 'Any source',
  },
  search: 'Search suggestions',
  clear: 'Clear filters',
  noMatch: 'No suggestion matches these filters.',
  noneIn: (state: string) => `None ${state.toLowerCase()}.`,
  shown: (n: number, of: number) => `${n} of ${of}`,
  // a row and its details
  sameAs: 'Same as an earlier suggestion',
  showFirst: 'Show the first',
  suspicious: 'Looks suspicious',
  field: {
    change: 'The change',
    what: 'What happened',
    why: 'Why it would happen again',
    /** The prompt audit's own: the file and its lines, and what is wrong there. */
    where: 'Where',
    wrong: 'What is wrong',
    found: 'Found',
    from: 'Came from',
    cmd: 'The command',
    replaces: 'Replaces',
    session: 'Session',
    project: 'Project',
    branch: 'Branch',
    folder: 'Folder',
    model: 'Model',
    id: 'Id',
  },
  /** A finding more than one prompt audit found. */
  foundBy: (n: number, last: string) => `by ${n} audits, last on ${last}`,
  // actions
  showDetails: 'Show details',
  hideDetails: 'Hide details',
  openSession: 'Open its session',
  copyChange: 'Copy the change',
  copied: 'the change',
  withdraw: 'Withdraw',
  withdrawn: 'Withdrawn',
  cannotWithdraw: 'Only a new or parked suggestion can be withdrawn',
  withdrawFailed: 'Could not withdraw the suggestion',
  delete: 'Delete',
  deleted: 'Deleted',
  deleteFailed: 'Could not delete the suggestion',
  deleteTitle: 'Delete this suggestion?',
  deleteBody:
    'It leaves the list for good. Only a withdrawn or rejected suggestion can be deleted.',
  deleteCancel: 'Cancel',
  // the page with nothing to show, and with the setting off
  empty: 'Nothing suggested yet',
  emptyAbout:
    'An improvement is a change a session suggests for the sessions after it: a line in the instructions, a skill or a setting, drawn from something that went wrong. A session files one with vitrine suggest, and it waits here until it is reviewed.',
  exampleLabel: 'For example',
  example:
    'vitrine suggest "Run one test file per command." --what "Ran the whole folder and the machine stalled" --target project',
  off: 'Improvements are off: sessions are not asked to suggest any, and nothing new is filed.',
  turnOn: 'Turn them on in Settings',
  loadFailed: 'The suggestions could not be loaded.',
} as const;

/** The block's line when closed: how many in each state, the waiting ones first. */
export const countsLine = (counts: readonly (readonly [string, number])[]): string =>
  counts.map(([state, n]) => `${n} ${state.toLowerCase()}`).join(', ');

/** The batches, a change card's decisions and the reviewer's panel (docs/improvements.md, "Deciding"). */
export const DECIDE = {
  /** The page's three views. */
  view: { suggestions: 'Suggestions', batches: 'Batches', reviewer: 'Reviewer', rules: 'Rules' },
  views: 'Improvements views',
  /** The Batches view's list of changes. */
  changes: 'Changes',
  // a batch
  batch: (at: string) => `Batch reviewed ${at}`,
  toDecide: (n: number) => `${n} ${n === 1 ? 'change' : 'changes'} to decide`,
  allDecided: 'Every change decided',
  noChanges: 'The reviewer proposed no change in this batch.',
  byTarget: 'By target',
  verdicts: 'Verdicts',
  others: (n: number) => `${n} rejected or parked by the reviewer`,
  noBatches: 'No batch yet',
  noBatchesAbout:
    'The reviewer judges waiting suggestions in batches and drafts the change it would make for each it accepts. Its batches wait here for you to approve, edit or reject each change.',
  batchesFailed: 'The batches could not be loaded.',
  // a change card
  removed: 'Removed',
  added: 'Added',
  under: (heading: string) => `under “${heading}”`,
  tokens: (n: number) => `about ${n} tokens per session`,
  verdict: {
    accept: 'Accepted',
    merge: 'Merged with others',
    rewrite: 'Rewritten',
    park: 'Parked',
    reject: 'Rejected',
    keep: 'Kept',
  } satisfies Record<SuggestionVerdict, string>,
  verdictLine: (verdict: string, reason: string | null | undefined) =>
    reason ? `Reviewer: ${verdict}. ${reason}` : `Reviewer: ${verdict}`,
  flag: {
    replaces: 'Replaces a rule',
    weakens: 'Weakens a rule',
    suspicious: 'Looks suspicious',
    vitrine: 'From Vitrine',
  } satisfies Record<ImproveFlag, string>,
  askedBy: (n: number) => (n === 1 ? 'Asked by one session' : `Asked by ${n} sessions`),
  merged: (n: number) => `${n} more merged into it`,
  excerpt: 'What happened',
  // decisions
  approve: 'Approve',
  edit: 'Edit',
  reject: 'Reject',
  later: 'Later',
  undo: 'Undo the decision',
  save: 'Save and approve',
  cancel: 'Cancel',
  editLabel: 'The text to approve',
  reason: 'Why, in one line',
  reasonPlaceholder: 'Optional when a quick choice says it',
  quickLabel: 'Quick choices',
  quick: {
    duplicate: 'Duplicate',
    'too-specific': 'Too specific',
    'wrong-place': 'Wrong place',
    disagree: 'Disagree',
    'not-now': 'Not now',
  } satisfies Record<SuggestionQuickReject, string>,
  rejectNeeds: 'Pick a quick choice or write a reason.',
  approved: 'Approved',
  approvedEdited: 'Approved with your edit',
  rejected: 'Rejected',
  decided: (word: string, by: string, at: string) => `${word} by ${by} ${at}`,
  finalText: 'The text to apply',
  copy: 'Copy the text',
  copied: 'the approved text',
  copyDraft: 'Copy the drafted text',
  copiedDraft: 'the drafted text',
  applyLater: 'Applying comes later; copy the text to use it now.',
  // applying (docs/improvements.md, "Applying")
  apply: 'Apply',
  applyAll: IMPROVE_ACTIONS.applyAll,
  writesTo: (target: string) => `Apply writes it to ${target}.`,
  applyAsk: (n: number) => `Write ${n} approved ${n === 1 ? 'change' : 'changes'} to your files?`,
  applyAbout:
    'Each file is backed up first, and each change can be undone from its card. New sessions read the change from their start; running sessions keep what they read.',
  applyNothing: 'No approved change here can be written by Vitrine.',
  applyFiles: 'These files will be written:',
  applyCount: (n: number) => `${n} ${n === 1 ? 'change' : 'changes'}`,
  applyCards:
    'These are files in a repository: each becomes a session to start, nothing is written now.',
  applyCopy: 'Not applied here: copy the text.',
  applyTick: 'Weakens a rule: I agree',
  applyTickWhy: 'It deletes or rewrites a line holding never, must, limit, confirm or ask.',
  applyingFailed: 'Could not apply',
  appliedToast: (n: number) => `Applied ${n} ${n === 1 ? 'change' : 'changes'}`,
  refitting: (n: number) =>
    `The reviewer places ${n} ${n === 1 ? 'change' : 'changes'} whose section moved, or sends ${n === 1 ? 'it' : 'them'} back to you.`,
  applied: (when: string) => `Applied ${when}`,
  appliedTo: (target: string) => `Written to ${target}`,
  undone: (when: string, how: string) => `Undone ${when} (${how})`,
  undoneHow: { restored: 'the backup put back', removed: 'the added lines taken out' } as Record<
    string,
    string
  >,
  undoApply: 'Undo the apply',
  undoApplyFailed: 'Could not undo',
  undoBatch: 'Undo this Apply',
  undoBatchAsk: 'Undo every change of this Apply, newest first?',
  undoBatchAbout:
    'Each file goes back to its backup while nobody changed it since; a file changed since is left for its own card, which shows the result first.',
  undoneToast: (n: number) => `Undid ${n} ${n === 1 ? 'change' : 'changes'}`,
  previewTitle: 'The file changed since this was applied',
  previewAbout:
    'Undo takes out only the added lines (and puts back the lines they replaced). This is the result; nothing is written until you confirm.',
  previewWrite: 'Write the result',
  backupTitle: 'Undo could not take the change out',
  copyBackup: 'Copy the backup',
  copiedBackup: 'the backup’s text',
  close: 'Close',
  result: {
    applied: 'Applied',
    refused: 'Refused',
    card: 'A session to start',
    copy: 'Not applied here',
  } as Record<string, string>,
  startSession: 'Start the session',
  startAbout:
    'A new session in that repository, started with the exact change and its pull request.',
  approveRest: IMPROVE_ACTIONS.approveRest,
  approveRestAsk: (n: number) =>
    `Approve the ${n} ${n === 1 ? 'change' : 'changes'} still waiting, as drafted?`,
  approveRestAbout: 'Nothing is written to any file: approved changes wait for applying.',
  approvedRest: (n: number) => `Approved ${n} ${n === 1 ? 'change' : 'changes'}`,
  decideFailed: 'Could not record the decision',
  openBatch: 'Open its batch',
  // the reviewer
  reviewer: 'Reviewer',
  on: 'The reviewer is on: it judges waiting suggestions in batches by itself.',
  off: 'The reviewer is off: nothing is judged until you turn it on.',
  setting: 'Review suggestions, in Settings',
  /** The reviewer's setting's name (settings-registry.ts), as the Settings page's search finds it. */
  settingName: 'Review suggestions',
  waiting: (n: number) => `${n} ${n === 1 ? 'suggestion waits' : 'suggestions wait'} for a batch`,
  oldest: (at: string) => `the oldest filed ${at}`,
  week: (runs: number, runsCap: number, usd: string, usdCap: string) =>
    `This week: ${runs} of ${runsCap} batches, ${usd} of ${usdCap}`,
  hold: 'Why nothing ran',
  holdAt: (why: string, at: string) => `${why} (${at})`,
  holdReason: {
    off: 'Off',
    running: 'A batch is under review',
    few: 'Too few waiting',
    recent: 'Too soon after the last batch',
    runs: 'The week’s batches are used',
    budget: 'The week’s dollars are spent',
    limit: 'Near the usage limit',
    spend: 'A heavy day',
    hour: 'Outside its hour',
    refused: 'The start was refused',
  } satisfies Record<ImproveHold, string>,
  nextSweep: (at: string) => `Next check ${at}`,
  running: 'A batch is under review now',
  runs: 'Last runs',
  noRuns: 'No run yet.',
  run: {
    when: 'Started',
    trigger: 'By',
    outcome: 'Outcome',
    verdicts: 'Verdicts',
    cost: 'Cost',
  },
  trigger: { owner: 'you', schedule: 'itself' } as Record<string, string>,
  outcome: {
    running: 'Running',
    done: 'Done',
    capped: 'Stopped at a cap',
    limited: 'Held by the usage limit',
    failed: 'Failed',
  } satisfies Record<ImproveRunOutcome, string>,
  runVerdicts: (verdicts: number, suggestions: number) => `${verdicts} for ${suggestions}`,
  reviewNow: IMPROVE_ACTIONS.reviewNow,
  reviewAsk: 'Start a review batch now?',
  reviewAbout: (batch: number, usd: string, turns: number) =>
    `The reviewer takes up to ${batch} waiting suggestions and may spend up to ${usd} of your usage (${turns} turns at most). It changes no file.`,
  reviewStarted: 'The reviewer started a batch',
  reviewFailed: 'Could not start a batch',
  reviewOff: 'Turn the reviewer on first',
  nothingWaits: 'Nothing waits for a batch',
  statusFailed: 'The reviewer’s state could not be loaded.',
} as const;

/** The monthly prompt audit, on the Reviewer view (docs/improvements.md, "The prompt audit"). */
export const AUDIT = {
  title: 'Prompt audit',
  on: 'Once a month Claude Code checks what it is told on this Mac and lists what it finds under Suggestions. It changes nothing.',
  off: 'The prompt audit is off.',
  setting: 'Prompt audit, in Settings',
  /** The setting's name (settings-registry.ts), as the Settings page's search finds it. */
  settingName: 'Prompt audit',
  none: 'No audit yet.',
  running: 'An audit is going on now.',
  last: (when: string) => `Last audit ${when}`,
  outcome: {
    running: 'Running',
    done: 'Done',
    capped: 'Stopped at a cap',
    limited: 'Held by the usage limit',
    failed: 'Did not finish',
  } satisfies Record<PromptAuditOutcome, string>,
  filed: (n: number) => `${n} new ${n === 1 ? 'finding' : 'findings'}`,
  again: (n: number) => `${n} found before`,
  cost: (usd: string) => `cost ${usd}`,
  /** The person's own instructions and skills, not a project's. */
  own: 'Your own instructions',
  folder: (name: string, findings: number) =>
    `${name}: ${findings} ${findings === 1 ? 'finding' : 'findings'}`,
  folderEnded: (name: string, outcome: string) => `${name}: ${outcome.toLowerCase()}`,
  hold: 'Why none started',
  now: IMPROVE_ACTIONS.auditNow,
  ask: 'Start a prompt audit now?',
  about: (usd: string) =>
    `Claude Code reads your instructions and skills and those of the three projects you use most, with your usage: usually a dollar or two, ${usd} at most. It changes nothing; what it finds waits under Suggestions.`,
  started: 'The prompt audit started',
  failed: 'Could not start the prompt audit',
  isOff: 'Turn the prompt audit on first',
} as const;

/**
 * The Rules view (docs/improvements.md, "Closing the loop"): the rules the loop applied with their
 * recurrence and cost, each file against its size budget, and the prune batch.
 */
export const RULES = {
  about:
    'Rules the loop added to your instructions and skills, whether their problem came back since, and what they cost. Rules you wrote yourself are not listed and are never pruned.',
  loadFailed: 'The rules could not be loaded.',
  files: 'Size budgets',
  rules: 'Rules the loop added',
  none: 'The loop has not added a rule yet.',
  budget: (chars: string, lines: string) => `${chars}; ${lines}`,
  chars: (n: string, of: string | null) => (of ? `${n} of ${of} characters` : `${n} characters`),
  lines: (n: string, of: string | null) => (of ? `${n} of ${of} lines` : `${n} lines`),
  percent: (n: number) => `${n}% of its budget`,
  near: 'At 90% of its budget or more: an addition must come with an equal cut, and a prune batch looks at it.',
  cameBack: (n: number, days: number) =>
    `came back ${n} ${n === 1 ? 'time' : 'times'} in ${days} ${days === 1 ? 'day' : 'days'}`,
  notBack: 'has not come back',
  notFollowed: (n: number) => `broken ${n} ${n === 1 ? 'time' : 'times'} since`,
  cost: (tokens: string, perDay: string, usd: string | null) => {
    const requests = `${perDay} ${perDay === '1' ? 'request' : 'requests'} a day`;
    return usd
      ? `about ${tokens} tokens × ${requests}, about ${usd} a week`
      : `about ${tokens} tokens × ${requests}`;
  },
  costWhenUsed: (tokens: string) => `about ${tokens} tokens, read only when the skill is used`,
  costNote: 'Tokens are characters ÷ 3.1, an approximation; the cost is cache reads at list price.',
  applied: (when: string) => `Applied ${when}`,
  reviewDue: (date: string) => `review due ${date}`,
  reviewWasDue: (date: string) => `review was due ${date}`,
  pruning: 'in a prune batch now',
  brokenRules: 'Rules sessions broke',
  brokenAbout: 'The reviewer found these rules already said what a session got wrong.',
  broken: (n: number) => `${n} ${n === 1 ? 'time' : 'times'}`,
  prune: 'Pruning',
  pruneOn:
    'Pruning is on: once a month, or when a file nears its budget, the reviewer looks again at the loop’s rules past their review date.',
  pruneOff: 'Pruning is off.',
  pruneSetting: 'Prune loop-added rules, in Settings',
  /** The setting's name (settings-registry.ts), as the Settings page's search finds it. */
  pruneSettingName: 'Prune loop-added rules',
  nextDue: (date: string) => `Next prune due ${date}`,
  dueNow: 'A prune is due now',
  dueRules: (n: number) =>
    n === 0
      ? 'No rule is past its review date.'
      : `${n} ${n === 1 ? 'rule is' : 'rules are'} past review.`,
  lastPrune: (when: string) => `last ${when}`,
  pruneNow: IMPROVE_ACTIONS.pruneNow,
  pruneAsk: 'Start a prune batch now?',
  pruneAbout: (n: number, usd: string) =>
    `The reviewer looks at ${n} loop-added ${n === 1 ? 'rule' : 'rules'} past review and may spend up to ${usd} of your usage. Its proposals wait for you in Batches; nothing is written until you apply one.`,
  pruneStarted: 'The reviewer started a prune batch',
  pruneFailed: 'Could not start a prune batch',
} as const;
