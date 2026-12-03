// The contract between the server and the UI. Types only: nothing here runs.

export const ITEM_KINDS = [
  'video',
  'image',
  'diagram',
  'pdf',
  'html',
  'text',
  'file',
  'link',
  'note',
] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

export type SessionStatus = 'busy' | 'waiting' | 'idle' | 'ended';

export interface Chapter {
  /** Seconds from the start of the video. */
  t: number;
  label: string;
}

export interface ItemMeta {
  duration?: number | null;
  chapters?: Chapter[];
  crop?: { x: number; y: number; w: number; h: number } | null;
  viewport?: { width: number; height: number } | null;
  url?: string | null;
  browser?: string | null;
  source?: string | null;
}

export interface Item {
  id: number;
  sessionId: string;
  kind: ItemKind;
  title: string | null;
  caption: string | null;
  /** Heading the item is grouped under on the session page, e.g. "Before". */
  section: string | null;
  objectKey: string | null;
  posterKey: string | null;
  /** A small JPEG of an image, for grids and board covers. */
  thumbKey: string | null;
  url: string | null;
  body: string | null;
  meta: ItemMeta;
  size: number | null;
  width: number | null;
  height: number | null;
  createdAt: number;
}

export interface Session {
  id: string;
  name: string | null;
  cwd: string | null;
  project: string | null;
  ticket: string | null;
  status: SessionStatus;
  waitingFor: string | null;
  host: string | null;
  branch: string | null;
  prUrl: string | null;
  summary: string | null;
  startedAt: number | null;
  updatedAt: number | null;
  endedAt: number | null;
  archived: boolean;
}

export interface SessionCard extends Session {
  counts: Partial<Record<ItemKind, number>>;
  lastItemAt: number;
  /** Up to four image keys (thumbnails or video posters), newest first. */
  covers: string[];
  /**
   * What the session's transcript shows, for cards whose session published
   * little. Null until the transcript has been read (see ActivityResponse).
   * Always sent by the server; optional only so older fixtures still compile.
   */
  activity?: ActivityBrief | null;
}

/**
 * Derived from the session's Claude Code transcript, never set by a person or
 * an agent. Each field is a fallback for the card: show the session's own
 * value when it has one (summary, prUrl), and this when it has none.
 */
export interface ActivityBrief {
  /** The first prompt a person typed, on one line, at most 240 characters. Fallback for `summary`. */
  firstPrompt: string | null;
  /** The pull request the session created, when it created exactly one. Fallback for `prUrl`. */
  prUrl: string | null;
  /** The newest git branch the session worked on. Fallback for `branch`. */
  branch: string | null;
  /** Prompts a person typed (queued ones included). */
  prompts: number;
  commits: number;
  /** Files the session or its subagents created or edited. */
  files: number;
  /** When the session last said something substantial. */
  lastMessageAt: number | null;
}

// ----------------------------------------------------------------- activity
//
// GET /api/sessions/:id/activity answers ActivityResponse. Everything in it is
// extracted from the transcript (nothing is generated), with obvious secrets
// redacted and long text clipped. The first request starts reading the
// transcript and answers with what is stored so far; while `state` is
// 'indexing' the server sends a `change` event on /api/events as more is
// stored (at most about once a second), so reload on `change` as for the board.

export type ActivityState = 'ready' | 'indexing' | 'missing';

export interface ActivityResponse {
  sessionId: string;
  /** 'missing': no transcript on this machine. 'indexing': still reading. */
  state: ActivityState;
  /** Transcript bytes read so far and in total, subagents included. */
  progress: { bytesRead: number; bytesTotal: number };
  /** Null until anything has been read. */
  facts: ActivityFacts | null;
  /** Most edited first, at most 200; `filesTotal` counts them all. */
  files: FileTouch[];
  filesTotal: number;
  /** Oldest first. */
  commits: CommitInfo[];
  /** Created by the session first, then referenced ones by first mention. */
  pullRequests: PullRequestInfo[];
  /** In the order the session first used them. */
  branches: BranchInfo[];
  /** Most mentioned first, at most 30. */
  tickets: TicketRef[];
  /** URLs from prompts and replies (not tool output), most mentioned first, at most 40. */
  links: LinkRef[];
  /** Test, build and check runs, oldest first. */
  checks: CheckRun[];
  /**
   * What happened, oldest first: prompts, commits, pull requests, checks,
   * subagents, idle gaps and the items published to Vitrine. A long timeline
   * keeps its first 100 and last 300 entries; `timelineOmitted` counts the rest.
   */
  timeline: TimelineEntry[];
  timelineOmitted: number;
  now: number;
}

export interface ActivityFacts {
  /** The first prompt a person typed, line breaks kept, at most 2000 characters. */
  firstPrompt: string | null;
  firstPromptAt: number | null;
  /** Prompts a person typed, including ones queued while the agent was busy. */
  prompts: number;
  /**
   * The session's last substantial reply (200+ characters, falling back to the
   * last reply of any length): the report its owner reads. Markdown, at most
   * 6000 characters.
   */
  lastMessage: string | null;
  lastMessageAt: number | null;
  /** Claude Code's own latest recap of where things stand, when it wrote one. */
  recap: string | null;
  recapAt: number | null;
  /** First and last moment in the transcript. */
  startedAt: number | null;
  endedAt: number | null;
  /** Time with no gap over 10 minutes between events. */
  activeMs: number;
  /** Time the agent spent working on its turns, as Claude Code measured it. */
  workMs: number;
  /** The model behind most replies. */
  model: string | null;
  /** Replies per model. */
  models: Record<string, number>;
  /** Tool calls per tool name (MCP tools keep their full mcp__ names), subagents included. */
  tools: Record<string, number>;
  toolCalls: number;
  /** Subagents started (Agent tool calls). */
  subagents: number;
  /** The folder the session worked in. */
  cwd: string | null;
}

export interface FileTouch {
  /** Relative to the session's folder; ~/... or absolute outside it. */
  path: string;
  /** Edit and Write calls on it. */
  edits: number;
  /** The session created the file (rather than only editing it). */
  created: boolean;
  lastAt: number | null;
}

export interface CommitInfo {
  at: number;
  /** Short or full hash when git printed one. */
  sha: string | null;
  subject: string | null;
  branch: string | null;
  bySubagent: boolean;
}

export interface PullRequestInfo {
  url: string;
  repo: string | null;
  number: number | null;
  title: string | null;
  /** True when this session ran `gh pr create` for it; false when only mentioned. */
  created: boolean;
  at: number | null;
}

export interface BranchInfo {
  name: string;
  firstAt: number | null;
}

export interface TicketRef {
  /** e.g. ABC-123. Look-alikes such as UTF-8 are left out; others may slip in. */
  key: string;
  mentions: number;
  firstAt: number | null;
}

export interface LinkRef {
  url: string;
  mentions: number;
  firstAt: number | null;
}

export type CheckKind = 'test' | 'build' | 'check';
/** 'unknown' when the output did not make it plain (no summary, run in background). */
export type CheckStatus = 'passed' | 'failed' | 'unknown';

export interface CheckRun {
  at: number;
  /** When the last of `runs` ran. */
  lastAt: number;
  kind: CheckKind;
  /** The command, e.g. "bun test tests/store.test.ts". */
  command: string;
  /** Status of the last run. */
  status: CheckStatus;
  passed: number | null;
  failed: number | null;
  /** The same command run again with nothing else in between folds into one entry. */
  runs: number;
  bySubagent: boolean;
}

export type TimelineKind =
  | 'prompt'
  | 'commit'
  | 'pr'
  | 'test'
  | 'build'
  | 'check'
  | 'subagent'
  | 'idle'
  | 'item';

export interface TimelineEntry {
  at: number;
  kind: TimelineKind;
  /**
   * prompt: an excerpt (280 chars); commit: its subject; pr: its title;
   * test/build/check: the command; subagent: its task; item: the item's title;
   * idle: null.
   */
  text: string | null;
  /** commit: hash; pr: URL; item: the item's id (as a string); otherwise null. */
  ref: string | null;
  /** test/build/check only. */
  status: CheckStatus | null;
  /** test/build/check: runs folded into this entry; 1 otherwise. */
  runs: number;
  /** idle: how long nothing happened. */
  durationMs: number | null;
  /** Done by a subagent rather than the session itself. */
  bySubagent: boolean;
  /** item: its kind. */
  itemKind: ItemKind | null;
}

export interface BoardResponse {
  host: string;
  now: number;
  sessions: SessionCard[];
}

export interface SessionResponse {
  session: Session;
  items: Item[];
  now: number;
}

export interface SessionPatch {
  archived?: boolean;
  summary?: string;
  ticket?: string;
  prUrl?: string;
  name?: string;
}

export interface ItemPatch {
  title?: string;
  caption?: string;
  section?: string | null;
}
