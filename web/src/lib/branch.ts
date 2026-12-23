// Branch on the pages (docs/sessions.md, "Branch"): which message of the chat a copy can end at,
// the menu each message has, and what the dialog says before a copy is made: where it ends and
// what its first turn reads again. features/branch/ draws it.
import { type ColdRule, coldSend, DEFAULT_COLD_RULE } from '@shared/cold-send';
import type { ChatItem, HostedSession } from '@shared/types';
import { coldWords } from './context';
import { ROW_MENU } from './glossary-menus';
import { BRANCH } from './glossary-terminal';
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

export type MessageAction = 'branchHere' | 'copyText';

/** The menu of one message in the chat. */
export function messageMenu(
  item: ChatItem,
  { daemon }: { daemon: boolean },
): MenuEntry<MessageAction>[] {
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
