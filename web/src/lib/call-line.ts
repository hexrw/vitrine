// What a call's line in the chat says besides its words (docs/chat.md): the short facts at its
// right edge, and whether what it did stands open under it. Plain data.
import type { ChatCallItem, ChatTool, ToolCall } from '@shared/types';
import { took } from './activity';
import { CHAT } from './glossary-chat';

/** The lines a failed command shows under itself: its end, where the reason stands. */
export const FAILED_TAIL = 8;

/** Calls whose details show at once: what they carry is the message itself. */
const MESSAGE_TOOLS: ReadonlySet<ChatTool> = new Set<ChatTool>(['plan', 'question']);

const text = (value: string | null | undefined): boolean => Boolean(value?.trim());

/**
 * Open without a press: a plan and questions, an edit's diff, the end of a failed command's
 * output. In a subagent's steps only the first two.
 */
export function startsOpen(item: ChatCallItem, nested = false): boolean {
  if (MESSAGE_TOOLS.has(item.tool)) return true;
  if (nested) return false;
  if (item.tool === 'edit') return text(item.diff) || item.state === 'failed';
  return item.tool === 'bash' && item.state === 'failed' && text(item.output);
}

/** A command that runs tests, by a word of it. */
const TESTS = /\b(?:tests?|jest|vitest|pytest|playwright|rspec|mocha|spec)\b/i;
/** How many of an output's last lines may hold its count. */
const COUNT_WITHIN = 12;

/**
 * What a test run counted, as runners print it at their end ("6 pass", "5 passed, 1 failed"): the
 * failures when there are any, else the passes. Null for another command.
 */
export function testCount(item: ChatCallItem): string | null {
  if (item.tool !== 'bash' || !item.output || !TESTS.test(item.target ?? '')) return null;
  const last = item.output.trimEnd().split('\n').slice(-COUNT_WITHIN).reverse();
  const count = (word: RegExp) => {
    for (const line of last) {
      const found = word.exec(line);
      if (found) return Number(found[1]);
    }
    return null;
  };
  const failed = count(/\b(\d+) fail(?:ed|ures?)?\b/);
  if (failed) return CHAT.call.failed(failed);
  const passed = count(/\b(\d+) pass(?:ed|ing)?\b/);
  return passed === null ? null : CHAT.call.passed(passed);
}

const linesIn = (body: string) => body.replace(/\n$/, '').split('\n').length;

/** What came of it, in two words: lines read or written, tests passed or failed. */
export function callFact(item: ChatCallItem): string | null {
  if (item.state === 'done' && item.tool === 'read' && text(item.output)) {
    return CHAT.call.lineCount(item.outputLines);
  }
  if (item.state === 'done' && item.tool === 'write' && text(item.body)) {
    return CHAT.call.lineCount(linesIn(item.body ?? ''));
  }
  return testCount(item);
}

/** How long it took, to a tenth under ten seconds; nothing under a tenth of one. */
export function callTook(
  item: Pick<ChatCallItem, 'at' | 'endAt' | 'state'>,
  now: number,
): string | null {
  if (item.state !== 'running' && item.at !== null && item.endAt !== null) {
    const ms = item.endAt - item.at;
    if (ms < 100) return null;
    if (ms < 10_000) return `${(ms / 1000).toFixed(1)} s`;
  }
  return took(item as unknown as ToolCall, now);
}

/** An output's last lines, and how many stand before them. */
export function tailOf(output: string, at = FAILED_TAIL): { text: string; before: number } {
  const lines = output.trimEnd().split('\n');
  const before = Math.max(0, lines.length - at);
  // One line more is no reason for a button.
  return before <= 1
    ? { text: output, before: 0 }
    : { text: lines.slice(before).join('\n'), before };
}
