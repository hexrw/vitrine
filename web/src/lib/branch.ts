// Branch on the pages (docs/sessions.md, "Branch"): which message of the chat a copy can end at,
// the menu each message has, and what the dialog says before a copy is made: where it ends and
// what its first turn reads again. Rewind to before this and Restore files (docs/sessions.md) are in the same
// menu, on the owner's prompts of a session Vitrine runs. features/branch/ draws them.
import { type ColdRule, coldSend, DEFAULT_COLD_RULE } from '@shared/cold-send';
import { rewindBlock } from '@shared/rewind-now';
import type { ChatItem, HostedSession } from '@shared/types';
import { coldWords } from './context';
import { ROW_MENU } from './glossary-menus';
import { BRANCH, REWIND } from './glossary-terminal';
import { plainText } from './reply-pieces';
import type { MenuEntry } from './row-menu';

/** A message a copy ends at: its line in the transcript, and its first words. */
export interface BranchPoint {
  at: string;
  words: string;
}

const WORDS = 80;
/** A line Claude Code wrote without an id is known by its place in the file: no copy ends there. */
const NO_ID = /^p\d+$/;

/** As much of a message as its first words can come from, however long it is. */
const HEAD = 2000;
/** What a line starts with that is no word: a list's mark and number, a task's box, a rule. */
const LINE_MARKS =
  /^[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?|(?:[-*_][ \t]*){3,}$)/gm;
const LINK = /!?\[([^\]]*)\]\([^)\s]*(?:\s+"[^"]*")?\)/g;

/** The first words of a message, on one line, without its Markdown marks. */
export function firstWords(text: string, chars = WORDS): string {
  const head = text.slice(0, HEAD).replace(LINK, '$1').replace(LINE_MARKS, '');
  const line = plainText(head).replace(/\s+/g, ' ').trim();
  return line.length > chars ? `${line.slice(0, chars - 1).trimEnd()}…` : line;
}

/** Where a copy that ends at this item ends; null for one that is no message, or has no id. */
export function branchPoint(item: ChatItem): BranchPoint | null {
  if (item.kind !== 'prompt' && item.kind !== 'text') return null;
  const at = item.id.replace(/:\d+$/, '');
  if (!at || NO_ID.test(at)) return null;
  return { at, words: firstWords(item.text) || BRANCH.noWords };
}

export type MessageAction = 'branchHere' | 'rewindHere' | 'restoreFiles' | 'copyText';

/** What the menu asks of the session a prompt is in. */
export type RewindOf = Pick<HostedSession, 'state' | 'status' | 'dialog' | 'backing'>;

/** Why a session cannot go back to a prompt now; null when it can, as far as the page knows. */
export function rewindRefusal(session: RewindOf): string | null {
  const block = rewindBlock(session);
  return block ? REWIND.blocked[block] : null;
}

/** Why Claude Code's own menu cannot open now: it needs a terminal that runs, and is free. */
export function restoreRefusal(session: RewindOf): string | null {
  if (session.backing === 'chat') return REWIND.noTerminal;
  return session.state === 'running' ? rewindRefusal(session) : REWIND.asleep;
}

/** The menu of one message in the chat. */
export function messageMenu(
  item: ChatItem,
  { daemon, hosted = null }: { daemon: boolean; hosted?: RewindOf | null },
): MenuEntry<MessageAction>[] {
  // Its own prompts only, in a session Vitrine runs: there is one to go on in the copy.
  const own = item.kind === 'prompt' && !item.sentBy ? hosted : null;
  const point = branchPoint(item);
  const said = item.kind === 'prompt' || item.kind === 'text' ? item.text.trim() : '';
  const entries: (MenuEntry<MessageAction> | null)[] = [
    point
      ? {
          id: 'branchHere',
          label: BRANCH.fromHere,
          group: 'organise',
          disabled: daemon ? null : ROW_MENU.noDaemon,
        }
      : null,
    point && own
      ? {
          id: 'rewindHere',
          label: REWIND.action,
          group: 'organise',
          disabled: daemon ? rewindRefusal(own) : ROW_MENU.noDaemon,
        }
      : null,
    own
      ? {
          id: 'restoreFiles',
          label: REWIND.restore,
          group: 'organise',
          disabled: daemon ? restoreRefusal(own) : ROW_MENU.noDaemon,
        }
      : null,
    said ? { id: 'copyText', label: ROW_MENU.copyText, group: 'copy' } : null,
  ];
  return entries.filter((e) => e !== null);
}

type Parent = Pick<HostedSession, 'status' | 'cache' | 'context'>;

/** Where the copy ends, when that is not simply the conversation's end; else null. */
export function branchEnd(
  parent: Pick<Parent, 'status'> | null,
  point: BranchPoint | null,
): string | null {
  if (point) return BRANCH.upTo(point.words);
  return parent?.status === 'busy' || parent?.status === 'waiting' ? BRANCH.cut : null;
}

/**
 * What the copy's first turn costs, when it costs: the original's cache is gone, or the copy ends
 * at an earlier message, which may have no cache of its own. By the rule and in the words of a
 * send to a cold session, but for one thing: a copy reads the original's cache while that lives,
 * asleep or not, so only its clock counts here.
 */
export function branchCost(
  parent: Pick<Parent, 'cache' | 'context'> | null,
  point: BranchPoint | null,
  now: number,
  rule: ColdRule = DEFAULT_COLD_RULE,
): string | null {
  if (!rule.on) return null;
  if (point) return BRANCH.earlierCost;
  if (!parent) return null;
  const cold = coldSend({ cache: parent.cache, context: parent.context }, now, rule);
  return cold.cache === 'gone' ? coldWords(cold) : null;
}

/** What the next prompt costs after a rewind: said once the session's prompt cache is gone. */
export function rewindCost(
  session: Pick<Parent, 'cache' | 'context'>,
  now: number,
  rule: ColdRule = DEFAULT_COLD_RULE,
): string | null {
  if (!rule.on) return null;
  const cold = coldSend({ cache: session.cache, context: session.context }, now, rule);
  return cold.cache === 'gone' ? REWIND.cost : null;
}
