// Moving a session between two computers, without doing any of it: what stands in the way, what
// goes, what stays and what is lost (planMove, from facts both computers gathered), and the steps
// with what follows from each when it fails, when somebody cancels or when Vitrine was killed in
// the middle (the functions over a MoveRecord). Pure: no store, no file, no network, no clock.
//
// The rule the steps keep: the session is never awake in two places. The computer it leaves owns
// it until the other says `arrived`, and once the start there was asked for, only the other's own
// word (it did not arrive, and will not) lets it wake here again.
import { asksMore, PERMISSION_MODES, remoteStartRefusal } from '../../shared/start-options.ts';
import type { ComputerLevel, HostedStartOptions } from '../../shared/types.ts';
import { type ClaudeWorktree, longFolder } from './conversation.ts';
import type { FolderFacts, FolderLeft, Sized } from './folder.ts';
import type { GitFacts, GitLeft } from './git.ts';

// ------------------------------------------------------------------ step 0: the facts

/** What the computer the session is on knows of it. */
export interface SourceFacts {
  /** `claude --version` here; null when it is not known. */
  claude: string | null;
  /** The account Claude Code is signed in to, as a word that can be compared; null: not known. */
  account: string | null;
  conversation: {
    /** Its file and its folder together. */
    bytes: number;
    /** The tokens its next answer reads; null: not known. */
    tokens: number | null;
    subagents: number;
    /** The worktree Claude Code made for it (claudeWorktree). */
    worktree: ClaudeWorktree | null;
  };
  /** Its folder's work; null when the folder is gone. */
  work: GitFacts | FolderFacts | null;
  /** The `.env` files the person ticked. */
  take: readonly string[];
  /** The size of its page's files and its prompts' attachments. */
  recordBytes: number;
  wakeUps: number;
  routines: readonly { id: string; name: string }[];
  options: HostedStartOptions;
  /** What holds it open here, besides a turn that will end. */
  held: readonly Held[];
}

export type Held =
  /** It waits for the person's answer or permission. */
  | { by: 'question' }
  | { by: 'subagents'; count: number }
  /** Another process runs it: its name, or where. */
  | { by: 'process'; where: string };

/** What the other computer answers; it changes nothing by answering. */
export interface TargetFacts {
  name: string;
  /** What it lets this computer do. */
  level: ComputerLevel;
  claude: string | null;
  signedIn: boolean;
  account: string | null;
  /** The repository there, matched by its origin; null for a folder in none, or one with no remote. */
  repository: { state: 'there' | 'clone'; path: string } | { state: 'missing' } | null;
  /** The folder the session is to have there. */
  folder: {
    path: string;
    /**
     * free: nothing is there; left: the folder it left, as it was; changed: the same, worked on
     * since; copied: the person copied it by hand; taken: something else; shut: nothing is there
     * and no folder can be made.
     */
    state: 'free' | 'left' | 'changed' | 'copied' | 'taken' | 'shut';
  };
  freeBytes: number | null;
  /** Its disk takes names for one that differ in case or in how an accent is written, as a Mac's. */
  folds: boolean;
  /** The conversation's id there: beginning: the copy it left, which this one goes on from. */
  conversation: 'none' | 'beginning' | 'diverged' | 'other' | 'two-others';
  /** One other project folder of Claude Code there holds the id. */
  elsewhere: boolean;
  /** Its Vitrine has the session: as a signpost it left (`left`), or as one of its own. */
  record: 'none' | 'left' | 'own';
  /** The path of `conversation.worktree` exists there. */
  worktreeExists: boolean;
  defaults: HostedStartOptions;
}

// ------------------------------------------------------------------ step 0: the plan

export interface Line {
  /** A word for the code and the tests. */
  what: string;
  /** A sentence for the person. */
  text: string;
}

export interface MovePlan {
  /** Any of these, and nothing is moved. */
  inTheWay: Line[];
  /** What may stop it at the start there; it is then undone. */
  doubts: Line[];
  goes: Line[];
  stays: Line[];
  lost: Line[];
  /** Files with a box each, off: `.env` and its like. */
  offered: Sized[];
  /** Routines to take along or to pause. */
  asked: { id: string; name: string }[];
  /** The conversation is large and its cache is lost: the dialog offers to compact it first. */
  compactFirst: boolean;
  /** What is sent, at most. */
  bytes: number;
}

/** A conversation past this many tokens is offered to be compacted first. */
const COMPACT_TOKENS = 150_000;
/** Kept free there besides what arrives. */
const SPARE_BYTES = 500_000_000;

/** `2.1.358 (Claude Code)` as numbers; null when it names no version. */
function versionOf(text: string | null): number[] | null {
  const found = /(\d+)\.(\d+)\.(\d+)/.exec(text ?? '');
  return found ? found.slice(1).map(Number) : null;
}

/** Whether version `a` is older than `b`; null when one of them is not known. */
export function olderVersion(a: string | null, b: string | null): boolean | null {
  const [one, two] = [versionOf(a), versionOf(b)];
  if (!one || !two) return null;
  for (const [i, n] of one.entries()) if (n !== (two[i] ?? 0)) return n < (two[i] ?? 0);
  return false;
}

export function sizeWords(bytes: number): string {
  const units = ['bytes', 'kB', 'MB', 'GB'] as const;
  let at = 0;
  let n = bytes;
  while (n >= 1000 && at < units.length - 1) {
    n /= 1000;
    at++;
  }
  return `${at === 0 || n >= 10 ? Math.round(n) : n.toFixed(1)} ${units[at]}`;
}

const several = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const listed = (names: readonly string[], max = 5): string =>
  names.length > max
    ? `${names.slice(0, max).join(', ')} and ${names.length - max} more`
    : names.join(', ');
const sized = (files: readonly Sized[]): string =>
  listed(files.map((f) => `${f.path} (${f.more ? 'more than ' : ''}${sizeWords(f.bytes)})`));

const HELD: { [B in Held['by']]: (held: Extract<Held, { by: B }>) => string } = {
  question: () => 'It waits for your answer: give it, or stop the session, first',
  subagents: ({ count }) => `${several(count, 'subagent')} still work for it: let them end first`,
  process: ({ where }) => `Another process runs this session (${where}): end it there first`,
};
const heldWords = (held: Held): string => (HELD[held.by] as (h: Held) => string)(held);

/** Step 0: what a move would do and what stands in its way. Changes nothing, asks nobody. */
export function planMove(here: SourceFacts, there: TargetFacts): MovePlan {
  const { conversation, work } = here;
  const { name, folder } = there;
  const inTheWay: Line[] = [];
  const doubts: Line[] = [];
  const goes: Line[] = [];
  const stays: Line[] = [];
  const stop = (what: string, text: string) => inTheWay.push({ what, text });

  if (there.level !== 'host') {
    stop(
      'level',
      `${name} does not take sessions from this computer: raise its level to Host there, in Settings, Computers, What it may do here`,
    );
  }
  if (there.claude === null) stop('claude', `Claude Code was not found on ${name}`);
  else if (olderVersion(there.claude, here.claude)) {
    stop(
      'older',
      `Claude Code on ${name} is older (${there.claude}) than here (${here.claude}): update it there first`,
    );
  }
  if (there.claude !== null && !there.signedIn) {
    stop('signed-out', `Claude Code is not signed in on ${name}`);
  }
  for (const held of here.held) stop(`held-${held.by}`, heldWords(held));
  if (there.conversation === 'other' || there.record === 'own') {
    stop('there', `${name} has a session with this id already`);
  }
  if (there.conversation === 'diverged') {
    stop(
      'diverged',
      `The conversation went on on ${name} after it had left: neither copy is the beginning of the other`,
    );
  }
  if (there.conversation === 'two-others') {
    stop(
      'two-others',
      `Two of Claude Code’s project folders on ${name} hold this conversation: it would find neither`,
    );
  }
  const { worktree } = conversation;
  if (worktree && there.worktreeExists && worktree.path !== folder.path) {
    stop(
      'worktree',
      `Claude Code made the worktree ${worktree.path} for this session, and that path exists on ${name} too: it would go on there without a word, not in ${folder.path}`,
    );
  }
  const copied = folder.state === 'copied';
  for (const blocked of work?.blocked ?? []) {
    if (!(copied && blocked.code === 'too-big')) stop(blocked.code, blocked.why);
  }
  if (folder.state === 'taken') stop('folder', `A folder is at ${folder.path} on ${name} already`);
  if (folder.state === 'shut') {
    stop(
      'folder-shut',
      `No folder can be made at ${folder.path} on ${name}: name one from ~/, its home folder, or another it may write to`,
    );
  }
  if (folder.state === 'changed') {
    stop(
      'folder-changed',
      `The folder ${folder.path} on ${name} has changed since the session left it: choose another`,
    );
  }
  if (!work && !copied) {
    stop('folder-gone', 'The session’s folder is gone here: say which folder it goes on in there');
  }
  if (there.folds && !copied && work && work.twins.length > 0) {
    stop(
      'twins',
      `${name} takes names that differ only in upper and lower case, or in how an accent is written, for one file: ${listed(work.twins.map((names) => names.join(' and ')))}. Rename one of them first`,
    );
  }
  const git = work?.kind === 'git' ? work : null;
  if (git?.origin && there.repository?.state === 'missing') {
    stop(
      'repository',
      `${name} knows no clone of ${git.origin}: clone it there first, or name a folder beside the clone it has`,
    );
  }

  // What goes, and how much of it.
  const taken = work?.env.filter((f) => here.take.includes(f.path)) ?? [];
  const offered = work?.env.filter((f) => !here.take.includes(f.path)) ?? [];
  let bytes = conversation.bytes + here.recordBytes;
  const subagents = conversation.subagents
    ? `, with ${several(conversation.subagents, 'subagent')}`
    : '';
  goes.push({
    what: 'conversation',
    text: `The conversation (${sizeWords(conversation.bytes)}${subagents}). It keeps its id and what it knows, and goes on in the new folder; older messages still show the old paths. It may hold secrets: Claude Code writes what a tool read or printed into it in plain text`,
  });
  if (git) {
    if (there.repository?.state === 'clone') {
      goes.push({
        what: 'clone',
        text: `The repository is cloned to ${there.repository.path} first`,
      });
    }
    if (!git.origin) {
      goes.push({
        what: 'alone',
        text: 'The repository whole: it has no remote to be fetched from',
      });
    } else if (git.unpushed > 0) {
      goes.push({
        what: 'commits',
        text: `${several(git.unpushed, 'commit')} that ${git.unpushed === 1 ? 'is' : 'are'} on no remote. Nothing is pushed`,
      });
    }
    const kinds = [
      git.staged > 0 ? `${git.staged} staged` : '',
      git.changed > 0 ? `${git.changed} changed` : '',
      git.untracked > 0 ? `${git.untracked} untracked` : '',
    ].filter(Boolean);
    if (kinds.length > 0) {
      const secrets = git.secrets.length > 0 ? `, ${listed(git.secrets)} among them` : '';
      goes.push({
        what: 'files',
        text: `Work that is not committed: ${kinds.join(', ')} (${sizeWords(git.bytes)}${secrets}). It is uncommitted there too`,
      });
    }
    bytes += git.bytes;
  } else if (work && !copied) {
    goes.push({
      what: 'folder',
      text: `The folder ${work.top}: ${several(work.kind === 'folder' ? work.files : 0, 'file')} (${sizeWords(work.bytes)})`,
    });
    bytes += work.bytes;
  }
  if (taken.length > 0) {
    goes.push({ what: 'taken', text: `As you ticked: ${sized(taken)}` });
    for (const file of taken) bytes += file.bytes;
  }
  goes.push({
    what: 'records',
    text: `Its page in Vitrine: the card, the items with their files, drafts and links${here.wakeUps > 0 ? `, and ${several(here.wakeUps, 'wake-up')} still to come` : ''}`,
  });

  // What stays.
  if (git && git.ignored.length > 0) {
    stays.push({ what: 'ignored', text: `Files git ignores: ${sized(git.ignored)}` });
  }
  if (offered.length > 0) {
    stays.push({
      what: 'env',
      text: `Files that often hold secrets, unless you tick them: ${sized(offered)}`,
    });
  }
  if (git && git.nested.length > 0) {
    stays.push({ what: 'nested', text: `Repositories inside it: ${listed(git.nested)}` });
  }
  if (git && git.hidden.length > 0) {
    stays.push({
      what: 'hidden',
      text: `Changes git was told not to look at, if there are any: ${listed(git.hidden)}`,
    });
  }
  if (git && git.submodules.length > 0) {
    stays.push({
      what: 'submodules',
      text: `The files of submodules, to be fetched there: ${listed(git.submodules)}`,
    });
  }
  if (git && git.stashes > 0) {
    stays.push({ what: 'stash', text: several(git.stashes, 'stash', 'stashes') });
  }
  if (remoteStartRefusal(here.options, there.defaults)) {
    stays.push({ what: 'options', text: optionsWords(here.options, there) });
  }
  stays.push({
    what: 'secrets',
    text: 'The vault, tokens, logins and connections, and the record of what was done with them here',
  });

  const lost: Line[] = [
    { what: 'running', text: 'Running commands, dev servers and background tasks' },
    { what: 'grants', text: 'What you allowed “for this session”' },
    { what: 'rewind', text: 'Going back to an earlier state of the files' },
    {
      what: 'cache',
      text: 'The prompt cache, most likely: the first answer reads the whole conversation again at full price',
    },
  ];
  if (worktree) {
    lost.push({
      what: 'worktree',
      text: 'Its own worktree of Claude Code’s: there it goes on in the folder you choose, without a separate worktree',
    });
  }

  if (here.account && there.account && here.account !== there.account) {
    doubts.push({
      what: 'account',
      text: `Claude Code is signed in to another account on ${name}: it may refuse to go on with this session`,
    });
  }
  if (there.elsewhere) {
    doubts.push({
      what: 'elsewhere',
      text: `Another folder on ${name} holds this conversation too: \`claude --resume\` finds it only from the session’s own folder`,
    });
  }
  if (longFolder(folder.path)) {
    doubts.push({
      what: 'long-folder',
      text: `The folder’s path is very long (${folder.path.length} characters): whether Claude Code finds the conversation shows only when it starts`,
    });
  }
  if (there.freeBytes !== null && there.freeBytes < 2 * bytes + SPARE_BYTES) {
    stop(
      'disk',
      `${name} has ${sizeWords(there.freeBytes)} free: too little for ${sizeWords(bytes)} to arrive and be unpacked`,
    );
  }
  return {
    inTheWay,
    doubts,
    goes,
    stays,
    lost,
    offered,
    asked: [...here.routines],
    compactFirst: (conversation.tokens ?? 0) > COMPACT_TOKENS,
    bytes,
  };
}

function optionsWords(options: HostedStartOptions, there: TargetFacts): string {
  const mode = options.permissionMode ?? null;
  const looser = mode !== (there.defaults.permissionMode ?? null) && !(mode && asksMore(mode));
  const label = PERMISSION_MODES.find((m) => m.value === mode)?.label;
  const which = [
    looser ? (label ? `the mode ${label}` : 'its permission mode') : '',
    (options.addDirs ?? []).length > 0 ? 'its other folders' : '',
  ].filter(Boolean);
  return `Start options looser than ${there.name}’s own default: ${which.join(' and ')}`;
}

// ------------------------------------------------------------------ the steps

export type StepNumber = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

/** What takes a step back. Each can be done twice, and on what was only half done. */
export type UndoAct =
  /** Wake the session here again. */
  | 'wake'
  | 'drop-conversation-pack'
  /** The pack and its private ref (dropMoveRefs). */
  | 'drop-work-pack'
  | 'drop-records-pack'
  /** What was sent, on both sides. */
  | 'drop-parts'
  /** On the other computer: undoSession. */
  | 'undo-unpack'
  /** On the other computer: stop what was started. */
  | 'stop-there';

export interface MoveStep {
  n: StepNumber;
  name: string;
  /** What the row says while it is done. */
  doing: string;
  /** Null: from here on nothing is taken back. */
  undo: UndoAct | null;
}

export const STEPS: readonly MoveStep[] = [
  { n: 1, name: 'stop', doing: 'waiting for it to stop', undo: 'wake' },
  { n: 2, name: 'pack-conversation', doing: 'packing', undo: 'drop-conversation-pack' },
  { n: 3, name: 'pack-work', doing: 'packing', undo: 'drop-work-pack' },
  { n: 4, name: 'pack-records', doing: 'packing', undo: 'drop-records-pack' },
  { n: 5, name: 'send', doing: 'sending', undo: 'drop-parts' },
  { n: 6, name: 'unpack', doing: 'unpacking there', undo: 'undo-unpack' },
  { n: 7, name: 'start', doing: 'starting there', undo: 'stop-there' },
  { n: 8, name: 'switch', doing: 'finishing', undo: null },
  { n: 9, name: 'tidy', doing: 'finishing', undo: null },
];

/** A move as the computer the session leaves keeps it; written before each thing is done. */
export interface MoveRecord {
  id: string;
  sessionId: string;
  computerId: string;
  /**
   * How often the session has moved, this move included. It travels along: of two copies that meet
   * the one with the higher count is the true one.
   */
  count: number;
  /**
   * going: `step` is being done; undoing: `step` is being taken back; undone: it is here as before;
   * over: it is there; kept: taken back here without the other computer's word (keepHere).
   */
  state: 'going' | 'undoing' | 'undone' | 'over' | 'kept';
  step: StepNumber;
  /**
   * What is known of the start there: not-started (it was not asked for, or never got there),
   * arrived (the other computer's own record says so, for good), or refused (it did not arrive and
   * will not: the start was taken back). Null: it was asked for, and no answer came yet.
   */
  there: 'not-started' | 'arrived' | 'refused' | null;
  /** Why it waits or was taken back, in words. */
  why: string | null;
  startedAt: number;
  /** When the state or the step last changed. */
  at: number;
}

/** How long a move waits for the other computer while it is sending. */
export const WAIT_MS = 24 * 3_600_000;

export class MoveStateError extends Error {}

/** A new move, its first step written down. */
export const newMove = (
  given: Pick<MoveRecord, 'id' | 'sessionId' | 'computerId'> & { movedBefore: number },
  now: number,
): MoveRecord => ({
  id: given.id,
  sessionId: given.sessionId,
  computerId: given.computerId,
  count: given.movedBefore + 1,
  state: 'going',
  step: 1,
  there: 'not-started',
  why: null,
  startedAt: now,
  at: now,
});

/** What is to be done now, also after Vitrine was killed in the middle: the record alone says it. */
export type NextAct =
  /** Do the step. `again`: take back first what an earlier try of it left (its own undo act). */
  | { act: 'do'; step: StepNumber; again: UndoAct | null }
  /** Ask the other computer whether the session arrived, and tell the record (otherSaid). */
  | { act: 'ask' }
  /** Take the step back. */
  | { act: 'undo'; step: StepNumber; undo: UndoAct }
  | { act: 'nothing' };

export function nextAct(move: MoveRecord): NextAct {
  const { state, step, there } = move;
  if (state === 'going') {
    // The start there was asked for: whether it worked is the other's to say.
    if (step === 7 && there === null) return { act: 'ask' };
    const again = step >= 2 && step <= 6 ? (STEPS[step - 1]?.undo ?? null) : null;
    return { act: 'do', step, again };
  }
  if (state === 'undoing') {
    if (step === 7 && there === null) return { act: 'ask' };
    const undo = STEPS[step - 1]?.undo;
    if (undo) return { act: 'undo', step, undo };
  }
  return { act: 'nothing' };
}

/** Written down before the start there is asked for: from here on only the other can say it is not so. */
export function startAsked(move: MoveRecord, now: number): MoveRecord {
  if (move.state !== 'going' || move.step !== 7) throw new MoveStateError('not at the start there');
  return { ...move, there: null, at: now };
}

/** The step is done: the next one is written down. */
export function stepDone(move: MoveRecord, now: number): MoveRecord {
  if (move.state !== 'going') throw new MoveStateError(`a move that is ${move.state} does no step`);
  if (move.step === 7 && move.there !== 'arrived') {
    throw new MoveStateError('the other computer has not said that the session arrived');
  }
  if (move.step === 9) return { ...move, state: 'over', why: null, at: now };
  return { ...move, step: (move.step + 1) as StepNumber, why: null, at: now };
}

/**
 * The step failed. Sending waits up to a day for the other computer (`unreachable`) and then goes
 * back; any other step before the switch goes back at once; from the switch on it is tried again.
 */
export function stepFailed(
  move: MoveRecord,
  { why, unreachable = false }: { why: string; unreachable?: boolean },
  now: number,
): MoveRecord {
  if (move.state === 'undoing') return { ...move, why };
  if (move.state !== 'going') return move;
  if (move.there === 'arrived') return { ...move, why };
  if (move.step === 5 && unreachable && now - move.at < WAIT_MS) return { ...move, why };
  // Asked for and not answered: neither that it runs there nor that it does not is known.
  if (move.step === 7 && unreachable) return { ...move, why };
  return { ...move, state: 'undoing', why, at: now };
}

/** Whether the person may still cancel; after the start there was answered it is a move back. */
export const canCancel = (move: MoveRecord): boolean =>
  move.state === 'going' && move.step <= 7 && move.there !== 'arrived';

/** The person cancels. At step 7 the other computer is asked first, and may answer `arrived`. */
export function cancelMove(move: MoveRecord, now: number): MoveRecord {
  if (!canCancel(move)) {
    throw new MoveStateError('The session has arrived there: move it back instead');
  }
  return { ...move, state: 'undoing', why: 'cancelled', at: now };
}

/** The other computer's word on the start. `arrived` holds for good, whatever was wanted here. */
export function otherSaid(
  move: MoveRecord,
  word: 'arrived' | 'refused' | 'not-started',
  now: number,
): MoveRecord {
  if (move.state === 'undone' || move.state === 'over' || move.state === 'kept') return move;
  if (move.there === 'arrived') return move;
  // It is asked only of a start: before that there is nothing it could know.
  if (move.step !== 7) return move;
  if (word === 'arrived') return { ...move, state: 'going', there: word, why: null, at: now };
  // A start that never reached it is asked for again; one it refused is taken back.
  if (word === 'not-started') return { ...move, there: word, at: now };
  return { ...move, state: 'undoing', there: word, at: now };
}

/** The step is taken back: the one before it is next, and after the first the session is here. */
export function undoDone(move: MoveRecord, now: number): MoveRecord {
  if (move.state !== 'undoing') throw new MoveStateError(`a move that is ${move.state}`);
  if (move.step === 1) return { ...move, state: 'undone', at: now };
  return { ...move, step: (move.step - 1) as StepNumber, at: now };
}

/**
 * Whether the session may be woken here: never while it may run, or may be about to run, there.
 * While a move is taken back it may as soon as that is certain: what is left to do is to clear
 * away, and the other computer, which may be asleep, need not be waited for.
 */
export const mayWakeHere = (move: MoveRecord): boolean =>
  move.state === 'undone' ||
  move.state === 'kept' ||
  (move.state === 'undoing' && move.there !== null && move.there !== 'arrived');

/** Whether “Keep it here” is offered: the other computer does not answer whether it arrived. */
export const canKeepHere = (move: MoveRecord): boolean =>
  (move.state === 'going' || move.state === 'undoing') && move.step === 7 && move.there === null;

/**
 * The person keeps the session here without the other's word. Its count goes past the copy there,
 * which is put aside when the two computers next meet: that is the price, and the dialog says it.
 */
export function keepHere(move: MoveRecord, now: number): MoveRecord {
  if (!canKeepHere(move)) throw new MoveStateError('the other computer has answered');
  return { ...move, state: 'kept', count: move.count + 1, why: 'kept here', at: now };
}

/** What the session's row says while it moves. `sent`: of how many bytes, while it is sending. */
export function movingWords(
  move: MoveRecord,
  computer: string,
  sent?: { done: number; all: number },
): string {
  if (move.state === 'over') return `Moved to ${computer}`;
  if (move.state === 'undoing') return `Moving to ${computer}: taking it back`;
  if (move.state !== 'going') return '';
  const doing =
    move.step === 5 && sent
      ? `sending ${sizeWords(sent.done)} of ${sizeWords(sent.all)}`
      : STEPS[move.step - 1]?.doing;
  return `Moving to ${computer}: ${doing}`;
}

// ------------------------------------------------------------------ the signpost

/** What stays on the computer a session has left: the way to it, and what a move back needs. */
export interface Signpost {
  sessionId: string;
  computerId: string;
  /** Its name when it moved; the link's own name for it wins while there is one. */
  computerName: string;
  movedAt: number;
  count: number;
  /** The folder it had here. */
  folder: string;
  /** The working tree's root or the plain folder, and what it held; null: nothing was carried. */
  left:
    | ({ kind: 'git'; top: string } & GitLeft)
    | ({ kind: 'folder'; top: string } & FolderLeft)
    | null;
}

/** “Moved to office-server on 3 January”. */
export function signpostWords(post: Signpost, now = post.movedAt, tz?: string): string {
  const year = (at: number) =>
    new Date(at).toLocaleDateString('en-GB', { year: 'numeric', timeZone: tz });
  const day = new Date(post.movedAt).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    ...(year(now) === year(post.movedAt) ? {} : { year: 'numeric' }),
    timeZone: tz,
  });
  return `Moved to ${post.computerName} on ${day}`;
}
