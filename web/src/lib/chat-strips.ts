// The lines above the chat's prompt box (docs/chat.md, "State strips"): what runs for the session
// now, from what Claude Code keeps for it (src/core/session-state.ts, the Activity panel's State):
// work in the background, subagents running, an active goal. Only what is true now; nothing when
// there is nothing. The usage limits are not in the transcript of an interactive session, so
// there is no line for them. Plain data.
import type { SessionState } from '@shared/types';

export interface ChatStrip {
  kind: 'background' | 'subagents' | 'goal';
  count: number;
  /** What each is, in Claude Code's words (a command's description, a subagent's task). */
  labels: string[];
}

export function chatStrips(state: SessionState | null): ChatStrip[] {
  if (!state) return [];
  const running = state.background.filter((t) => t.state === 'running');
  const agents = running.filter((t) => t.kind === 'subagent' || t.kind === 'teammate');
  const work = running.filter((t) => t.kind !== 'subagent' && t.kind !== 'teammate');
  const strips: ChatStrip[] = [];
  if (work.length > 0) {
    strips.push({ kind: 'background', count: work.length, labels: work.map((t) => t.label) });
  }
  if (agents.length > 0) {
    strips.push({ kind: 'subagents', count: agents.length, labels: agents.map((t) => t.label) });
  }
  if (state.goal?.state === 'active') {
    strips.push({ kind: 'goal', count: 1, labels: [state.goal.condition] });
  }
  return strips;
}
