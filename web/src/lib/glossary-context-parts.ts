// Words for a session's Context block: what fills its context, how often it was compacted
// (docs/sessions.md, "What fills the context"). Loaded with the session's page alone.
import type { ContextPartKey } from '@shared/types';

export const CONTEXT_PARTS = {
  title: 'Context',
  /** The bar, for screen readers, before its parts. */
  fills: 'What fills the context',
  names: {
    system: 'System prompt',
    tools: 'Built-in tools',
    mcp: 'MCP tools',
    agents: 'Subagents',
    skills: 'Skills',
    memory: 'Memory and instruction files',
    messages: 'Messages',
    results: 'Tool results',
    other: 'Other',
    reserve: 'Kept for compacting',
    free: 'Free',
  } satisfies Record<ContextPartKey, string>,
  /** Claude Code did not say how much of the messages are tool results. */
  messagesWhole: 'Messages and tool results',
  part: (name: string, tokens: string, percent: string) => `${name}: ${tokens} tokens, ${percent}`,
  /** The largest three, in words. */
  most: (parts: readonly string[]) => `Most of it: ${parts.join(', ')}.`,
  under: '<1%',
  ofWindow: 'Shares are of the whole window, as Claude Code counts them.',
  advice: {
    mcp: (percent: string) =>
      `MCP tools take ${percent} before any work is done: turn off the servers this project does not need (/mcp).`,
    skills: (percent: string) =>
      `Skills take ${percent} before any work is done: remove those you do not use, on the Skills page.`,
  },
  /** Why the parts are not known. */
  unknown: {
    terminal:
      'Claude Code does not tell Vitrine what fills the context of a session in a terminal yet: type /context in its terminal.',
    asleep: 'What fills it is known only while it runs.',
    failed: 'Claude Code did not say what fills it.',
  },
  asking: 'Asking Claude Code what fills the context',
  again: 'Ask again',
  compacted: (count: number, atLeast: boolean, last: string) => {
    const times = count === 1 ? 'once' : `${count} times`;
    return count === 1
      ? `Compacted once, ${last}`
      : `Compacted ${atLeast ? 'at least ' : ''}${times}, last ${last}`;
  },
} as const;
