// A session's tool calls as the Activity panel shows them: merged as the answers come, turned
// into one readable line each, subagents' calls under the Agent call that started them, and the
// browser's part (pages, steps, captures). Plain data in, plain data out.
import type {
  AutoAcceptRecord,
  AutoAcceptSwitchRecord,
  BrowserStep,
  CallAgent,
  MasterActionRecord,
  RefusalRecord,
  SessionCallsResponse,
  SessionSelfCompact,
  SessionSendRecord,
  SessionState,
  ToolCall,
} from '@shared/types';
import { STEP, VERB } from './glossary-activity';

/** Calls held per session in the page; the server keeps about as many. */
export const MAX_HELD = 400;

export interface HeldCalls {
  seq: number;
  live: boolean;
  cut: boolean;
  missing: boolean;
  /** Oldest first. */
  calls: ToolCall[];
  agents: CallAgent[];
  /** The server's clock at the answer, and the page's when it came: elapsed times use both. */
  serverNow: number;
  receivedAt: number;
  /** What Claude Code keeps for the session; an answer without it keeps what was held. */
  state: SessionState | null;
  /** Self-compaction's reminders, requests and compactions; null from an older server. */
  selfCompact: SessionSelfCompact | null;
  /** Permission prompts accepted by themselves, newest first; absent from an older server. */
  autoAccepts?: AutoAcceptRecord[];
  /** Who switched its "Accept prompts by itself" on or off, newest first; absent from an older server. */
  autoAcceptSwitches?: AutoAcceptSwitchRecord[];
  /** What Vitrine refused it by itself, newest first; absent from an older server. */
  refusals?: RefusalRecord[];
  /** What the master agent did to it, newest first; absent from an older server. */
  masterActions?: MasterActionRecord[];
  /** What sessions sent to it by command, newest first; absent from an older server. */
  sends?: SessionSendRecord[];
}

/** What was held, with an answer of `GET /api/sessions/:id/calls?after=<held.seq>` folded in. */
export function mergeCalls(
  held: HeldCalls | undefined,
  answer: SessionCallsResponse,
  receivedAt: number,
  max = MAX_HELD,
): HeldCalls {
  let calls: ToolCall[];
  if (answer.reset || !held) calls = [...answer.calls];
  else {
    const byId = new Map(held.calls.map((c) => [c.id, c]));
    for (const call of answer.calls) byId.set(call.id, call);
    calls = [...byId.values()].sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  }
  const trimmed = calls.length > max;
  if (trimmed) calls = calls.slice(calls.length - max);
  const agents = new Map((answer.reset || !held ? [] : held.agents).map((a) => [a.id, a]));
  for (const agent of answer.agents) agents.set(agent.id, agent);
  return {
    seq: answer.seq,
    live: answer.live,
    cut: answer.cut || (!answer.reset && (held?.cut ?? false)) || trimmed,
    missing: answer.missing,
    calls,
    agents: [...agents.values()],
    serverNow: answer.now,
    receivedAt,
    state: answer.state ?? (answer.reset ? null : (held?.state ?? null)),
    selfCompact: answer.selfCompact ?? null,
    autoAccepts: answer.autoAccepts ?? [],
    autoAcceptSwitches: answer.autoAcceptSwitches ?? [],
    refusals: answer.refusals ?? [],
    masterActions: answer.masterActions ?? [],
    sends: answer.sends ?? [],
  };
}

// --------------------------------------------------------------------- lines

/** A path as short as it stays clear: inside the session's folder, from there. */
export function tidyPath(path: string, cwd: string | null | undefined): string {
  if (cwd && path.startsWith(`${cwd.replace(/\/+$/, '')}/`))
    return path.slice(cwd.replace(/\/+$/, '').length + 1);
  const parts = path.split('/').filter(Boolean);
  return parts.length > 3 && path.startsWith('/') ? `…/${parts.slice(-3).join('/')}` : path;
}

/** An address without its scheme, as short as it stays clear. */
export function shortUrl(url: string): string {
  return url.replace(/^https?:\/\//, '').replace(/\/$/, '');
}

const PATH_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'Read', 'LS']);
/** Tools whose line says only what they did. */
const QUIET_TOOLS = new Set(['TodoWrite', 'TaskList', 'ToolSearch', 'ExitWorktree']);
/** Tools whose target is set as code: a command, a pattern, a schedule. */
const CODE_TOOLS = new Set(['Bash', 'Grep', 'Glob', 'Monitor', 'CronCreate']);

/** The server and tool of an MCP tool's name, as words: "chrome-devtools: take screenshot". */
export function mcpWords(name: string): string | null {
  const parts = name.split('__');
  if (parts.length < 3 || parts[0] !== 'mcp') return null;
  const server = parts
    .slice(1, -1)
    .join(' ')
    .replace(/^plugin_[^_]+_/, '')
    .replace(/^claude_ai_/, '');
  const tool = (parts[parts.length - 1] ?? '').replace(/_/g, ' ');
  return `${server}: ${tool}`;
}

/** A browser step in words: "Opened example.com/cart", "Clicked “Pay now”", "Took a screenshot". */
export function stepWords(step: BrowserStep): string {
  const verb = STEP[step.action];
  switch (step.action) {
    case 'open':
      return step.url
        ? `${verb} ${shortUrl(step.url)}`
        : step.label
          ? `${verb} (${step.label})`
          : verb;
    case 'click':
    case 'type':
      return step.label ? `${verb} “${step.label}”` : `${verb} an element`;
    case 'key':
      return step.label ? `${verb} ${step.label}` : verb;
    case 'command':
      return step.label ? `${verb} ${step.label}` : verb;
    default:
      return verb;
  }
}

export interface CallLine {
  /** The first words: what it did. */
  verb: string;
  /** On what: the command, the file, the address, the search; null when nothing more is said. */
  what: string | null;
  /** In code type: a command, a path, a pattern. */
  code: boolean;
}

/** One readable line for a call (never its raw input). */
export function callLine(call: ToolCall, cwd?: string | null): CallLine {
  if (call.browser && call.browser.action !== 'command') {
    return { verb: stepWords(call.browser), what: null, code: false };
  }
  const verb = (VERB as Record<string, string>)[call.name];
  const target = call.target;
  if (verb) {
    if (QUIET_TOOLS.has(call.name)) return { verb, what: null, code: false };
    if (target && PATH_TOOLS.has(call.name))
      return { verb, what: tidyPath(target, cwd), code: true };
    if (call.name === 'WebFetch' && target) return { verb, what: shortUrl(target), code: false };
    const code = CODE_TOOLS.has(call.name);
    return { verb, what: target, code };
  }
  const mcp = mcpWords(call.name);
  if (mcp) return { verb: mcp, what: null, code: false };
  return { verb: call.name, what: target, code: false };
}

/** How long a call took, or has run so far: "0.4 s", "12 s", "3 min 05 s", "1 h 02 min". */
export function took(call: ToolCall, now: number): string | null {
  if (call.at === null) return null;
  const end = call.state === 'running' ? now : call.endAt;
  if (end === null) return null;
  const ms = Math.max(0, end - call.at);
  if (ms < 1000) return `${(ms / 1000).toFixed(1)} s`;
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
  return `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')} min`;
}

// ---------------------------------------------------------------------- tree

export interface CallNode {
  /** The session's own call; null for a subagent whose Agent call is not held. */
  call: ToolCall | null;
  /** For an Agent call (or a subagent alone): the subagent. */
  agent: CallAgent | null;
  /** The subagent's calls, newest first. */
  children: ToolCall[];
  /** The newest time in the node, to order the list. */
  at: number;
}

/**
 * The calls as the panel lists them, newest first: the session's own, and each subagent's calls
 * under the Agent call that started it (by its meta or by the Agent call's result). A subagent
 * whose Agent call is not held (left out, or a teammate) gets a node of its own.
 */
export function callTree(calls: readonly ToolCall[], agents: readonly CallAgent[]): CallNode[] {
  const agentById = new Map(agents.map((a) => [a.id, a]));
  const own = calls.filter((c) => c.agent === null);
  const ownById = new Map(own.map((c) => [c.id, c]));
  const nodes = new Map<string, CallNode>();
  for (const call of own) {
    nodes.set(call.id, { call, agent: null, children: [], at: call.at ?? 0 });
  }
  // The Agent call of each subagent: its meta's parent, else the call naming it as its child.
  const parentOf = new Map<string, string>();
  for (const agent of agents)
    if (agent.parent && ownById.has(agent.parent)) parentOf.set(agent.id, agent.parent);
  for (const call of own)
    if (call.child && !parentOf.has(call.child)) parentOf.set(call.child, call.id);
  for (const [agentId, callId] of parentOf) {
    const node = nodes.get(callId);
    if (node)
      node.agent = agentById.get(agentId) ?? {
        id: agentId,
        parent: callId,
        description: null,
        type: null,
      };
  }
  for (const call of calls) {
    if (call.agent === null) continue;
    const parent = parentOf.get(call.agent);
    let node = parent ? nodes.get(parent) : undefined;
    if (!node) {
      const key = `agent:${call.agent}`;
      node = nodes.get(key);
      if (!node) {
        node = {
          call: null,
          agent: agentById.get(call.agent) ?? {
            id: call.agent,
            parent: null,
            description: null,
            type: null,
          },
          children: [],
          at: 0,
        };
        nodes.set(key, node);
      }
    }
    node.children.push(call);
    node.at = Math.max(node.at, call.at ?? 0);
  }
  for (const node of nodes.values()) node.children.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  // A node's place is its own call's time; a subagent alone sits at its newest call.
  return [...nodes.values()].sort((a, b) => (b.call?.at ?? b.at) - (a.call?.at ?? a.at));
}

// ------------------------------------------------------------------- browser

export interface BrowserView {
  /** Addresses opened, newest first, each once. */
  pages: { url: string; at: number | null }[];
  /** Newest first. */
  steps: { id: string; at: number | null; words: string; call: ToolCall }[];
  /** Images browser calls brought back, and screenshots the session read, newest first. */
  captures: { callId: string; n: number; at: number | null; label: string }[];
}

const IMAGE_FILE = /\.(?:png|jpe?g|gif|webp)$/i;

export function browserView(calls: readonly ToolCall[], cwd?: string | null): BrowserView {
  const newest = [...calls].sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  const pages: BrowserView['pages'] = [];
  const seen = new Set<string>();
  const steps: BrowserView['steps'] = [];
  const captures: BrowserView['captures'] = [];
  for (const call of newest) {
    const step = call.browser;
    if (step) {
      // A command says what it is for in its own description, when it has one.
      const words = step.action === 'command' && call.note ? call.note : stepWords(step);
      steps.push({ id: call.id, at: call.at, words, call });
      if (step.url && !seen.has(step.url)) {
        seen.add(step.url);
        pages.push({ url: step.url, at: call.at });
      }
    }
    const readImage = call.name === 'Read' && call.target !== null && IMAGE_FILE.test(call.target);
    if (call.images > 0 && (step || readImage)) {
      const label =
        readImage && call.target ? tidyPath(call.target, cwd) : step ? stepWords(step) : call.name;
      for (let n = 0; n < call.images; n++)
        captures.push({ callId: call.id, n, at: call.at, label });
    }
  }
  return { pages, steps, captures };
}
