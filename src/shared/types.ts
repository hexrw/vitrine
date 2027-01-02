// The contract between the server and the UI. Types only: nothing here runs.
import type { MapPlaces } from './map-layout.ts';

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
  /** Every width of one `vitrine shot --widths`, on each of its shots; which one it is: `viewport`. */
  widths?: number[];
  /** A recording's subtitle band: its height in pixels, above the page (the video is that much taller). */
  band?: number | null;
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
  /**
   * The thumbnail's own size in pixels (`thumbKey`), so a grid can reserve
   * its space; null when there is no thumbnail or its size is unknown.
   * Always sent; optional only so older fixtures compile.
   */
  thumbWidth?: number | null;
  thumbHeight?: number | null;
}

/**
 * The data of a `change` event on GET /api/events. `sessions` names the
 * sessions whose card or page changed (the writes of the burst it folds, or
 * the sessions linked to pull requests and work items the provider sync
 * changed); null means anything may have changed (a write by another process,
 * a setting, the trash emptied). A session page may skip an event whose list
 * leaves its session out; the board, lists and other pages reload on every
 * event. Clients that only read `at` keep working.
 */
export interface ChangeEvent {
  at: number;
  sessions?: string[] | null;
  /**
   * The kinds of answers (query keys, `slot` for the heavy slot) that alone changed: a page asks
   * those again and nothing else. Sent with `sessions: null`, which a page older than this field
   * reads as anything. Absent otherwise and from older servers.
   */
  only?: string[];
}

/**
 * Data of a `missed` event, sent once as a stream (`GET /api/events`) opens shortly after a change:
 * how long ago the last one was, in milliseconds. A page that began before it may hold answers from
 * before that change, and asks again; a younger one does not. Absent from older servers.
 */
export interface MissedEvent {
  ago: number;
}

export interface Session {
  id: string;
  /** Claude Code's title for the session. */
  name: string | null;
  /**
   * The title given to it: where Vitrine runs it (Rename, New session's title), else by the owner
   * with Rename on its page; every page names it by this before `name`
   * (src/shared/session-title.ts). Absent from older servers.
   */
  givenTitle?: string | null;
  cwd: string | null;
  project: string | null;
  ticket: string | null;
  status: SessionStatus;
  waitingFor: string | null;
  host: string | null;
  branch: string | null;
  prUrl: string | null;
  summary: string | null;
  /**
   * When the session began: the earliest moment known for it (the first line
   * of its transcript, else the first time Vitrine saw it). A resume does not
   * move it; `processStartedAt` is when the running process started.
   */
  startedAt: number | null;
  updatedAt: number | null;
  endedAt: number | null;
  archived: boolean;
  /** When it was archived and why; null when it is not, or was archived before these were kept. */
  archivedAt?: number | null;
  archivedWhy?: ArchivedWhy | null;
  /** The session whose command archived it (`owner` in archivedWhy); absent when none did. */
  archivedFrom?: SessionSender | null;
  // The fields below are always sent by the server; they are optional only so
  // fixtures written before them still compile.
  /** The project the session ran in (see ProjectRef); `project` is its name. */
  projectId?: string | null;
  /** Pinned by the owner. The server does not reorder pinned cards: the UI floats them. */
  pinned?: boolean;
  pinnedAt?: number | null;
  /** When the owner last opened the session's page (POST /api/sessions/:id/viewed). */
  viewedAt?: number | null;
  /** The item the owner chose as the card's picture (PATCH coverItemId); null: automatic. */
  coverItemId?: number | null;
  /**
   * What kind of work this is: an open vocabulary, usually one of TASK_TYPES.
   * Null with `taskTypeBy` set means whoever set it decided the session needs
   * no type and is to be left alone (no goal, criteria or nudges). Null with
   * `taskTypeBy` null means nobody has classified it yet.
   */
  taskType?: string | null;
  /** Who set the task type. The owner's choice beats the agent's, the agent's a classifier's. */
  taskTypeBy?: TaskTypeSetter | null;
  taskTypeAt?: number | null;
  /**
   * When Claude Code last changed `status` (its own statusUpdatedAt). For a
   * waiting session: when it started waiting. Null for sessions seen only in
   * transcripts. Always sent; optional only so older fixtures compile.
   */
  statusAt?: number | null;
  /**
   * When the Claude Code process running the session now started: later than
   * `startedAt` after a resume. Null when no process runs it (or it was never
   * seen running). Always sent; optional only so older fixtures compile.
   */
  processStartedAt?: number | null;
  /** Its icon, when the session or the owner chose one; null or absent: the default shows. */
  icon?: IconChoice | null;
  /**
   * The main conversation's prompt cache, as its transcript records it; null when nothing says
   * (no request yet, caching off, a transcript not read since this was added). Sent on the board's
   * cards and the session page; absent from older servers.
   */
  cache?: CacheStatus | null;
  /**
   * Its heavy-use flag (HeavyMark): it, or one of its subagents, costs far more than usual. Null
   * when not flagged. Sent on the board's cards and the session page; absent from older servers.
   */
  heavy?: HeavyMark | null;
}

/**
 * How a cache's lifetime was found, most certain first. written: the last request's cache writes
 * say which lifetime they used; requested: the lifetime Claude Code asked for (its
 * promptCacheRequested), for a request whose writes do not say; carried: a request that only read
 * the cache keeps the lifetime its entry was written with, the last write's; default: the
 * transcript says nothing, so five minutes, the API's default; compacted: a compaction replaced
 * the conversation after the last request, so nothing cached is used again (`lifetimeMs` 0).
 */
export type CacheLifetimeFrom = 'written' | 'requested' | 'carried' | 'default' | 'compacted';

/**
 * A session's prompt cache (src/core/cache.ts). While it lives, the next prompt reads the cached
 * context cheaply; once it has expired, the next prompt pays for all of it again. Only the main
 * conversation's requests count: a subagent's requests keep a cache of their own. Times are
 * absolute (ms), so a page counts down without asking again. What the provider does is not
 * recorded: a cache it evicted early, or a lifetime changed since the last request, is not seen.
 */
export interface CacheStatus {
  /** When the cache was last refreshed: the start of the last request that read or wrote it. */
  refreshedAt: number;
  /** When it expires: refreshedAt plus its lifetime (the compaction's time once compacted). */
  expiresAt: number;
  /** 300000 (five minutes) or 3600000 (one hour); 0 when compacted. */
  lifetimeMs: number;
  lifetimeFrom: CacheLifetimeFrom;
  /**
   * The context it holds, in tokens: the last request's cache reads and writes (after a
   * compaction, the context's new size). What the next prompt pays for again once it has expired.
   */
  tokens: number;
}

/** Usual task types; any short lowercase word is accepted. */
export const TASK_TYPES = [
  'feature',
  'bugfix',
  'investigation',
  'review',
  'ops',
  'docs',
  'refactor',
  'chore',
] as const;

export type TaskTypeSetter = 'classifier' | 'agent' | 'owner';

export interface SessionCard extends Session {
  /** Items on the page (not in the trash) per kind. */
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
  // Always sent; optional only so older fixtures compile.
  /** The image key of the chosen cover (thumbnail or poster); null when none is chosen. */
  coverKey?: string | null;
  /** Items added since the owner last viewed the session (all of them when never viewed). */
  newItems?: number;
  /** Something new since the owner last looked: new items, or the transcript said something later. */
  unread?: boolean;
  /** The session's own ticket, when it has one (at most one). */
  workItems?: LinkedWorkItem[];
  /** The session's own pull request and those it opened. */
  pullRequests?: LinkedPullRequest[];
  /** Questions the session asked the owner that are still open. */
  openQuestions?: number;
  /** Action items the session left for the owner that are still open. Always sent; optional for old fixtures. */
  openActions?: number;
  /** What it asks the desktop app to do that waits for the owner's word. Absent from older servers. */
  systemAsks?: number;
  /** Answers to its questions kept for its next prompt (see AnswerDelivery). Absent from older servers. */
  answersWaiting?: number;
  /**
   * Claude Code's own task list, as done/total; null when the session keeps
   * none (most sessions). See PlanResponse. Always sent; optional for old fixtures.
   */
  progress?: PlanProgress | null;
  /**
   * What a waiting session needs from the owner, in one line; null unless
   * `status` is 'waiting'. The session page has the full request (DecisionsResponse.needs).
   */
  needs?: NeedsBrief | null;
  /**
   * The decisions the owner made in the session: questions answered, plans
   * and permission prompts approved or rejected, and interrupts (pending and
   * unanswered ones not counted), with when the latest was made. The session
   * page lists them (DecisionsResponse). Always sent; optional for old fixtures.
   */
  decisions?: DecisionCount;
  /**
   * How the session's work was confirmed, for the card's small state and the "Waiting for your
   * check" group; null when there is nothing to say (no checks, or a session that started
   * before checks said how they were confirmed). Optional: older servers do not send it.
   */
  checks?: CheckBrief | null;
  /**
   * What the Inbox holds about the session and the owner has not read (InboxNotification): how
   * many, and whether one is a warning; null when nothing. Optional: older servers do not send it.
   */
  inbox?: SessionInboxMark | null;
  /** It is long-living (docs/long-living.md). Absent: short-living, or an older server. */
  long?: true;
}

/**
 * The state of a session's checks. verified: a passing check that ran or was seen; read: its
 * passing checks only read the code; checked: the owner said it looks right (with `recorded`,
 * only the session says so, and it still waits for them); wrong: the owner said it is not right.
 * The owner's word counts while no check is newer than it.
 */
export interface CheckBrief {
  state: 'verified' | 'read' | 'checked' | 'wrong';
  /** `checked` on the session's word alone: it reported that the owner checked it, who did not confirm it. */
  recorded?: boolean;
  /** Reported done (a summary, a goal met or a line for the owner to check) and not looked at yet. */
  waiting: boolean;
  /** Checks by how they were confirmed. */
  ran: number;
  seen: number;
  read: number;
  notChecked: number;
  /** When the newest check or the owner's word was recorded. */
  at: number;
}

export interface DecisionCount {
  count: number;
  /** When the latest was made; null when there are none. */
  lastAt: number | null;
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
  /**
   * Every pull request linked to the session: the same list as
   * SessionWork.pullRequests (see PullRequestCounts), created ones first, then
   * the others by first mention.
   */
  pullRequests: PullRequestInfo[];
  /** Counted from `pullRequests`. Always sent; optional only so older fixtures compile. */
  pullRequestCounts?: PullRequestCounts;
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
   * Pull requests: one 'pr' entry per pull request the session created
   * (PullRequestCounts.created), when it was first created.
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
  /** Working time, as UsageTime.workMs defines it. */
  workMs: number;
  /** Agent time, subagents included (UsageTime.agentMs). Always sent; optional for old fixtures. */
  agentMs?: number;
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

/**
 * A session's pull requests in three numbers, all counted from one list: the
 * pull requests linked to it in the work model (SessionWork.pullRequests, the
 * same as ActivityResponse.pullRequests), so they never disagree.
 */
export interface PullRequestCounts {
  /** Pull requests the session opened itself (`gh pr create`, a forge's create tool): link.created. */
  created: number;
  /**
   * Pull requests it did not open but is linked to: named in its transcript,
   * published as a link, or set as its own pull request (prUrl).
   */
  referenced: number;
  /** Distinct pull requests linked to it: created + referenced. */
  linked: number;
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

/** 'decision': something the owner decided in Claude Code (see HumanDecision). */
export type TimelineKind =
  | 'prompt'
  | 'commit'
  | 'pr'
  | 'test'
  | 'build'
  | 'check'
  | 'subagent'
  | 'idle'
  | 'item'
  | 'decision';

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
  /**
   * decision only (null otherwise): which kind and how it ended. `text` is the
   * decision's one line, `ref` its id (HumanDecision.id, as a string), `at` when
   * it was decided (when it was asked, while pending). Always sent; optional for old fixtures.
   */
  decision?: { kind: DecisionKind; outcome: DecisionOutcome } | null;
}

// ------------------------------------------------------------ native state
//
// Read from what Claude Code and git already record, never entered by an
// agent: the session's task list, what it waits on, the owner's decisions,
// its reports, token usage and code changes. Session endpoints answer 404 for
// an unknown session and otherwise always 200; `state` says how far the
// transcript has been read, as in ActivityResponse ('indexing': reload on the
// `change` event; 'missing': no transcript on this machine, so lists are empty).
//
//   GET /api/sessions/:id/plan                     -> PlanResponse
//   GET /api/sessions/:id/decisions                -> DecisionsResponse
//   GET /api/sessions/:id/report                   -> ReportResponse
//   GET /api/sessions/:id/usage                    -> SessionUsageResponse
//   GET /api/sessions/:id/diff                     -> DiffResponse
//   GET /api/sessions/:id/diff/file?path=P[&uncommitted=1][&repository=R] -> FileDiffResponse (400 without path)
//     both take &since=REVIEW: only what changed since that review was written ("comments on changes" below)
//   GET /api/usage?from=YYYY-MM-DD&to=YYYY-MM-DD&by=day|project|workItem[&limit=N][&offset=M] -> UsageRollupResponse
//   GET /api/usage/history?from=YYYY-MM-DD&to=YYYY-MM-DD -> UsageHistoryResponse (at most 400 days)
//   GET /api/sessions/:id/spend                    -> SessionSpendResponse (removed: true for a session
//                                                     removed for good; 404 for one never known)
//   GET /api/usage/limits[?refresh=1]              -> PlanLimitsResponse
//   GET /api/days?from=YYYY-MM-DD&to=YYYY-MM-DD    -> DaysResponse
//   GET /api/search?q=TEXT[&kind=K][&limit=N]      -> SearchResponse
//
// Days are the server's local calendar days, written YYYY-MM-DD. A range
// defaults to today, `to` defaults to `from`, and at most 31 days are
// answered (400 for a malformed date or a longer range).

// ------------------------------------------------------------------ plan

/** Claude Code's own words: TaskUpdate's and TodoWrite's statuses. */
export type PlanTaskState = 'pending' | 'in_progress' | 'completed';

export interface PlanTask {
  /** Claude Code's task id ("1", "2"...); a TodoWrite item's position. */
  id: string;
  subject: string;
  /** What Claude shows while the task runs ("Fixing the cart"), when it gave one. */
  activeForm: string | null;
  /** At most 400 characters, redacted. */
  description: string | null;
  state: PlanTaskState;
  /** 1-based order on the list (creation order). */
  position: number;
  createdAt: number | null;
  /** When `state` last changed. */
  changedAt: number | null;
  /** First time it went in_progress. */
  startedAt: number | null;
  completedAt: number | null;
}

export interface PlanProgress {
  /** Tasks completed. */
  done: number;
  total: number;
}

/**
 * Where the list came from. 'tasks': TaskCreate/TaskUpdate/TaskList calls in
 * the transcript; 'todos': TodoWrite calls (older Claude Code); 'disk': Claude
 * Code's live task folder (~/.claude/tasks), used for a running session whose
 * transcript shows no list (teammates can add to a shared list).
 */
export type PlanSource = 'tasks' | 'todos' | 'disk';

export interface PlanResponse {
  sessionId: string;
  state: ActivityState;
  /** In order. Empty when the session kept no task list, which is most sessions. */
  tasks: PlanTask[];
  /** Null when `tasks` is empty. */
  progress: PlanProgress | null;
  source: PlanSource | null;
  now: number;
}

// ------------------------------------------------- needs you and decisions

/**
 * question: an AskUserQuestion dialog; plan: a plan awaiting approval
 * (ExitPlanMode); permission: a tool call awaiting the owner's permission (or
 * a sandboxed command asking for network access); input: other input Claude
 * Code waits for; dialog: some other Claude Code dialog is open.
 */
export type NeedsKind = 'question' | 'plan' | 'permission' | 'input' | 'dialog';

/** The card's line. `text` is at most 160 characters. */
export interface NeedsBrief {
  kind: NeedsKind;
  text: string;
  /** When the session started waiting; null when unknown. */
  since: number | null;
}

export interface QuestionOption {
  label: string;
  description: string | null;
}

export interface AskedQuestion {
  /** At most 500 characters. */
  question: string;
  /** Claude's short chip label ("Auth method"). */
  header: string | null;
  multiSelect: boolean;
  /** Labels at most 120 characters, descriptions 300. Option previews are left out. */
  options: QuestionOption[];
  /**
   * The answer as Claude Code recorded it: an option's label (labels joined by
   * ", " for several), or the owner's own words. "(notes only)" when the owner
   * picked nothing and wrote a note. Null while unanswered.
   */
  answer: string | null;
  /** A note the owner added to the answer, when Claude Code recorded one. */
  notes: string | null;
}

/**
 * The concrete request comes from the tool call the transcript shows without
 * a result: an AskUserQuestion's questions, an ExitPlanMode's plan, the tool
 * a permission prompt is about. Some dialogs never reach the transcript (a
 * review's findings picker, an MCP form): then only Claude Code's status says
 * the session waits, and `kind` is 'input' (or 'permission', 'dialog') with a
 * generic `text`, null `tool` and empty `questions`.
 */
export interface NeedsYou extends NeedsBrief {
  /** Claude Code's own words for what it waits on: "permission prompt", "input needed", "dialog open"... */
  waitingFor: string | null;
  /** question: every question of the dialog, unanswered. */
  questions: AskedQuestion[];
  /** plan: the plan as Markdown, at most 8000 characters. */
  plan: string | null;
  /** permission (and question/plan): the tool waiting, e.g. "Bash", "mcp__github__merge_pull_request". */
  tool: string | null;
  /** permission: what it wants to do, e.g. the command or the file, at most 300 characters. */
  action: string | null;
}

/**
 * question: the owner answered (or dismissed) an AskUserQuestion dialog;
 * plan: approved or rejected a plan; permission: allowed or refused a tool
 * call at a permission prompt (calls allowed by settings or auto mode are not
 * decisions and are left out); interrupt: stopped the agent mid-turn, with
 * what they typed next when they typed within 10 minutes.
 */
export type DecisionKind = 'question' | 'plan' | 'permission' | 'interrupt';

/**
 * answered: a question got its answers. approved/rejected: a plan or a
 * permission (a dismissed question is 'rejected' too). interrupted: the owner
 * stopped the session (also a question or plan cut short that way).
 * pending: asked and still open. unanswered: asked, but the session ended or
 * moved on without an answer.
 */
export type DecisionOutcome =
  | 'answered'
  | 'approved'
  | 'rejected'
  | 'interrupted'
  | 'pending'
  | 'unanswered';

export interface HumanDecision {
  id: number;
  kind: DecisionKind;
  outcome: DecisionOutcome;
  /** When Claude asked (null for an interrupt). */
  askedAt: number | null;
  /** When the owner decided; null while pending or unanswered. */
  at: number | null;
  /** One line, at most 300 characters: the question(s), the plan's title, the action, or (interrupt) null. */
  text: string | null;
  /** question: the dialog's questions with their answers. */
  questions: AskedQuestion[];
  /** plan: the plan as Markdown, at most 8000 characters. */
  plan: string | null;
  tool: string | null;
  /** permission: what the call wanted to do, at most 300 characters. */
  action: string | null;
  /**
   * What the owner wrote: the reason given with a rejection, a plan's change
   * request, or (interrupt) the prompt typed right after. At most 1000 characters.
   */
  feedback: string | null;
  /** Asked by a subagent rather than the session itself. */
  bySubagent: boolean;
}

export interface DecisionsResponse {
  sessionId: string;
  state: ActivityState;
  /** What the session waits on right now; null unless its status is 'waiting'. */
  needs: NeedsYou | null;
  /** Newest first (by `at`, else `askedAt`), at most 200. Questions keep their answers. */
  decisions: HumanDecision[];
  now: number;
}

// -------------------------------------------------------------- reports

/**
 * A report is the last substantial reply of an agent turn: the session's own
 * text (not a subagent's) of one message, at least 200 characters, Markdown,
 * redacted, at most 20000 characters. Short closing lines ("Done.") are not
 * reports, so a turn that ends with one keeps its last longer reply.
 */
export interface Report {
  at: number;
  /** When the turn began (its prompt); null when unknown. */
  turnAt: number | null;
  text: string;
  /** Cut at 20000 characters. */
  clipped: boolean;
}

export interface ReportResponse {
  sessionId: string;
  state: ActivityState;
  /** The newest report, the turn in progress included; null when there is none yet. */
  report: Report | null;
  /** Earlier turns' reports, newest first, at most 5. */
  previous: Report[];
  now: number;
}

// ---------------------------------------------------------------- usage

/**
 * Tokens from the `usage` Claude Code records with each reply (input_tokens,
 * output_tokens, cache_read_input_tokens, cache_creation_input_tokens),
 * counted once per reply, subagents included. `input` excludes cache reads
 * and writes. No prices: Claude Code's own cost figures are not kept
 * reliably in transcripts, and Vitrine keeps no price table.
 */
export interface TokenCounts {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface UsageTotals extends TokenCounts {
  /** Replies (API responses) counted. */
  replies: number;
}

export interface ModelUsage extends UsageTotals {
  model: string;
}

export interface UsageTime {
  /**
   * Working time: how long Claude was busy for the person in the session's
   * own transcript, from each prompt or tool result to the reply or result
   * that followed. Time waiting for the person (a new prompt, a question, a
   * plan or a permission prompt, call to result) does not count, and
   * subagents running in parallel never multiply it, so it never exceeds the
   * wall-clock span it lies in. Each stretch counts on the day it falls in.
   */
  workMs: number;
  /**
   * Agent time: working time measured the same way in the session's own
   * transcript and each subagent's, added up, so parallel subagents add to it.
   * Always sent; optional only so older fixtures compile.
   */
  agentMs?: number;
  /** Time with no gap over 10 minutes between events, the owner's reading and typing included. */
  activeMs: number;
  /** Agent turns Claude Code measured. */
  turns: number;
  /** Prompts the owner typed. */
  prompts: number;
}

export interface UsageDay extends UsageTime {
  day: string;
  total: UsageTotals;
}

export interface SessionUsageResponse extends UsageTime {
  sessionId: string;
  state: ActivityState;
  total: UsageTotals;
  /** The part of `total` spent by subagents. */
  bySubagents: UsageTotals;
  /** Most output first. */
  models: ModelUsage[];
  /** Oldest first, only days with activity. */
  days: UsageDay[];
  now: number;
}

/**
 * day: per calendar day; project: per project; workItem: per main work item.
 * By project and by work item each session counts in exactly one row, so the
 * rows add up to `total`: its project's, or (workItem) its main work item's,
 * the one its ticket names (SessionLink.main). Work items a session only
 * mentions get none of its usage. Sessions without a project, or without a
 * main work item, count in the unassigned row, key 'none'.
 */
export type UsageGroupBy = 'day' | 'project' | 'workItem';

export interface UsageRow extends UsageTime {
  /**
   * The day (YYYY-MM-DD), project id or work item id; 'none' for the
   * unassigned row (sessions without a project, or without a main work item);
   * 'total' for UsageRollupResponse.total and 'rest' for its `rest`.
   */
  key: string;
  /** The project's name or the work item's key; null for days and 'none'. */
  label: string | null;
  /** Sessions with activity in the range that count in this row. */
  sessions: number;
  total: UsageTotals;
  models: ModelUsage[];
}

/**
 * GET /api/usage takes limit (1-500) and offset (0 or more) besides from, to
 * and by: `rows` is then that page of the rows in their order, and `rest` adds
 * up every row left out, so rows plus rest still add up to `total`.
 */
export interface UsageRollupResponse {
  from: string;
  to: string;
  by: UsageGroupBy;
  /**
   * Days oldest first; projects and work items most output first. They add up
   * to `total` (by day, a session active on several days counts on each, so
   * only the time and tokens add up, not `sessions`).
   */
  rows: UsageRow[];
  total: UsageRow;
  now: number;
  // Always sent; optional only so older fixtures compile.
  /** Rows in all, before limit and offset. */
  rowsTotal?: number;
  /** The limit asked for; null when all rows are sent. */
  limit?: number | null;
  /** The offset applied (at most rowsTotal). */
  offset?: number;
  /** The rows left out by limit and offset, added up (key 'rest'); null when none was left out. */
  rest?: UsageRow | null;
}

// ---------------------------------------------------------- usage history
//
// What sessions and their subagents spent, from the usage history Vitrine keeps (docs/usage.md):
// tokens by kind with what they cost at list price, the Claude API's price per token. On a
// Claude subscription nobody pays that per token: every screen says "at list price".

/** Cost at list price in US dollars, by what it was paid for. */
export interface SpendCosts {
  input: number;
  output: number;
  cacheRead: number;
  /** Cache writes of both lifetimes. */
  cacheWrite: number;
  /** Of `cacheWrite`, the writes made after the cache had expired (the context written again). */
  cacheRewrite: number;
  webSearch: number;
}

/** What some sessions or subagents spent. */
export interface SpendTotals {
  /** Replies (API responses). */
  replies: number;
  /** Tokens: input (neither read from nor written to the cache), output, cache reads and writes. */
  input: number;
  output: number;
  cacheRead: number;
  /** Cache writes with a five-minute and a one-hour lifetime. */
  cacheWrite5m: number;
  cacheWrite1h: number;
  /** Of the cache writes, those made after the cache had expired. */
  cacheRewrite: number;
  /** Web searches. */
  webSearch: number;
  toolCalls: number;
  /**
   * Working time (UsageTime.workMs), of the session's own conversation and of each subagent
   * added up: parallel subagents add to it, as UsageTime.agentMs.
   */
  workMs: number;
  /** USD at list price of the tokens of models the price table knows. */
  cost: number;
  costs: SpendCosts;
  /** Tokens of models the price table does not know: counted above, not in `cost`. */
  unpriced: number;
}

/** One row of a split: a project, a model or a subagent kind. */
export interface SpendGroup {
  /**
   * The project id ('' for none), the model id, or the kind: '' for the sessions' own
   * conversations, else the subagent type ('subagent' when not known).
   */
  key: string;
  /** The project's name or the model's; null for '' and kinds. */
  label: string | null;
  total: SpendTotals;
  /** Sessions with spending in the range in this row; null for days before `sessionsFrom`. */
  sessions: number | null;
}

export interface SpendDay {
  day: string;
  total: SpendTotals;
  /** Of `total`, what subagents spent. */
  subagents: SpendTotals;
  sessions: number | null;
  /**
   * What the day went to in each split, most first, those that used nothing left out. In a range's
   * answer only; absent from an older server.
   */
  parts?: Record<'project' | 'model' | 'kind', SpendPart[]>;
}

/** A project's, a model's or a kind's part of a day; `key` as SpendGroup's. */
export interface SpendPart {
  key: string;
  /** USD at list price. */
  cost: number;
  /** Every token: input, output, cache reads and writes. */
  tokens: number;
}

/** What a heavy-use flag says about a session or one of its subagents (src/core/heavy.ts). */
export interface HeavyMark {
  /** Its cost so far over the usual cost: 4 reads "4x usual". */
  factor: number;
  /** The step it reached: 1, 2 or 3 (each a higher multiple of usual). */
  step: number;
  /** The subagent flagged; null when the session as a whole was. */
  agentId: string | null;
}

/** A session among the most expensive of a range. */
export interface TopSession {
  id: string;
  name: string | null;
  /** The title given where Vitrine runs it, named before `name` (src/shared/session-title.ts). */
  givenTitle?: string | null;
  cwd: string | null;
  ticket: string | null;
  projectId: string | null;
  project: string | null;
  startedAt: number | null;
  total: SpendTotals;
  /** Of `total`, what its subagents spent, and how many there were. */
  subagents: SpendTotals;
  agents: number;
  heavy: HeavyMark | null;
  /**
   * Removed for good (docs/sessions.md, "Removing for good"): its usage still counts, under the
   * project it was in; it has no page and no name left, so the page names it by its short id.
   */
  removed?: boolean;
}

/** A subagent among the most expensive of a range. */
export interface TopAgent {
  sessionId: string;
  agentId: string;
  /** Its subagent type ('subagent' when not known). */
  kind: string;
  /** What it was asked to do (its description) or its team name. */
  label: string | null;
  /** Its session's name, folder and ticket, to name it. */
  session: {
    name: string | null;
    /** The title given where Vitrine runs it, named before `name`. */
    givenTitle?: string | null;
    cwd: string | null;
    ticket: string | null;
    /** Its session was removed for good: named by its short id, with no link. */
    removed?: boolean;
  };
  total: SpendTotals;
}

export interface UsageHistoryResponse {
  from: string;
  to: string;
  total: SpendTotals;
  /** Sessions with spending in the range; null when part of it is before `sessionsFrom`. */
  sessions: number | null;
  /** The same for the period of as many days just before. */
  previous: { from: string; to: string; total: SpendTotals; sessions: number | null };
  /** Every day of the range with spending, oldest first. */
  days: SpendDay[];
  /** Most expensive first. */
  byProject: SpendGroup[];
  byModel: SpendGroup[];
  byKind: SpendGroup[];
  /** The ten most expensive sessions and subagents of the range. */
  topSessions: TopSession[];
  topAgents: TopAgent[];
  /**
   * The first day per-session rows are kept for (usageSessionKeepDays): before it only day
   * totals are left, so sessions, subagents and their counts leave those days out.
   */
  sessionsFrom: string;
  /** The price table: where it comes from and when it was last checked against it. */
  prices: { source: string; checked: string };
  now: number;
  /** No session has used anything yet, in any range (a new install); absent otherwise. */
  nothingYet?: boolean;
}

/** One subagent of a session and what it spent. */
export interface AgentSpend {
  agentId: string;
  kind: string;
  label: string | null;
  /** The Agent tool call that started it. */
  callId: string | null;
  startedAt: number | null;
  total: SpendTotals;
  heavy: HeavyMark | null;
}

/**
 * Why a session or subagent costs what it does, most telling first (src/core/heavy.ts). Each
 * kind carries its own figures:
 *   subagent  one subagent spent `share` of it (agentId, kind, label, cost)
 *   rewrite   `share` of it went on cache writes after the cache had expired (`tokens` written)
 *   context   its replies read a large context: `tokens` on average per reply
 *   loop      it kept working: `replies` replies and `toolCalls` tool calls over `workMs`
 *   output    `share` of it is output (`tokens`)
 *   model     `share` of it is `model` (a dear one)
 */
export interface SpendReason {
  kind: 'subagent' | 'rewrite' | 'context' | 'loop' | 'output' | 'model';
  /** Of the cost, 0 to 1, where it applies. */
  share?: number;
  tokens?: number;
  agentId?: string;
  agentKind?: string;
  label?: string | null;
  cost?: number;
  replies?: number;
  toolCalls?: number;
  workMs?: number;
  model?: string;
}

/** What the heavy-use rule compares a session with. */
export interface HeavyUsual {
  /** The usual cost of a session like it (USD at list price), the floor included. */
  cost: number;
  /** Its usual cost per working hour. */
  perHour: number | null;
  /** How many sessions that was worked out from, and of which kind: its project or all. */
  sessions: number;
  of: 'project' | 'all';
}

export interface SessionSpendResponse {
  sessionId: string;
  /** To name it: its name, folder, ticket and project. */
  session: {
    name: string | null;
    /** The title given where Vitrine runs it, named before `name`. */
    givenTitle?: string | null;
    cwd: string | null;
    ticket: string | null;
    project: string | null;
    startedAt: number | null;
  };
  total: SpendTotals;
  /** Its own conversation, and its subagents most expensive first. */
  main: SpendTotals;
  agents: AgentSpend[];
  byModel: SpendGroup[];
  days: SpendDay[];
  /** Why it costs what it does, most telling first. */
  reasons: SpendReason[];
  /** Its flag, when it was flagged; what it was compared with, when there is enough history. */
  heavy: HeavyMark | null;
  usual: HeavyUsual | null;
  /** The figures include what its transcripts hold beyond what the indexer has read. */
  fresh: boolean;
  /** Before this day its per-session rows are gone. */
  sessionsFrom: string;
  prices: { source: string; checked: string };
  now: number;
  /**
   * The session was removed for good (docs/sessions.md, "Removing for good"): its kept history is
   * all there is; it has no name, no page and nothing unread. The page says so in one line.
   */
  removed?: boolean;
}

// ---------------------------------------------------------------- plan limits
//
// How much of the Claude plan's limits is used and when each resets (docs/usage.md, "Plan
// limits"), as Claude Code's Agent SDK reports them (src/core/agent/limits.ts) on a run Vitrine
// makes anyway, or on one it opens only to ask.
//
//   GET /api/usage/limits[?refresh=1]  -> PlanLimitsResponse (refresh: the owner's click, at most
//                                         once per 5 minutes)
//   POST /api/usage/limits/forget {account} -> PlanLimitsResponse (this machine only; 409 for the
//                                         active account, 404 for one not known)

/** five-hour: the rolling 5-hour window; weekly: the 7-day one; weekly-model: one model's 7 days. */
export type PlanLimitKind = 'five-hour' | 'weekly' | 'weekly-model' | 'other';
export type PlanLimitSeverity = 'normal' | 'warning' | 'critical';

export interface PlanLimitWindow {
  /** The source's own name for it (five_hour, seven_day, model:Fable): one window per key. */
  key: string;
  kind: PlanLimitKind;
  /** The source's label where it gives one (a model's name), else its key in words. */
  label: string;
  /** Share of the window used, 0 to 100. */
  usedPercent: number;
  /** When the window resets, ms since the epoch; null when not given. */
  resetsAt: number | null;
  /** Only when the source says it (a rate-limit event's warning); null otherwise. */
  severity?: PlanLimitSeverity | null;
  /** When this window's figure was read, ms; a rate-limit event can be newer than the rest. */
  readAt?: number | null;
  /** What it comes to at this rate; absent from an older server, null where nothing can be said. */
  forecast?: PlanForecast | null;
}

/**
 * What a forecast says: spent (nothing is left), runs-out (before the reset, at `emptyAt`), lasts
 * (to the reset), early (too little of the window gone, or the last reading too old, to say).
 */
export type PlanForecastSays = 'spent' | 'runs-out' | 'lasts' | 'early';

/** A window at the rate it is used (src/shared/plan-forecast.ts; docs/usage.md, "The forecast"). */
export interface PlanForecast {
  /** The share of the window's time gone at its reading, 0 to 100: where an even use would stand. */
  even: number;
  /** The share used less that, in points: above 0 is ahead of an even pace. */
  ahead: number;
  says: PlanForecastSays;
  /** When it is spent at this rate, ms, for runs-out; null otherwise. */
  emptyAt: number | null;
}

/** Several accounts' windows of one kind taken together, one used after the other. */
export interface PlanTogether {
  kind: 'five-hour' | 'weekly';
  accounts: number;
  /** The mean of the shares used, 0 to 100, a window reset since counting as 0. */
  used: number;
  /** The mean of the points ahead of an even pace; null unless every account's is known. */
  ahead: number | null;
  says: PlanForecastSays;
  /** When all of them are spent at this rate, ms, for runs-out; null otherwise. */
  emptyAt: number | null;
  /** The first reset that gives any of it back, ms; null when none is known. */
  resetsAt: number | null;
}

export interface PlanLimits {
  /** When they were read, ms since the epoch. */
  readAt: number;
  /** The login's label (an email or an organization) when Claude Code gives one; never a secret. */
  account?: string | null;
  /** The plan's type (pro, max, team, enterprise) when given. */
  plan?: string | null;
  windows: PlanLimitWindow[];
  /** The login's key (src/shared/plan-accounts.ts: its e-mail in lower case); absent when unnamed. */
  accountKey?: string | null;
  /** The login's short label ("ad…@example.com", or its organization's name); absent when unnamed. */
  accountLabel?: string | null;
}

/** Where an account's reading came from: Claude Code's Agent SDK, or an account switcher's file. */
export type PlanLimitsSource = 'sdk' | 'file';

/** One account's last reading (docs/usage.md, "Several accounts"). */
export interface PlanLimitsAccount {
  /** Its key: the login's e-mail in lower case, `org:<name>`, or `unknown`; never a token. */
  key: string;
  /** Its short label ("ad…@example.com", or the organization's name); null for `unknown`. */
  label: string | null;
  /** The account Claude Code is logged in as, as of the last read that named one. */
  active: boolean;
  /** When this reading was taken, ms. */
  readAt: number;
  plan: string | null;
  /** Its windows; one whose reset has passed shows 0% (its resetsAt then lies in the past). */
  windows: PlanLimitWindow[];
  source: PlanLimitsSource;
}

/** How a subscription stands, in one word (src/shared/limit-state.ts; docs/usage.md, "The state"). */
export type LimitStateName = 'fine' | 'ahead' | 'nearly' | 'spent' | 'reset' | 'old' | 'never';

export interface LimitState {
  name: LimitStateName;
  /** The window that decides it, the worst one; null for `never`. */
  window: PlanLimitWindow | null;
  /** For `spent`: when it resets, ms; null otherwise, and when that is not known. */
  until: number | null;
}

/** Every subscription in a few figures. */
export interface LimitsOverview {
  /** Those with a reading and those known without one. */
  subscriptions: number;
  /** How many can be used now, and of how many the last reading does not say. */
  usable: number;
  unknown: number;
  /** The mean of the weekly shares used, 0 to 100, and of how many it is; null with none. */
  week: number | null;
  weeks: number;
  /** The next reset of a window with anything used, ms. */
  nextReset: number | null;
}

/** A subscription an account switcher knows and has no reading of. */
export interface PlanUnread {
  key: string;
  label: string | null;
}

/** The account switcher's file the other subscriptions come from. */
export interface PlanAccountsFrom {
  /** As the setting has it, or the known place, from `~`. */
  path: string;
  /** Found at a known place (planLimitsFindAccounts), not named by planLimitsAccountsFile. */
  found: boolean;
}

/**
 * Why the limits are not known: not-a-subscription (an API key, Bedrock, Vertex, a login without
 * the profile scope), no-login (Claude Code is not signed in), unavailable (the read failed or
 * the usage endpoint answered nothing), unsupported (this Claude Code SDK has no such method).
 */
export type PlanLimitsReason = 'not-a-subscription' | 'no-login' | 'unavailable' | 'unsupported';

export type PlanLimitsRead =
  | { ok: true; limits: PlanLimits }
  | { ok: false; reason: PlanLimitsReason; detail?: string | null };

export interface PlanLimitsResponse {
  /** The latest limits read, however old (`limits.readAt` says when); null before the first. */
  limits: PlanLimits | null;
  /**
   * Why the last read gave none: a PlanLimitsReason, `not-read` (nothing read yet) or `off` (the
   * planLimits setting is off). Null when the last read gave limits.
   */
  reason: PlanLimitsReason | 'not-read' | 'off' | null;
  /** When the last read was tried, ms; null before the first. */
  checkedAt: number | null;
  /** The earliest the next read may run (the owner's Read now included). */
  nextReadAt: number | null;
  /** planLimitsWarnAt: the percent from which a window counts as near its limit. */
  warnAt: number;
  now: number;
  /**
   * Every account's last reading, the active one first; `limits` above is the active one's. Absent
   * from an older server: then `limits` is the only account.
   */
  accounts?: PlanLimitsAccount[];
  /** Why the account switcher's file gave nothing; null when it is off, not there to find, or fine. */
  accountsFileProblem?: string | null;
  /** The file the other accounts are read from; null when none is; absent from an older server. */
  accountsFrom?: PlanAccountsFrom | null;
  /** The accounts that file knows and has no reading of. */
  unread?: PlanUnread[];
  /** When Claude Code last named the active account, ms: it may be logged in as another since. */
  activeReadAt?: number | null;
  /** With several accounts: their 5-hour windows and their weeks taken together; else empty. */
  together?: PlanTogether[];
  /** What holds back work that starts by itself now (src/core/plan-share.ts); null when nothing does. */
  held?: PlanHeld | null;
}

/**
 * Why work that starts by itself waits for the plan's limits (docs/scheduling.md, "The plan's share
 * kept for you"): `left` percent of the 5-hour window is the person's (`five-hour`), the week is
 * spent (`week-spent`), or the week is `ahead` points ahead of an even pace (`week-ahead`).
 */
export interface PlanHeld {
  why: 'plan-share';
  about: 'five-hour' | 'week-spent' | 'week-ahead';
  /** When it starts: the reset, or when an even pace has caught up; null when not known. */
  until: number | null;
  /** The share left of the window it is about, 0 to 100. */
  left: number;
  /** Points ahead of an even pace, for `week-ahead`; null otherwise. */
  ahead: number | null;
}

// ---------------------------------------------------------------- diffs

/**
 * other-host: the session ran on another machine. no-folder: the session
 * has no folder. no-repository: its folder and project checkout are gone or
 * not git. no-branch: its branch is gone and none of its commits are left.
 * git-failed: git refused or timed out.
 */
export type DiffUnavailable =
  | 'other-host'
  | 'no-folder'
  | 'no-repository'
  | 'no-branch'
  | 'git-failed';

export type DiffFileStatus =
  | 'added'
  | 'modified'
  | 'deleted'
  | 'renamed'
  | 'copied'
  | 'typechange'
  | 'untracked';

export interface DiffFile {
  /** Relative to the repository root. */
  path: string;
  /** renamed/copied: where it came from. */
  oldPath: string | null;
  status: DiffFileStatus;
  /** Lines; null for binary and untracked files. */
  added: number | null;
  removed: number | null;
  binary: boolean;
}

/**
 * A session's changes, per repository. The fields of DiffResponse itself are
 * one repository's, as they always were: the first in `repositories` with
 * changes (else the first). `repositories` lists every repository the session
 * worked in: its folder's first (when its folder is in one), then each other
 * it committed to (the folder each commit was made in, as the transcript
 * shows it) or edited files in. A commit counts in one of them only. In those
 * other repositories only the session's own commits count ('commits', or null
 * with no commit there), and changes not committed yet only to the files the
 * session edited.
 */
export interface DiffResponse extends DiffRepository {
  sessionId: string;
  /**
   * Every repository, as above; one entry for a session that worked in one.
   * Always sent; optional only so older fixtures compile.
   */
  repositories?: DiffRepository[];
  now: number;
}

export interface DiffRepository {
  state: 'ready' | 'unavailable';
  reason: DiffUnavailable | null;
  /**
   * branch: everything on the session's branch since it left its base.
   * commits: the branch is gone, merged into its base, or is the base itself,
   * so the commits the session made (as the transcript shows them), each
   * against its parent and added up: nobody else's commits in between. Only
   * those git still has count; a session that committed in another
   * repository than its folder's shows them under that repository. Null when
   * unavailable, and for another repository the session only edited files in.
   */
  source: 'branch' | 'commits' | null;
  /** The repository folder, ~/... when under home. */
  repository: string | null;
  branch: string | null;
  /** The base it is compared with, e.g. "origin/staging"; null in 'commits' mode. */
  base: string | null;
  /** branch: where it left the base; null in 'commits' mode. */
  baseSha: string | null;
  /** branch: its tip; commits: the session's newest commit. */
  headSha: string | null;
  /** Commits on the branch past its base, or the session's own commits found. */
  commits: number;
  /** Committed changes, by path; at most 1000 (`filesTotal` counts them all). */
  files: DiffFile[];
  filesTotal: number;
  added: number;
  removed: number;
  /**
   * Changes not committed yet (untracked files included) in the session's
   * folder, when it still has the branch checked out; empty otherwise. In
   * another repository: to the files the session edited there.
   */
  uncommitted: DiffFile[];
  /**
   * With ?since: `files` is what changed in this repository since the review,
   * committed or not, and `uncommitted` is empty. Absent for a repository the
   * review did not see: its entry is all of its changes. `tree`: what it holds
   * now, in one hash, which a change of any file changes.
   */
  since?: { at: number; leftOut: number; tree?: string };
}

export interface FileDiffResponse {
  sessionId: string;
  path: string;
  state: 'ready' | 'unavailable';
  /**
   * 'not-in-diff' when the path is not one of the diff's files, or `repository`
   * is not one of its repositories (nothing else can be read). Without
   * `repository`, the file is looked up in the repository DiffResponse shows on
   * its own; with it (exactly as DiffRepository.repository names it), there.
   */
  reason: DiffUnavailable | 'not-in-diff' | null;
  binary: boolean;
  /**
   * Unified diff text (git's, renames detected); null for binary files and
   * when unavailable. In 'commits' mode it is each of the session's commits
   * touching the file in turn, each headed "commit <sha>" and its subject; an
   * untracked file is shown as added from nothing.
   */
  diff: string | null;
  /** Cut at 256 KB, on a line boundary. */
  truncated: boolean;
  now: number;
}

// ------------------------------------------------- comments on changes
//
// The owner's comments on what a session changed (docs/reviews.md). The owner's alone, a paired
// device's too; never a Claude Code session's or a linked computer's, read or written.
//
//   GET    /api/sessions/:id/review[?brief=1]          -> ReviewResponse (brief: every comment's
//          `since` is unknown, and git is not asked)
//   POST   /api/sessions/:id/review/comments           ReviewCommentRequest -> ReviewResponse
//   PATCH  /api/sessions/:id/review/comments/:comment  { text } -> ReviewResponse
//   DELETE /api/sessions/:id/review/comments/:comment  -> ReviewResponse
//   POST   /api/hosted-sessions/:id/review/send        { review } -> ReviewResponse
//          (the terminal token; 409 with the reason when it cannot be sent: the comments stay. A
//          review is sent once: asked again, the answer is the same)

/**
 * Which diff a comment was written on: the branch's committed changes, those not committed yet, one
 * of the session's own commits (`commit`), or what changed since the last review.
 */
export type ReviewPlace = 'committed' | 'uncommitted' | 'commit' | 'since';

/**
 * What became of a comment's lines: changed, something within three lines of them changed
 * (`beside`), the same, the file is gone, or git could not say. Of lines that had been removed,
 * `changed` means that they are back.
 */
export type ReviewSince = 'changed' | 'beside' | 'same' | 'gone' | 'unknown';

export interface ReviewComment {
  id: string;
  /** As DiffRepository.repository names it. */
  repository: string;
  path: string;
  place: ReviewPlace;
  sha: string | null;
  /** new: the lines as they are in that version; old: the ones it removed. */
  side: 'new' | 'old';
  /** Null: the whole file. */
  from: number | null;
  to: number | null;
  /** The lines as they were read. */
  lines: string;
  text: string;
  createdAt: number;
  since: ReviewSince;
  /** Where the first of them stands in the file now; null when they changed. */
  lineNow: number | null;
}

export interface Review {
  id: string;
  /** sending: being typed now, or cut off while it was. */
  state: 'draft' | 'sending' | 'sent';
  /** Why the last try to send it failed. */
  why: string | null;
  createdAt: number;
  sentAt: number | null;
  /** Whether "since this review" can be shown. */
  compares: boolean;
  comments: ReviewComment[];
}

export interface ReviewResponse {
  sessionId: string;
  /** The record of the session Vitrine runs, which a review is sent to; null when it runs elsewhere. */
  hostedId: string | null;
  /** Comments not sent yet; null when there are none. */
  draft: Review | null;
  /** The newest one sent. */
  last: Review | null;
  /** How many were sent before that one. */
  earlier: number;
  /** Why nothing can be sent to this session, in words; null when it can. */
  cannotSend: string | null;
  now: number;
}

export interface ReviewCommentRequest {
  /** As the diff names it; null: the repository the diff shows on its own. */
  repository: string | null;
  path: string;
  place: ReviewPlace;
  /** For `commit`. */
  sha?: string | null;
  /** For `since`: the review compared with. */
  since?: string | null;
  side: 'new' | 'old';
  /** Both null: the whole file. */
  from: number | null;
  to: number | null;
  /** The lines as the page shows them: found again when they have moved. */
  seen?: string;
  text: string;
}

// ------------------------------------------------------------------ days

export type MilestoneKind =
  | 'start'
  | 'prompt'
  | 'commit'
  | 'pr'
  | 'test'
  | 'build'
  | 'check'
  | 'decision'
  | 'item'
  | 'record';

export interface Milestone {
  at: number;
  sessionId: string;
  kind: MilestoneKind;
  /**
   * start: the first prompt (240 chars); prompt: an excerpt; commit: subject;
   * pr: title; test/build/check: the command; decision: its line; item: its
   * title; record: its text.
   */
  text: string | null;
  /** commit: hash; pr: URL; decision: its id; item: its id; record: its id. */
  ref: string | null;
  /** test/build/check only. */
  status: CheckStatus | null;
  /** item only. */
  itemKind: ItemKind | null;
  /** record only: its kind and, when this is its closing, the state it closed in. */
  recordKind: RecordKind | null;
  recordState: string | null;
  /** decision only. */
  decision: { kind: DecisionKind; outcome: DecisionOutcome } | null;
  /**
   * item only: the picture a list shows without loading the session: an
   * image's thumbnail (the image itself when it has none) or a video's
   * poster, as an object key (served at /files/<key>), with its size in
   * pixels when known; null for other items and other milestones. Always
   * sent; optional only so older fixtures compile.
   */
  thumb?: MilestoneThumb | null;
}

export interface MilestoneThumb {
  key: string;
  width: number | null;
  height: number | null;
}

export interface DaySession {
  sessionId: string;
  name: string | null;
  /** The title given where Vitrine runs it, named before `name` (src/shared/session-title.ts). */
  givenTitle?: string | null;
  projectId: string | null;
  project: string | null;
  status: SessionStatus;
  /** The session's first prompt, one line, 240 characters. */
  firstPrompt: string | null;
  /** First and last moment of the session that day. */
  firstAt: number | null;
  lastAt: number | null;
  /** That day only. */
  workMs: number;
  activeMs: number;
  /** Agent time that day (UsageTime.agentMs). Always sent; optional for old fixtures. */
  agentMs?: number;
  prompts: number;
  commits: number;
  items: number;
  tokens: TokenCounts;
}

export interface Day {
  day: string;
  /** Most work first. */
  sessions: DaySession[];
  /**
   * Oldest first, across projects. At most 400: past that, prompts other than
   * each session's first of the day are left out, then the newest; `omitted`
   * counts what was left out.
   */
  milestones: Milestone[];
  omitted: number;
  workMs: number;
  activeMs: number;
  /** Always sent; optional for old fixtures. */
  agentMs?: number;
}

export interface DaysResponse {
  from: string;
  to: string;
  /** Every day of the range, oldest first, empty days included. */
  days: Day[];
  now: number;
}

// ---------------------------------------------------------------- search

/**
 * Where a hit lives. session: its name, summary or ticket; prompt: its first
 * prompt; report: its final report; workItem: a work item's key and title;
 * item: an item's title and caption; note: a note's text; file: an attached
 * text file's contents (the first 64 KB); record: a work record.
 */
export type SearchKind =
  | 'session'
  | 'prompt'
  | 'report'
  | 'workItem'
  | 'item'
  | 'note'
  | 'file'
  | 'record';

export interface SearchHit {
  kind: SearchKind;
  /** The session it belongs to; null for a work item. */
  sessionId: string | null;
  itemId: number | null;
  recordId: string | null;
  /** A work record's kind, which its title does not say. Absent from an older server. */
  recordKind?: RecordKind | null;
  workItemId: string | null;
  /** A heading for the hit: the session's name, the item's title, a record's words, "PRJ-12 Title"... */
  title: string | null;
  /** Plain text around the match, at most about 200 characters. */
  snippet: string;
  /** [start, end) character ranges of `snippet` that matched. */
  highlights: [number, number][];
  /** Whether the match is in the title rather than the text. */
  inTitle: boolean;
  /** Higher is better; only comparable within one response. */
  score: number;
  /** When the thing was made or last changed. */
  at: number | null;
}

export interface SearchResponse {
  query: string;
  /** Best first, at most `limit` (default 30, at most 100). */
  hits: SearchHit[];
  /** 'fts5': ranked full-text search; 'like': plain substring search, unranked (no FTS5 in this SQLite). */
  engine: 'fts5' | 'like';
  now: number;
}

export interface BoardResponse {
  host: string;
  now: number;
  /**
   * Every session's card. With `?brief=1` (a phone's first request) without what its first screen
   * does not show: no pictures or counts, and most optional fields absent.
   */
  sessions: SessionCard[];
  /** Every project, to name and group cards by `projectId`. Always sent; optional for old fixtures. */
  projects?: ProjectRef[];
  /** The Inbox's unread count and its newest warnings, for the sidebar and the toasts. Optional. */
  inbox?: InboxSummary | null;
  /**
   * What To do lists beside the sessions' own items, for the count of what needs the owner.
   * Absent from older servers.
   */
  todo?: TodoCounts;
}

/** How many of each To do's open view holds (BoardResponse.todo). */
export interface TodoCounts {
  /** Reminders that came due and are not done. */
  reminders: number;
  /** TodoResponse.automation. */
  automation: number;
  /** Reviewer batches with changes to decide. */
  improvements: number;
  /** Items put off to a later time, which the sessions' own counts still hold. */
  later: number;
  /** Blockers that stand (TodoResponse.blockers). Absent from older servers. */
  blockers?: number;
}

export interface SessionResponse {
  session: Session;
  /** On the page, in the owner's order (not in the trash). */
  items: Item[];
  now: number;
  /** Project, work items, pull requests and work records. Always sent; optional for old fixtures. */
  work?: SessionWork;
  /** While its Claude session runs on this machine: where, when read (see LiveWhere). */
  liveWhere?: LiveWhere | null;
  /** Other sessions whose worktree changes the same files (docs/worktrees.md); null when none. */
  overlaps?: WorktreeOverlap[] | null;
  /**
   * Its project's sections that apply to it (it was told about them, or put something in them),
   * in the project's order, with what it filled; removed and turned-off ones only with content.
   */
  sections?: SessionSection[] | null;
  /**
   * The wake-ups its hosted session has pending (docs/scheduling.md), soonest first, for the
   * Scheduled block; absent from older servers and for a session Vitrine does not run.
   */
  wakeUps?: WakeUpView[];
  /** What the session asked for itself, once its turn ends (HostedSession.selfControl). */
  selfControl?: SelfControlView | null;
  /**
   * Carrying on after the Mac slept (docs/scheduling.md, "After the Mac slept"): the held ones
   * and those of the last week, newest first, for the Scheduled block; absent from older servers.
   */
  carryOns?: CarryOnView[];
  /**
   * Its lasting memory (docs/long-living.md) is there to read, and whether it is in use; null for a
   * session that never was long-living. Absent from older servers.
   */
  long?: { mode: LongMode; state?: LongWord | null } | null;
  /** What it was branched from; null for a session that is no branch. Absent from older servers. */
  branchOf?: ThreadSession | null;
  /** The sessions branched from it that Vitrine has, in the order they were made. */
  branches?: ThreadSession[];
  /** The sessions it went on from by Rewind to before this, the newest first; absent when there is none. */
  rewoundFrom?: RewoundSession[];
  /** The session that went on in its place after a rewind; absent when none did. */
  rewoundTo?: RewoundSession;
  /** The newest session started fresh from its handoff; absent when none was. */
  continuedIn?: ContinuedSession;
  /** The session whose handoff it was started fresh from; absent for any other. */
  continuedFrom?: ContinuedSession;
  /** Its compactions; absent when it had none, and from older servers. */
  compactions?: SessionCompactions;
}

/**
 * PATCH /api/sessions/:id. Strings set a field ('' clears it). Setting `ticket`
 * or `prUrl` also makes that work item or pull request the session's own.
 */
export interface SessionPatch {
  archived?: boolean;
  summary?: string;
  ticket?: string;
  prUrl?: string;
  name?: string;
  pinned?: boolean;
  /** An image or video (with a poster) of this session, not in the trash; null goes back to automatic. */
  coverItemId?: number | null;
  /** Set by the owner: a short lowercase word, or null for "leave this session alone". */
  taskType?: string | null;
}

export interface ItemPatch {
  title?: string;
  caption?: string;
  section?: string | null;
}

/**
 * What an endpoint answers when it fails: `error` in words. An unexpected failure answers 500 with
 * `id` too, eight hex digits the server writes to its log with the stack ("vitrine: error 3f9a1c2b
 * on GET /api/sessions"), so the details a page shows can be matched to a log line. No stack or
 * file path is ever sent. Older servers send no id.
 */
export interface ErrorResponse {
  error: string;
  id?: string | null;
}

// ------------------------------------------------------------ owner writes
//
// Every write answers JSON, is refused (403) from another site, and sends a
// `change` event on /api/events. Bad input answers 400 { error }, an unknown
// id 404 { error }.
//
//   PATCH  /api/sessions/:id            SessionPatch                  -> { ok: true }
//   POST   /api/sessions/:id/viewed     (no body)                     -> ViewedResponse
//   PUT    /api/sessions/:id/order      ItemOrder                     -> { ok: true }   409 when stale
//   PUT    /api/sessions/:id/title      SessionTitle                  -> SessionTitleResponse
//   POST   /api/items/:id/move          ItemMove                      -> { ok: true }
//   DELETE /api/items/:id               moves the item to the trash   -> { ok: boolean }
//   POST   /api/items/:id/restore       back from the trash           -> { ok: true }
//   GET    /api/trash                                                 -> TrashResponse
//   DELETE /api/trash/:id               deletes one trashed item and its files for good
//   DELETE /api/trash                   empties the trash             -> { ok: true, purged }
//   GET    /api/settings                                              -> SettingsResponse
//   PATCH  /api/settings                SettingsPatch                 -> SettingsResponse
//   POST   /api/settings/reset          SettingsReset                 -> SettingsResponse
//   GET    /api/settings/registry                                     -> SettingsRegistryResponse
//   POST   /api/sessions/:id/records    WorkRecordInput               -> RecordResponse (201)
//   PATCH  /api/records/:id             WorkRecordPatch               -> RecordResponse
//   POST   /api/records/:id/close       RecordClose                   -> RecordResponse
//   POST   /api/todo/close              TodoClose                     -> TodoCloseResponse
//   POST   /api/todo/close-older        TodoCloseOlder                -> TodoCloseResponse
//   POST   /api/todo/reopen             TodoReopen                    -> TodoReopenResponse
//   POST   /api/todo/leave              TodoLeave                     -> TodoLeaveResponse
//   POST   /api/todo/later              TodoLater                     -> TodoLaterResponse
//   POST   /api/todo/back               TodoBack                      -> TodoBackResponse

export interface ViewedResponse {
  ok: true;
  viewedAt: number;
}

/**
 * Rename (src/daemon/rename.ts): the owner's name for the session, a Claude session id or a hosted
 * record's id; empty or null goes back to the automatic title.
 */
export interface SessionTitle {
  title: string | null;
}

export interface SessionTitleResponse {
  /** The board's session named, when the board knows it (a record's may have no Claude session yet). */
  sessionId: string | null;
  /** The name as stored (spaces folded, at most 200 characters); null: the automatic title. */
  givenTitle: string | null;
  /** The records that run it, renamed with it, as the daemon (or the store without one) answered. */
  hosted: HostedSession[];
}

/** Every item on the session's page (not trashed), each once, in the new order. */
export interface ItemOrder {
  itemIds: number[];
}

/**
 * Moves one item. `section` (when present) is its new heading, null for none.
 * It lands just before `beforeId` (an item of the same session), or at the end
 * of its section when `beforeId` is null or absent.
 */
export interface ItemMove {
  section?: string | null;
  beforeId?: number | null;
}

export interface TrashedItem extends Item {
  trashedAt: number;
  /** When it and its files are deleted for good unless restored. */
  purgeAt: number;
  sessionName: string | null;
}

export interface TrashResponse {
  /** Most recently trashed first. */
  items: TrashedItem[];
  retentionDays: number;
  now: number;
}

// ----------------------------------------------------------------- settings

export type Theme = 'system' | 'light' | 'dark';
export type Density = 'comfortable' | 'compact';

/** The owner's settings; GET always answers every key, defaults filled in. */
export interface AppSettings {
  /** Default 'system'. */
  theme: Theme;
  /** Default 'comfortable'. */
  density: Density;
  /** The view the app opens on, in the UI's own words ('board', 'projects'...): a lowercase word. Default 'board'. */
  defaultView: string;
  /** Project ids the board leaves out. Default []. */
  hiddenProjects: string[];
  /** Days a trashed item is kept before it and its files are deleted for good, 1 to 3650. Default 30. */
  trashRetentionDays: number;
  /**
   * Videos older than this many days (1 to 3650) move to the trash in the
   * hourly purge, except those of pinned sessions; the trash's own retention
   * then deletes them. Null (the default) keeps videos for good. Always sent;
   * optional only so older fixtures compile.
   */
  videoRetentionDays?: number | null;
  /**
   * A system notification when a session Vitrine runs starts waiting on the owner, or finishes a
   * turn after working a while: from the desktop app while it sends them (desktopNotifications),
   * else from an open page, else from the server (docs/notifications.md). Default true.
   */
  systemNotifications?: boolean;
  /**
   * What is told that way, by the ids of src/shared/notice-kinds.ts. Default: questions, permission
   * prompts, finished turns, what nobody answered, linked computers. This and the next: Mac-only,
   * never the helper's or a session's.
   */
  notifyKinds?: string[];
  /** One that waits for an answer makes the system's sound. Default false. */
  notificationSound?: boolean;
  /**
   * The server's own, no setting of the owner's: whether the session daemon may notify now, which
   * it reads from the store at each notice (src/core/settings.ts, `letDaemonNotify`). It was the
   * owner's switch before systemNotifications.
   */
  sessionNotifications?: boolean;
  /** Fetch icons not on this machine yet from the CDN (docs/icons.md). Default true. */
  iconFetch?: boolean;
  /**
   * After a forced restart (a crash, a kill, a power loss, the machine restarting; never a stop
   * Vitrine or the owner asked for), how many of the sessions that were running the session
   * daemon resumes by itself, one at a time: those cut off in the middle of a turn first, then
   * the prompt caches that expire soonest, and only those whose cache is still alive. 0 to 10,
   * 0 for none. Default 3. Daemons before the life cycle resumed the most recently opened after
   * any restart. Always sent; optional only so older fixtures compile.
   */
  sessionEagerResume?: number;
  /** Rule B: a running session nobody touched and that wrote nothing for this many hours sleeps; 0 never. Default 6. */
  sessionSleepAfterHours?: number;
  /** Rule C: only a session cut off less than this many hours ago resumes by itself (1 to 24). Default 12. */
  sessionRestartWithinHours?: number;
  /** Rule C: a session cut off in the middle of a turn gets a short continue prompt once resumed. Default false. */
  sessionContinueAfterRestart?: boolean;
  /**
   * A restart of the session daemon the owner asked for goes ahead at its latest moment even while
   * sessions work (default false: it is given up and the Inbox says so).
   */
  daemonRestartAnyway?: boolean;
  /**
   * What this computer is (docs/machine.md): decided by itself (`auto`, the default), the person's
   * own, or a server nobody sits at. Agents are told by it. Mac-only, never the helper's.
   */
  thisComputer?: ThisComputer;
  /**
   * Tell a session, with a prompt, where the owner writes from when that changed (docs/sent-from.md);
   * default true. What is kept and shown to the owner does not follow it.
   */
  tellSentFrom?: boolean;
  /**
   * Keep this Mac awake (docs/remote.md, "While the Mac sleeps"): the web server holds the
   * system's idle sleep off while the condition holds: never (`off`, the default), while a
   * session works, while remote access is on, either, or always. Mac-only, never the helper's.
   * Not a session's own Keep awake (`keepAwake` on a hosted session).
   */
  keepMacAwake?: KeepMacAwake;
  /** Keep this Mac awake on battery too; off (the default): only while on mains power. */
  keepAwakeOnBattery?: boolean;
  /** On battery it lets go under this share of charge, in %; 0: never for that. Default 20. */
  keepAwakeBatteryFloor?: number;
  /** When Keep this Mac awake ends, `YYYY-MM-DD HH:MM` in this computer's time; empty: no end. */
  keepAwakeUntil?: string;
  /** A long-living session about to go on by itself keeps this Mac awake too. Default false. */
  keepAwakeLong?: boolean;
  /**
   * A new session made for a ticket with no prompt typed starts on it at once, with
   * `ticketStartPrompt` (src/shared/ticket-start.ts). Default true.
   */
  ticketStartsWork?: boolean;
  /** That first prompt: `{key}`, `{title}` and `{url}` filled in; empty: the default words. */
  ticketStartPrompt?: string;
  /** Rule D: a session nobody touched for this many days is archived (0 never). Default 30. */
  sessionArchiveAfterDays?: number;
  /** A session may put itself to sleep and archive itself (vitrine session sleep, archive). Default true. */
  sessionSelfControl?: boolean;
  /**
   * Start options every new session gets unless the owner chose others for it
   * (src/shared/start-options.ts): `claude --permission-mode`, `--effort` and `--add-dir`.
   * 'default' is Claude Code's own default (no flag), the default of both choices; no folders.
   */
  startPermissionMode?: 'default' | StartPermissionMode;
  startEffort?: 'default' | StartEffort;
  startAddDirs?: string[];
  /**
   * Whether New session offers sessions through the Agent SDK (HostedBacking 'chat'). Off by
   * default; on, the choice still waits for a session daemon that can run them.
   */
  sdkSessions?: boolean;
  /** What a new session runs in unless chosen otherwise. Default 'terminal'. */
  startBacking?: HostedBacking;
  /** The sessions the owner starts are long-living unless chosen otherwise. Default false. */
  longDefault?: boolean;
  /**
   * Long-living sessions going on by themselves (docs/long-living.md): all of them paused (false);
   * what one, and all together, may spend a day in turns the owner did not start, at list price (40,
   * 80); how many points the week's use may run ahead of the week, 0 for any (10); hours
   * without any of it, 23:00-07:00 (''); nudges, and wake-ups it sets itself, a day (40, 40). What is
   * left of the 5-hour window is planKeepFrom's.
   */
  longPaused?: boolean;
  longDayUsd?: number;
  longAllDayUsd?: number;
  longWeekAhead?: number;
  longQuiet?: string;
  longNudgesPerDay?: number;
  longWakesPerDay?: number;
  /** When each long-living session's daily digest is made, 08:00; '' for none. Default 08:00. */
  longDigestAt?: string;
  /**
   * Days an open action item or open question is kept after its last change, 1 to 3650; then it
   * expires (state 'expired', out of the To do list) and goes for good after the trash's
   * retention. Default 30. Always sent; optional only so older fixtures compile.
   */
  todoExpiryDays?: number;
  /**
   * Days an open action item or open question may wait unchanged before the owner's next prompt
   * to its session reminds it (at most once a day), 0 to 365; 0 never. Default 3. Always sent;
   * optional only so older fixtures compile.
   */
  todoRemindAfterDays?: number;
  /**
   * Minutes after a question was asked from when its answer counts as late, 1 to 1440: the session
   * gets it with the question, its own notes and what it did since. Default 30.
   */
  answerLateAfterMinutes?: number;
  /**
   * Hours a question may be open before its session is told, once, to note what it will need for a
   * late answer or to say that it went on, 0 to 168; 0 never. Default 2.
   */
  questionNoteAfterHours?: number;
  /**
   * Days a deleted skill stays in Vitrine's skills trash, 1 to 3650; then the hourly sweep removes
   * it for good. Default 30. Always sent; optional only so older fixtures compile.
   */
  skillsTrashDays?: number;

  // The fields below are always sent; optional only so older fixtures compile. Their defaults,
  // allowed values and descriptions are in src/shared/settings-registry.ts.

  /** The colour of buttons, links, the focus ring and the chosen row. Default 'blue'. */
  accent?: Accent;
  /** How see-through and blurred the floating chrome is. Default 'full'. */
  glass?: Glass;
  /** Row heights and paddings across the interface. Default 'comfortable'. */
  uiDensity?: Density;
  /** The interface's text size, and the spacing that grows with it. Default 'default'. */
  textSize?: TextSize;
  /** How wide the chat's column may grow; its prose keeps a reading measure. Default 'wide'. */
  chatWidth?: ChatWidth;
  /** Animations: as the system asks, always reduced, or always on. Default 'system'. */
  reduceMotion?: ReduceMotion;
  /** The browser terminal's font: a stack from the list, or 'custom' for terminalFontName. Default 'system'. */
  terminalFont?: TerminalFont;
  /** The font a 'custom' terminalFont names: letters, digits, spaces and hyphens. Default ''. */
  terminalFontName?: string;
  /** Pixels, 9 to 24. Default 13. */
  terminalFontSize?: number;
  /** Times the font size, 1 to 2. Default 1.15. */
  terminalLineHeight?: number;
  /** Default 'block'. */
  terminalCursor?: TerminalCursor;
  /** Default true. */
  terminalCursorBlink?: boolean;
  /** Lines a terminal keeps above its screen, 1000 to 100000. Default 10000. */
  terminalScrollback?: number;
  /** The terminal's colours: the app's own, or a named theme. Default 'app'. */
  terminalTheme?: TerminalTheme;
  /** The page the app opens on. Default 'board'. */
  startPage?: StartPage;
  /** The sidebar's pages in order (SidebarItem ids); a page this build has and the list lacks takes its usual place. */
  sidebarOrder?: string[];
  /** Sidebar pages left out (SidebarItem ids; never 'settings'). Default []. */
  sidebarHidden?: string[];
  /** The board's order for a browser that has not chosen one. Default 'active'. */
  boardSort?: BoardSortSetting;
  /** The Sessions list's grouping for a browser that has not chosen one. Default 'project'. */
  sessionsGroup?: SessionsGroupSetting;
  /** The Sessions list's order for a browser that has not chosen one. Default 'attention'. */
  sessionsOrder?: SessionsOrderSetting;
  /** The Sessions list's size (its rows, headings and text) wherever it shows. Default 'compact'. */
  sessionsDensity?: Density;
  /**
   * A card of the Sessions list says, on its second line, the first sentence of the last thing its
   * session said, while it rests and has nothing else to say there. Default true.
   */
  sessionLastWords?: boolean;
  /**
   * A session whose last message only promised work ("I'll now run the tests.") says that it may
   * have stopped before the end, on its card and its page, with Keep going. Default true.
   */
  sessionStoppedEarly?: boolean;
  /** The view a session opens on in a browser that has not chosen one. Default 'chat'. */
  sessionDefaultView?: SessionDefaultView;
  /**
   * The notes Vitrine's hooks add to a prompt, under it in the chat: folded in one line, always
   * open, or hidden. The owner's answers that went with it show whatever this says. Default
   * 'folded'.
   */
  chatHookNotes?: ChatHookNotes;
  /**
   * The microphone button in the boxes whose text goes to an agent: the system's dictation and
   * recognition the browser runs on the device; also a browser's own that may send the audio to
   * its maker; or no button. Default 'device'.
   */
  voiceInput?: VoiceInput;
  /** The languages spoken, as tags, the first one the browser has; empty: the browser's own. */
  voiceLanguages?: string[];
  /** The helper (HelperState): its button, key and endpoints. Default true. */
  helper?: boolean;
  /** The helper's model, a Claude Code alias. Default 'haiku'. */
  helperModel?: HelperModel;
  /** Minutes without a message from the owner after which the next one starts a new conversation; 0 never. Default 15. */
  helperQuietMinutes?: number;
  /** What the new conversation after the quiet time starts with. Default 'new'. */
  helperAfterQuiet?: HelperAfterQuiet;
  /** What the helper may spend in a day, in US dollars at list price, 0.25 to 20. Default 1. */
  helperDailyBudgetUsd?: number;
  /** Days the helper's conversations and transcripts are kept, 1 to 90. Default 7. */
  helperKeepDays?: number;
  /** The master agent (MasterState): its page, key and endpoints. Default true. */
  master?: boolean;
  /** The master's model, a Claude Code alias. Default 'sonnet'. */
  masterModel?: HelperModel;
  /** Whether the master runs: off, when the owner writes to it, or also on events. Default 'spoken'. */
  masterActs?: MasterActs;
  /**
   * How the master's acts on sessions are decided: cards (a card you press, unless you picked the
   * session with @ and asked) or auto (at once, in a turn you started). Default 'cards'. Mac-only.
   */
  masterConfirm?: MasterConfirm;
  /** Entries the master posts on events in an hour, 1 to 60. Default 6. */
  masterEventsPerHour?: number;
  /** Entries the master posts on events in a day, 1 to 500. Default 40. */
  masterEventsPerDay?: number;
  /** What the master may spend in a day, in US dollars at list price, 0.5 to 50. Default 3. */
  masterDailyBudgetUsd?: number;
  /** Messages the master may type into one session in an hour, 1 to 20. Default 3. */
  masterSendsPerSessionHour?: number;
  /** Days the master's earlier conversations and their transcripts are kept without use, 1 to 365. Default 7. */
  masterKeepDays?: number;
  /** The master's memory: off, nothing is written to it or loaded from it. Default true. */
  masterMemory?: boolean;
  /** Up to three notes from a conversation when it closes, on the cheapest model. Default true. */
  masterMemoryNotes?: boolean;
  /** The master keeps up its own instructions (memories of kind rule) at once, with Undo. Default true. Mac-only. */
  masterOwnRules?: boolean;
  /** Scheduled check-ins: the master writes one at each of masterCheckInTimes. Default false. */
  masterCheckIns?: boolean;
  /** Local times of day for check-ins, HH:MM, at most 6. Default ['09:00']. */
  masterCheckInTimes?: string[];
  /** Sessions may write to the master (`vitrine master tell` and `ask`). Default true. Mac-only. */
  masterTalk?: boolean;
  /** Kinds of notification (src/shared/inbox-kinds.ts) not raised at all. Default: the kinds off by default. */
  inboxMuted?: string[];
  /**
   * Kinds that arrive read, so they are listed and not counted; a warning still counts. Default:
   * the kinds marked quiet (src/shared/inbox-kinds.ts).
   */
  inboxQuiet?: string[];
  /** Session ids whose notifications arrive read; a warning still counts. Default []. */
  inboxMutedSessions?: string[];
  /** A session that worked this many minutes and ended unseen tells the Inbox; 0: off. Default 10. */
  inboxFinishedAfterMinutes?: number;
  /** Days a notification is kept after it was last raised, 1 to 365. Default 30. */
  inboxKeepDays?: number;
  /** A new warning shows once as a toast on an open page. Default true. */
  inboxToasts?: boolean;
  /**
   * Self-compaction: past `compactRemindAt`, Vitrine's hooks remind Claude to finish the task at
   * hand, write a handoff and compact the session itself (`vitrine compact`). Default true.
   */
  compactReminders?: boolean;
  /**
   * When the first reminder comes: the context's size as a percentage of its auto-compact window
   * (the size at which Claude Code compacts by itself), 20 to 95. Default 60.
   */
  compactRemindAt?: number;
  /** One more reminder each time the context grows by this many more points, 5 to 50. Default 10. */
  compactRemindEvery?: number;
  /** After compacting, prompt the session to continue from its handoff when Claude asked for it. Default true. */
  compactContinue?: boolean;
  /**
   * Ask before a send that reads a large context again (src/shared/cold-send.ts): the chat's send
   * turns into a confirm and the terminal shows a notice while the session's cache is gone and its
   * context is larger than `coldSendAt` tokens (10,000 to 2,000,000). Defaults true and 500,000.
   */
  coldSendWarn?: boolean;
  coldSendAt?: number;
  /** The most one Ask may cost, in US dollars at list price (src/core/asks.ts). Default 1. */
  askSpendUsd?: number;
  /** The most all of a day's Asks may cost together, in US dollars at list price. Default 5. */
  askSpendDayUsd?: number;
  /**
   * Where handoffs are written: '' for `.claude/handoffs` in the project's main checkout, a path
   * relative to that checkout, or an absolute one (`~` allowed). Default ''.
   */
  compactHandoffDir?: string;
  /**
   * How readily a session or subagent that uses far more than usual is flagged (src/core/heavy.ts):
   * off, low, normal or high. Default 'normal'.
   */
  usageFlag?: UsageFlagSensitivity;
  /** Nothing costing less than this (USD at list price) is flagged, however usual is low. Default 5. */
  usageFlagFloorUsd?: number;
  /** Days each session's and subagent's usage is kept. Default 365. */
  usageSessionKeepDays?: number;
  /** Days the per-day usage totals are kept; null (the default) keeps them for good. */
  usageDayKeepDays?: number | null;
  /** Cost at list price shown beside tokens. Default true. */
  usageShowCost?: boolean;
  /** Read the plan's limits when Vitrine runs a Claude turn anyway (docs/usage.md). Default true. */
  planLimits?: boolean;
  /** Also read them by themselves every 10 minutes while a page is open. Default false. */
  planLimitsRefresh?: boolean;
  /** The percent from which a window is near its limit; 0: only Claude Code's own warning. Default 90. */
  planLimitsWarnAt?: number;
  /** Sessions are told once per period when use runs ahead (src/hooks/limits.ts). Default true. */
  planLimitsTell?: boolean;
  /** An account switcher's cache file with every account's limits; empty (the default): off. */
  planLimitsAccountsFile?: string;
  /** With no file named: look where the account switchers Vitrine knows keep theirs. Default true. */
  planLimitsFindAccounts?: boolean;
  /** Which permission prompts are accepted by themselves (docs/chat.md). Default 'nothing'. */
  autoAccept?: AutoAcceptKinds;
  /** Seconds a prompt waits for the owner before it is accepted, 0 to 600. Default 20. */
  autoAcceptWaitSeconds?: number;
  /** Which sessions' prompts. Default 'hosted'. */
  autoAcceptSessions?: AutoAcceptScope;
  /** The owner's own patterns: a prompt whose command or file holds one is never accepted. Default []. */
  autoAcceptNever?: string[];
  /** A permission prompt nobody answers is declined while the person is away (docs/chat.md). Default false. */
  declineUnanswered?: boolean;
  /** Minutes it waits first, 1 to 240. Default 15. */
  declineAfterMinutes?: number;
  /** The hosted sessions whose prompts wait however long. Default []. */
  declineExcept?: string[];
  /** Commands no session runs, whatever its permission mode (src/shared/never-run.ts). */
  neverRun?: string[];
  // Scheduling (docs/scheduling.md): sessions' wake-ups and their caps.
  /** Vitrine wakes sessions by itself at the times they asked for. Default true. */
  schedulerRuns?: boolean;
  /** Wake-ups one session may have pending. Default 3. */
  wakePendingPerSession?: number;
  /** Wake-ups one session may set a day, and all sessions together. Defaults 12 and 40. */
  wakePerSessionDay?: number;
  wakePerDay?: number;
  /** The shortest delay, in minutes, and the furthest ahead, in days. Defaults 5 and 30. */
  wakeMinMinutes?: number;
  wakeMaxDays?: number;
  /** Wake-ups in a row with no word from the owner. Default 5. */
  wakeChainMax?: number;
  /** Spend at list price one wake-up may draw (until the owner next touches the session). Default 5. */
  wakeSpendUsd?: number;
  /** Spend at list price all scheduled work may draw in a day. Default 25. */
  scheduledSpendDayUsd?: number;
  /** Woken sessions working at once, and wake-ups delivered per 10 minutes. Defaults 3 and 6. */
  scheduledAtOnce?: number;
  scheduledStartsPer10Min?: number;
  /** The load per performance core from which this machine counts as strained. Default 2. */
  loadStrainedPerCore?: number;
  /** The same for critical. Default 4. */
  loadCriticalPerCore?: number;
  /** Nothing starts by itself while this machine is critical. Default true. */
  loadHoldsStarts?: boolean;
  /** The most sessions running at once, whoever starts them; 0: no cap, the default. */
  sessionsAtOnce?: number;
  /** The most running that sessions, routines and the master started. Default 6. */
  startedSessionsAtOnce?: number;
  /** The most running that one of them started. Default 3. */
  startedSessionsEach?: number;
  /**
   * Teams (docs/teams.md): on, owner (only you make them, no session does), or off. Default 'on'.
   */
  teams?: 'on' | 'owner' | 'off';
  /** A session that a session of a team starts joins that team. Default true. */
  teamJoinStarted?: boolean;
  /** The most sessions in one team. Default 12. */
  teamMembersMax?: number;
  /** The most messages a day between the sessions of one team. Default 60. */
  teamMessagesDay?: number;
  /** A teammate's message wakes a session that sleeps, within the caps. Default false. */
  teamWakes?: boolean;
  /** The lines the Map draws between sessions while none is chosen: `started`, `files`. */
  mapLines?: ('started' | 'files')[];
  /** The Map opens with every session's screen while each tile can be read. Default true. */
  mapAllScreens?: boolean;
  /**
   * Percent of the 5-hour window used on every account from which work that starts by itself waits
   * for the reset (src/core/plan-share.ts); 0: never. Default 85.
   */
  planKeepFrom?: number;
  /** It waits too while the week is this many points ahead of an even pace; 0: never. Default 0. */
  planKeepWeekAhead?: number;
  /**
   * A session a plan limit stopped is told once to go on, a minute after the reset
   * (src/server/limit-carry-on.ts); a session's own switch wins. Default false.
   */
  limitCarryOn?: boolean;
  /**
   * A hosted session Claude Code stopped because the Mac slept mid-response: never carried on,
   * only while its cache is still alive (the default), or always (docs/scheduling.md).
   */
  afterSleep?: AfterSleepChoice;
  /**
   * Routines (docs/scheduling.md, "Routines"): runs a day of all routines (30), the longest
   * session run in minutes of work (60), the spend per run at list price (5), the longest script
   * run in minutes (10).
   */
  routineRunsPerDay?: number;
  routineMaxWorkMinutes?: number;
  routineSpendUsd?: number;
  routineScriptMinutes?: number;
  /**
   * Schedules the New routine form's parser refused, read by the small model, a day (200); 0 never
   * asks a model (docs/scheduling.md, "The When box").
   */
  routineWhenReads?: number;
  /** Reminders one session may make for the owner a day, and all sessions together. Defaults 10 and 30. */
  reminderPerSessionDay?: number;
  reminderPerDay?: number;
  /** How the app writes a clock time: by the browser's language, 24 hour or 12 hour. Default 'auto'. */
  timeFormat?: TimeFormat;
  /** How the app writes a date. Default 'auto' (the browser's language). */
  dateFormat?: DateFormat;
  /** The week's first day, for the agenda's "this week" and the calendar. Default 'auto'. */
  weekStart?: WeekStart;
  /** The task-type classifier runs on sessions' first prompts (src/core/classify.ts). Default true. */
  classifier?: boolean;
  /**
   * What Vitrine tells each session it runs as it starts (src/core/instructions/compose.ts); off is
   * off for every session. Default 'full'.
   */
  instructions?: 'full' | 'short' | 'off';
  /** The same for a session started outside Vitrine: a pointer, the full text, none. Default 'pointer'. */
  instructionsOutside?: 'pointer' | 'full' | 'off';
  /** Sessions get the ask_owner tool (a user-scope MCP entry; docs/questions.md). Default true. */
  questionTool?: boolean;
  /** The PreToolUse hook refuses AskUserQuestion, pointing at ask_owner. Default false. */
  questionToolOnly?: boolean;
  /** Seconds ask_owner waits for the answer, 10 to 100. Default 75. */
  questionWaitSeconds?: number;
  /** Minutes until an open question or permission prompt is told again; 0: never. Default 15. */
  remindAfterMinutes?: number;
  /** Hours until it is told a last time; 0: no last time. Default 4. */
  remindLastHours?: number;
  // Improvements (docs/improvements.md).
  /** Sessions are nudged to suggest improvements, and suggestions are filed. Default true. */
  improvements?: boolean;
  /** Once a month Claude Code audits its own instruction files and skills here. Default true. */
  promptAudit?: boolean;
  /** The reviewer may judge batches of suggestions (no file is changed). Default false. */
  improveReviewer?: boolean;
  /** The reviewer's model: 'claude-opus-5-5' (default) or 'claude-sonnet-5-5'. */
  improveModel?: string;
  /** The trigger: a batch once this many suggestions wait. Default 12. */
  improveBatchMin?: number;
  /** The trigger: or once the oldest waited this many days, with at least 3 waiting. Default 4. */
  improveMaxWaitDays?: number;
  /** Hours at least between a batch's start and the next one started by itself. Default 12. */
  improveMinHours?: number;
  /** Batches at most from Monday to Sunday, the owner's included. Default 4. */
  improveRunsPerWeek?: number;
  /** One batch's dollars at list price (the SDK's maxBudgetUsd). Default 1.5. */
  improveRunUsd?: number;
  /** The dollars of every batch from Monday to Sunday. Default 5. */
  improveBudgetWeekUsd?: number;
  /** The whole hour batches start by themselves in ('06:00'); empty: any hour. Default ''. */
  improveRunAt?: string;
  /** Approved changes may be applied to their files from the Improvements page. Default false. */
  improveApply?: boolean;
  /** Prune batches start (monthly, or a file near its budget) and Prune now works. Default false. */
  improvePrune?: boolean;
  // The vault (docs/vault.md).
  /** The vault answers; off, its routes refuse and its file is not touched. Default false. */
  vault?: boolean;
  /** Minutes without use before the unlocked vault locks itself. Default 60. */
  vaultLockMinutes?: number;
  /**
   * Where the Bitwarden command (`bw`) is, for the vault's Vaultwarden accesses; empty: looked for
   * on PATH and in Homebrew's folders. Default ''.
   */
  vaultBw?: string;
  /**
   * Sessions may read the mailboxes kept in the vault (`vitrine mail`, docs/mail.md); off, its
   * routes refuse. Default false.
   */
  mailboxes?: boolean;
  // Composio (docs/composio.md).
  /** Composio's login can be tested and used; off, nothing of Composio runs. Default false. */
  composio?: boolean;
  /** Calls to connected apps one session may make in an hour (the relay's cap). Default 120. */
  composioCallsPerHour?: number;
  /** Calls to connected apps all sessions may make in 24 hours. Default 2000. */
  composioCallsPerDay?: number;
  // The modes (docs/web.md, "Simple mode and Advanced mode").
  /**
   * Every page (Advanced mode); off is the simple mode: Sessions, To do, the Inbox and the basics
   * (web/src/lib/modes.ts). A browser may keep its own choice, and a phone is always simple (by
   * its touch pointer and agent, not its width). Default false; a store that held sessions or settings when it first ran a build with
   * it says true, so an existing install keeps the full app.
   */
  advancedMode?: boolean;
  /**
   * The shortcut the desktop app shows the needs-you panel by, as src/shared/shortcut.ts spells it
   * (`Ctrl+Option+K`); empty (the default): Ctrl+Option+Space. Mac-only, never the helper's.
   */
  panelShortcut?: string;
  /**
   * The same for quick capture; empty (the default): Ctrl+Option+N. Never the panel's. Mac-only,
   * never the helper's.
   */
  captureShortcut?: string;
  /** Where quick capture sends unless told otherwise: the Master (the default), or a new session. */
  captureTarget?: 'master' | 'session';
  /**
   * The desktop app sends the system notifications while it runs, once the system allows it to.
   * Default true. This and the two below: Mac-only, never the helper's or a session's.
   */
  desktopNotifications?: boolean;
  /** Its notifications have Allow and Deny where all that is asked fits in one. Default true. */
  notificationAnswers?: boolean;
  /** System notifications say a session's title and the kind, and not what it said. Default false. */
  notificationsHide?: boolean;
  /**
   * The editor the desktop app opens a session's folder or file in, by its id in
   * src/shared/desktop-programs.ts; `auto` (the default), or one that is not here: the first found.
   * This and the next: Mac-only, never the helper's or a session's.
   */
  editorProgram?: string;
  /** The terminal it opens a session's folder in; `auto`: the system's own. */
  terminalProgram?: string;
  /**
   * The desktop app starts, to the menu bar alone, as the person logs in. Default false. Mac-only,
   * never the helper's or a session's.
   */
  openAtLogin?: boolean;
}

export type TimeFormat = 'auto' | '24h' | '12h';

/** Carry on after the Mac slept: off (never), cache (only while the cache is alive), always. */
export type AfterSleepChoice = 'off' | 'cache' | 'always';
/** Keep this Mac awake: never, while sessions work, while remote access is on, either, always. */
export type KeepMacAwake = 'off' | 'sessions' | 'remote' | 'both' | 'always';
/** Where the machine's power comes from; unknown counts as battery. */
export type PowerSource = 'mains' | 'battery' | 'unknown';
/**
 * Why Keep this Mac awake holds or not: `off` (the setting), `always`, `working` (a session
 * works), `routine` (a routine's run is going), `wake-up` (one, or a routine, is due within
 * minutes), `long` (a long-living session is about to go on, where those count), `resting` (the
 * last of these ended minutes ago), `remote` (remote access is on), `idle` (what the setting waits
 * for is not so), `ended` (the time it was to end has passed), `battery` (on battery or unknown
 * power, without the battery switch), `low-battery` (on battery, under the floor), `unsupported`
 * (this system has no way), `failed` (the hold's program did not start or stopped by itself: tried
 * again at most once a minute, given up after three failures in ten minutes).
 */
export type KeepAwakeWhy =
  | 'off'
  | 'always'
  | 'working'
  | 'routine'
  | 'wake-up'
  | 'long'
  | 'resting'
  | 'remote'
  | 'idle'
  | 'ended'
  | 'battery'
  | 'low-battery'
  | 'unsupported'
  | 'failed';
/** What Keep this Mac awake does now (GET /api/settings/keep-awake, `vitrine doctor`). */
export interface KeepAwakeState {
  choice: KeepMacAwake;
  onBattery: boolean;
  /** The hold's program runs now. */
  holding: boolean;
  why: KeepAwakeWhy;
  /** Hosted sessions working now. */
  working: number;
  remote: boolean;
  /** Read only when it matters (something to hold for, and a condition on the power); else unknown. */
  power: PowerSource;
  /** Why it could not hold (`unsupported`, `failed`); else null. */
  problem: string | null;
  /** The hold's program, its process id, since when; null while nothing is held. */
  pid: number | null;
  since: number | null;
  // Optional: a server of an older build does not send these.
  /** Routines' runs going now. */
  routines?: number;
  /** The next wake-up or routine, when it is due within minutes. */
  dueAt?: number | null;
  /** Long-living sessions about to go on by themselves, where they count (`keepAwakeLong`). */
  longWaiting?: number;
  /** Once nothing works any more: when it lets go. */
  restsUntil?: number | null;
  /** When it ends (`keepAwakeUntil`); null: no end. */
  until?: number | null;
  /** The battery's share of charge in %, when it was read, and the floor it is let go under. */
  battery?: number | null;
  floor?: number;
}
export interface KeepAwakeResponse {
  keepAwake: KeepAwakeState;
}

/** This computer (the setting): decided by itself, the person's own, or a server. */
export type ThisComputer = 'auto' | 'own' | 'server';
/** What a computer is: the person's own, who sits at it, or a server, at which nobody sits. */
export type MachineKind = 'own' | 'server';
/**
 * What says so when it is decided by itself: a built-in `battery`, a `lid`, a person logged in at
 * its `screen`; for a server a `container`, or `none` of them; `unread`: it could not be told, and
 * counts as the person's own.
 */
export type MachineWhy = 'battery' | 'lid' | 'screen' | 'container' | 'none' | 'unread';
/** `none`: this computer has no lid. */
export type LidState = 'open' | 'closed' | 'none' | 'unknown';
/**
 * Whether the person is at this computer, in one word (`vitrine presence --word`): `here`, `near`,
 * `away`, `nobody` (a server) or `unknown`; the rule is `presenceWord` in src/core/machine.ts.
 */
export type PresenceWord = 'here' | 'near' | 'away' | 'nobody' | 'unknown';
/**
 * What this computer is and whether its person is at it now (GET /api/machine, `vitrine presence
 * --json`): read when asked, never recorded (docs/machine.md).
 */
export interface MachineState {
  /** The setting This computer. */
  choice: ThisComputer;
  /** What this computer counts as: the setting, or what was detected. */
  kind: MachineKind;
  /** What it was detected as, whatever the setting says, and by what. */
  detected: MachineKind;
  why: MachineWhy;
  word: PresenceWord;
  /** Seconds since the last input at this computer (keyboard, mouse, trackpad); null: not known. */
  idleSeconds: number | null;
  lid: LidState;
  /** The screen is locked; null: not known. */
  locked: boolean | null;
  power: PowerSource;
  /** The built-in battery's charge; null without one. */
  batteryPercent: number | null;
  /** Keep this Mac awake holds the computer awake now; null: the server was not asked. */
  keptAwake: boolean | null;
  /** What the word means for an agent, in a sentence or two. */
  advice: string;
  /** When it was read, in milliseconds since the epoch. */
  at: number;
}
export interface MachineResponse {
  machine: MachineState;
}
/** How loaded this machine is (docs/machine.md, "Its load"). */
export type LoadLevel = 'fine' | 'strained' | 'critical';
export type MemoryPressure = 'ok' | 'warn' | 'critical';
/** What makes it so: work waiting for the processor, memory, or a swap that grows fast. */
export type LoadReason = 'cpu' | 'memory' | 'swap';
export interface MachineLoad {
  /** null: nothing could be read, or the last reading is old. */
  level: LoadLevel | null;
  /** Since when it is at this level. */
  since: number | null;
  reasons: LoadReason[];
  /** The load averages over 1 and 5 minutes; null where the system has none. */
  load1: number | null;
  load5: number | null;
  /** The performance cores the load is held against, and the loads that count as each level. */
  cores: number;
  strainedAt: number;
  criticalAt: number;
  memory: MemoryPressure | null;
  swapUsedMb: number | null;
  /** How much the swap grew in the last 5 minutes. */
  swapGrewMb: number | null;
  /** Since when nothing starts by itself; null while things do. */
  heldSince: number | null;
  /** When it was last read, in milliseconds since the epoch. */
  at: number | null;
}
/** One reading of the last hour. */
export interface LoadPoint {
  at: number;
  load1: number | null;
  level: LoadLevel | null;
}
/** A process a session on this machine started: its program's name alone, never its arguments. */
export interface LoadProcess {
  command: string;
  /** Percent of one core. */
  cpu: number;
  /** The Claude session, the name Vitrine shows for it, and its hosted record when it has one. */
  session: string;
  name: string;
  hosted: string | null;
}
// ------------------------------------------------ restarting the session daemon when nothing works

/** Why the session daemon is not restarted now (src/core/daemon-quiet.ts). */
export type DaemonWaitWhy =
  | 'daemon'
  | 'working'
  | 'waits'
  | 'starting'
  | 'typed'
  | 'draft'
  | 'background'
  | 'moving'
  | 'routine'
  | 'due'
  | 'load';

/** One thing a restart of the session daemon waits for. */
export interface DaemonWait {
  why: DaemonWaitWhy;
  /** How many sessions or runs; 1 where nothing is counted. */
  count: number;
  /** The sessions' titles, all of them; empty where it is not about sessions. */
  names: string[];
}

/** The one restart asked for, kept until it is done, called off or past its latest moment. */
export interface DaemonRestartRequest {
  id: string;
  by: 'owner' | 'session';
  /** The Claude session that asked, with its title then; null for the owner. */
  sessionId: string | null;
  title: string | null;
  askedAt: number;
  /** Past it nothing is restarted, unless the owner asked and `daemonRestartAnyway` is on. */
  until: number;
  /** Set as the restart begins: a server that ends in the middle of it knows at its next start. */
  goingAt?: number;
}

/** How the last request ended. */
export interface DaemonRestartEnd {
  at: number;
  /** other: the daemon was restarted some other way meanwhile. */
  how: 'done' | 'cancelled' | 'expired' | 'failed' | 'other';
  /** failed: why, in a sentence. */
  why?: string;
  /** done: the sessions resumed, those that sleep until opened, and the daemon's new features. */
  resumed?: number;
  asleep?: number;
  features?: string[];
}

/**
 * GET /api/session-daemon; POST /api/session-daemon/restart ({ byMs?: number }: how long from now it
 * may wait at most) and DELETE /api/session-daemon/restart answer it too.
 */
export interface DaemonRestartResponse {
  /** The daemon that runs; null when none answers. */
  daemon: {
    startedAt: number;
    /** It started before the installed build was made, so it runs an older one. */
    older: boolean;
    /** What this build's daemon can do and the running one cannot, by their names in its hello. */
    lacks: string[];
  } | null;
  request: DaemonRestartRequest | null;
  /** waits: for `waits`; quiet: nothing works, for less than a minute yet; restarting: now. */
  state: 'waits' | 'quiet' | 'restarting' | null;
  waits: DaemonWait[];
  last: DaemonRestartEnd | null;
}

/** GET /api/machine/load; `history` (oldest first) and `top` only with ?detail=1. */
export interface MachineLoadResponse {
  load: MachineLoad;
  history?: LoadPoint[];
  /** The three that use the most processor time; null: the processes could not be read. */
  top?: LoadProcess[] | null;
}
/** auto, "16 Dec 2026", "Dec 16, 2026", "2026-12-16". */
export type DateFormat = 'auto' | 'd MMM yyyy' | 'MMM d, yyyy' | 'yyyy-MM-dd';
export type WeekStart = 'auto' | 'monday' | 'sunday';

/** How readily the heavy-use flag is raised: off, or which multiples of usual count as steps. */
export type UsageFlagSensitivity = 'off' | 'low' | 'normal' | 'high';

export type Accent = 'blue' | 'teal' | 'pink' | 'graphite';
export type Glass = 'full' | 'reduced' | 'solid';
export type TextSize = 'small' | 'default' | 'large' | 'larger' | 'largest';
/** The chat's column: 46rem, 64rem, 84rem, or the pane's whole width. */
export type ChatWidth = 'narrow' | 'wide' | 'wider' | 'full';
export type ReduceMotion = 'system' | 'on' | 'off';
export type TerminalFont =
  | 'system'
  | 'menlo'
  | 'sf-mono'
  | 'jetbrains-mono'
  | 'fira-code'
  | 'cascadia-code'
  | 'source-code-pro'
  | 'ibm-plex-mono'
  | 'custom';
export type TerminalCursor = 'block' | 'bar' | 'underline';
export type TerminalTheme = 'app' | 'paper' | 'graphite' | 'midnight';
export type StartPage = 'board' | 'sessions' | 'todo';
export type SidebarItem =
  | 'board'
  /** Read as 'inbox' since the Inbox took its place in the sidebar; kept for stored orders. */
  | 'unread'
  | 'inbox'
  | 'todo'
  | 'calendar'
  | 'routines'
  | 'improvements'
  | 'vault'
  | 'sessions'
  | 'map'
  | 'skills'
  | 'days'
  | 'projects'
  | 'usage'
  /** What was refused across sessions (docs/blocked.md). Older builds drop it from a stored order. */
  | 'blocked'
  | 'data'
  | 'storage'
  | 'trash'
  | 'guide'
  | 'settings';
export type BoardSortSetting = 'active' | 'evidence' | 'started';
export type SessionsGroupSetting = 'project' | 'state' | 'ticket' | 'none';
/** The chat view or the terminal of a session (docs/chat.md). */
export type SessionDefaultView = 'terminal' | 'chat';
export type ChatHookNotes = 'folded' | 'open' | 'hidden';
export type VoiceInput = 'device' | 'browser' | 'off';
export type SessionsOrderSetting = 'attention' | 'active' | 'cache' | 'name' | 'created' | 'manual';
export type HelperModel = 'haiku' | 'sonnet' | 'opus';
/** off: the master answers nothing and acts on nothing; spoken: it runs when the owner writes to it. */
/** off: it answers nothing; spoken: only when the owner writes; events: it also posts on events. */
export type MasterActs = 'off' | 'spoken' | 'events';

/** masterConfirm: ask with a card, or act right away (docs/master.md, "What it does to a session"). */
export type MasterConfirm = 'cards' | 'auto';
/** new: an empty conversation; summary: one that starts with a few lines about the earlier one. */
export type HelperAfterQuiet = 'new' | 'summary';

export type SettingsPatch = Partial<AppSettings>;

export interface SettingsResponse {
  settings: AppSettings;
}

/** Settings back to their defaults: the keys named, or every setting when `keys` is absent. */
export interface SettingsReset {
  keys?: string[];
}

// ------------------------------------------------------ the settings registry
//
// Every setting described, for the Settings page, `vitrine settings --json` and anything that
// changes settings by key. Values are checked against these on every write: a refusal (400)
// names the setting and what it takes.

export type SettingGroupId =
  | 'mode'
  | 'appearance'
  | 'terminal'
  | 'layout'
  | 'board'
  | 'sessions'
  | 'retention'
  | 'helper'
  | 'master'
  | 'notifications'
  | 'inbox'
  | 'compaction'
  | 'usage'
  | 'permissions'
  | 'load'
  | 'scheduling'
  | 'improvements'
  | 'vault'
  | 'composio'
  | 'desktop';

export interface SettingGroup {
  id: SettingGroupId;
  label: string;
  description: string;
}

/** One allowed value of a choice or of a list's items. */
export interface SettingOption {
  value: string;
  label: string;
}

/** Whose a setting is: the computer's it was made on, or the person's on each of their computers. */
export type SettingOwner = 'computer' | 'person';

interface SettingBase {
  key: keyof AppSettings;
  group: SettingGroupId;
  /**
   * person: copied to and from the linked computers (docs/computers.md, "The same on every
   * computer"), so no Claude Code session may change it. Every setting has one; optional: older servers do not send it.
   */
  of?: SettingOwner;
  /**
   * The titled section of its group it sits in, in plain words: every setting of a long group has
   * one, none of a short group. Sections come in the order the registry first names them.
   */
  section?: string;
  label: string;
  /** One line: what it changes. */
  description: string;
  /**
   * never: the helper may not change it (retention, its own spending, waking sessions); absent:
   * it may, and says so with Undo. Optional: older servers do not send it. A Claude Code session
   * may not change such a setting either (sessionMayChange in src/server/mac-only.ts).
   */
  helper?: 'never';
  /** never: no Claude Code session may change it, though the helper may. Optional, as above. */
  session?: 'never';
}

export interface ChoiceSettingDefinition extends SettingBase {
  type: 'choice';
  default: string;
  options: SettingOption[];
}

export interface NumberSettingDefinition extends SettingBase {
  type: 'number';
  /** null only where `nullable` says what null means. */
  default: number | null;
  min: number;
  max: number;
  /** 1 for whole numbers; a value is rounded to it. */
  step: number;
  /** The unit after the number ('days', 'pt', 'lines'), absent for a plain factor. */
  unit?: string;
  /** What null means ("keep them for good"); absent when null is refused. */
  nullable?: string;
}

export interface BooleanSettingDefinition extends SettingBase {
  type: 'boolean';
  /** Its two sides' own names, where they have some: the page then offers the two, not a switch. */
  names?: { on: string; off: string };
  default: boolean;
}

export interface TextSettingDefinition extends SettingBase {
  type: 'text';
  default: string;
  /** A regular expression the whole value matches (the empty string is always allowed). */
  pattern: string;
  maxLength: number;
  /** What it takes, in words. */
  hint: string;
  /** shortcut: a combination of keys, checked and spelled by `readShortcut` (src/shared/shortcut.ts). */
  format?: 'shortcut';
  /** What the empty string stands for, where that is not nothing. */
  empty?: string;
}

export interface ListSettingDefinition extends SettingBase {
  type: 'list';
  default: string[];
  /** Whether the order is the setting (true) or only which items (false). */
  ordered: boolean;
  /** The items it may hold; absent when it holds ids of the owner's data (`pattern` then). */
  options?: SettingOption[];
  /** For free ids: a regular expression each item matches. */
  pattern?: string;
  /** What each free item is, in words, for a refusal ("ids" when absent). */
  itemWords?: string;
  /** Items it may never hold (never hidden, for instance). */
  never?: string[];
  maxItems: number;
}

export type SettingDefinition =
  | ChoiceSettingDefinition
  | NumberSettingDefinition
  | BooleanSettingDefinition
  | TextSettingDefinition
  | ListSettingDefinition;

export interface SettingsRegistryResponse {
  groups: SettingGroup[];
  settings: SettingDefinition[];
}

// --------------------------------------------------------------- work model
//
// Projects, work items (tickets and issues) and pull requests (GitHub pull
// requests and GitLab merge requests alike) are records of their own, linked
// to sessions and to each other. Ids are strings (UUIDv7: they sort by
// creation time); times are epoch milliseconds. Titles, states, CI, reviews
// and branches come from the provider sync (see "provider sync" below); they
// stay null for a host without credentials, and for a work item whose tracker
// is unknown.
//
//   GET /api/projects                      -> ProjectsResponse
//   GET /api/projects/:id                  -> ProjectResponse
//   GET /api/projects/:id/ticket-sources   -> ProjectTicketSourcesResponse
//   PUT /api/projects/:id/ticket-sources   TicketSourceSettings -> ProjectTicketSourcesResponse
//                                          (400 when a value is not one; refused from another site)
//   GET /api/work-items[?project=ID]       -> WorkItemsResponse
//   GET /api/work-items/:id                -> WorkItemResponse
//   GET /api/pull-requests[?project=ID]    -> PullRequestsResponse
//   GET /api/pull-requests/:id             -> PullRequestResponse
//   GET /api/sessions/:id/work             -> SessionWorkResponse (also `work` in SessionResponse)

/** 'other': a git remote on a host not known to be GitHub or GitLab. */
export type ProjectForge = 'github' | 'gitlab' | 'other';
/** A GitHub pull request or a GitLab merge request. */
export type PullRequestForge = 'github' | 'gitlab';
/**
 * Where a work item lives. 'unknown': a key such as PRJ-1176 seen without any
 * URL telling which tracker has it. 'none': kept only in Vitrine.
 */
export type Tracker = 'jira' | 'github' | 'gitlab' | 'linear' | 'other' | 'none' | 'unknown';

export interface ProjectRef {
  id: string;
  /** The checkout's folder name (what Session.project shows). */
  name: string;
  /** Null when the project has no git remote (a plain folder). */
  forge: ProjectForge | null;
  /** github.com, gitlab.com, git.example.com. */
  forgeHost: string | null;
  /** owner/repo, or group/subgroup/repo on GitLab. */
  repoPath: string | null;
  /** The icon the owner chose for it; null or absent: the default (its first letter). */
  icon?: IconChoice | null;
}

/**
 * An icon chosen for a session or a project: `set:name` from an offered Iconify set and a colour
 * of the palette by name (src/shared/icons.ts), and who chose it. The owner's choice is never
 * overwritten by the session.
 */
export interface IconChoice {
  name: string;
  /** An IconColor. */
  color: string;
  by: 'agent' | 'owner';
}

/** An icon's drawing: its SVG content, checked by the server, and its size. */
export interface IconDrawing {
  body: string;
  width: number;
  height: number;
}

/**
 * `GET /api/icons?names=a,b`: each name's drawing, null when it cannot be had (the page draws the
 * default). `pending`: names whose set is still being fetched; asking again later may draw them.
 */
export interface IconsResponse {
  icons: Record<string, IconDrawing | null>;
  pending: string[];
}

/** `GET /api/icons/search?q=&set=&limit=`: names that match, best first. */
export interface IconSearchResponse {
  names: string[];
  /** Sets searched of those asked: fewer while some are still being fetched. */
  searched: number;
  sets: number;
  /** Fetching sets from outside is off (the iconFetch setting): only kept sets were searched. */
  offline: boolean;
}

/** `GET /api/icons/suggest?session=` (or `?project=`): icons that fit, and the least used colours. */
export interface IconSuggestResponse {
  names: string[];
  colors: string[];
}

/** `PUT /api/sessions/:id/icon`, `PUT /api/projects/:id/icon`: the owner's choice; null lets go of it. */
export interface IconChoiceBody {
  name: string;
  color: string;
}

export interface ProjectRoot {
  /** The machine. */
  host: string;
  path: string;
  /** A linked worktree rather than the main checkout. */
  worktree: boolean;
}

export interface Project extends ProjectRef {
  /** The origin remote, without credentials. */
  remoteUrl: string | null;
  /** Folders its sessions ran in: the checkout and every worktree seen. */
  roots: ProjectRoot[];
  createdAt: number;
  updatedAt: number;
}

export interface ProjectSummary extends Project {
  sessions: number;
  /** Sessions that have not ended. */
  liveSessions: number;
  workItems: number;
  pullRequests: number;
  /** The newest activity of any of its sessions. */
  lastActiveAt: number | null;
}

/** A work item's state on one scale for every tracker. */
export type StateCategory = 'todo' | 'in_progress' | 'done';

export interface WorkItemRef {
  id: string;
  tracker: Tracker;
  /** As people write it: PRJ-1176, ENG-42, #123 (see `scope` for the repository). */
  key: string;
  url: string | null;
  title: string | null;
  /** The tracker's own word: "In Progress", "opened". */
  state: string | null;
  stateCategory: StateCategory | null;
}

export interface WorkItem extends WorkItemRef {
  host: string | null;
  /** owner/repo for GitHub and GitLab issues, the workspace for Linear, null for Jira. */
  scope: string | null;
  /** GitHub and GitLab issues: the number (GitLab's iid). */
  number: number | null;
  /** GitHub and GitLab issues: the project of their repository, when known. */
  projectId: string | null;
  /** Bug, Story, Task... as the tracker calls it. */
  type: string | null;
  /** When the provider sync last read it; null until it has. */
  fetchedAt: number | null;
  createdAt: number;
  updatedAt: number;
  /**
   * Why the last read failed ("HTTP 404: ...", "not found, moved, or not
   * visible to this account"); null when it worked or was never tried.
   * Always sent; optional only so older fixtures compile.
   */
  syncError?: string | null;
  /** When the provider sync last tried it. Always sent; optional for old fixtures. */
  syncAttemptAt?: number | null;
}

export interface WorkItemSummary extends WorkItem {
  sessions: number;
  pullRequests: number;
  /** The newest activity of any session linked to it. */
  lastActiveAt: number | null;
}

export type PullRequestState = 'open' | 'draft' | 'merged' | 'closed';
export type CiState = 'pending' | 'running' | 'passed' | 'failed' | 'canceled';
export type ReviewState = 'approved' | 'changes_requested' | 'review_required';

export interface PullRequestRef {
  id: string;
  forge: PullRequestForge;
  repoPath: string;
  /** Pull request number; a merge request's iid (shown as !N on GitLab, #N on GitHub). */
  number: number;
  url: string;
  title: string | null;
  state: PullRequestState | null;
  ciState: CiState | null;
  reviewState: ReviewState | null;
}

export interface PullRequest extends PullRequestRef {
  host: string;
  projectId: string | null;
  sourceBranch: string | null;
  targetBranch: string | null;
  fetchedAt: number | null;
  createdAt: number;
  updatedAt: number;
  /** As on WorkItem. Always sent; optional only so older fixtures compile. */
  syncError?: string | null;
  syncAttemptAt?: number | null;
}

export interface PullRequestSummary extends PullRequest {
  sessions: number;
  /** The work items it carries. */
  workItems: WorkItemRef[];
  /** The newest activity of any session linked to it. */
  lastActiveAt: number | null;
}

/**
 * Where a link was first found. 'title': a key in a pull request's title (or
 * its source branch). 'provider': GitHub or GitLab says the pull request
 * closes the issue.
 */
export type LinkSource =
  | 'session'
  | 'item'
  | 'transcript'
  | 'title'
  | 'owner'
  | 'agent'
  | 'provider';

/** How a session relates to a work item or pull request. */
export interface SessionLink {
  /** The session's own ticket or pull request: what Session.ticket or prUrl names. */
  main: boolean;
  /** Pull requests: the session opened it. Always false for work items. */
  created: boolean;
  source: LinkSource;
}

export type LinkedWorkItem = WorkItemRef & { link: SessionLink };
export type LinkedPullRequest = PullRequestRef & { link: SessionLink };
export type LinkedSessionCard = SessionCard & { link: SessionLink };

export interface SessionWork {
  project: ProjectRef | null;
  /** The main one first, then by when they were linked. */
  workItems: LinkedWorkItem[];
  /** The main one first, then the ones it opened, then by when they were linked. */
  pullRequests: LinkedPullRequest[];
  /** Kind by kind in RECORD_KINDS order, each in its own order. */
  records: WorkRecord[];
  /** Counted from `pullRequests`. Always sent; optional only so older fixtures compile. */
  pullRequestCounts?: PullRequestCounts;
  /**
   * The session started once a check could name the criteria it meets, so a met criterion that
   * no check names was met without one. Absent or false: nothing can be said of it.
   */
  checksLinked?: boolean;
}

export interface SessionWorkResponse extends SessionWork {
  sessionId: string;
  now: number;
}

export interface ProjectsResponse {
  /** Most recently active first. */
  projects: ProjectSummary[];
  now: number;
}

export interface ProjectResponse {
  project: Project;
  /** Board cards of its sessions, most recently active first. */
  sessions: SessionCard[];
  /** Its repository's issues, its sessions' own tickets and those its pull requests carry. */
  workItems: WorkItemSummary[];
  pullRequests: PullRequestSummary[];
  now: number;
}

// ------------------------------------------------------ a project's ticket sources
//
// Where the New session dialog's Ticket field searches for a project: none, GitHub (the
// repository's issues and pull requests), GitLab (the repository's issues), Jira (a project key or a
// JQL filter on a connected site), or one of the first two with Jira. Kept per project
// (project_ticket_sources); a project nobody set follows the automatic default: GitHub or GitLab when
// its repository is there, Jira when a site is connected and its sessions' ticket keys suggest a Jira
// project key.

export type TicketSourceName = 'github' | 'jira' | 'gitlab';

/** What the owner set for a project; null in a field: the automatic default. */
export interface TicketSourceSettings {
  /** Search GitHub; null: when the project's repository is on GitHub. */
  github: boolean | null;
  /** Search Jira; null: when a site is connected and a project key is known. */
  jira: boolean | null;
  /** The Jira site's host (example.atlassian.net); null: the site the key suggests, else the first. */
  jiraSite: string | null;
  /** The Jira project key searched (PRJ); null: the one suggested. */
  jiraProject: string | null;
  /** A JQL filter searched instead of the project key (project = PRJ AND labels = web); null: none. */
  jiraJql: string | null;
  /**
   * The GitHub Project whose Status the tickets board shows: `owner/number`, or `issues` for none
   * (columns worked out from the repository's issues). Null: the one linked to the repository, when
   * there is one alone. Absent from an older server; absent in a PUT, it stays as it is.
   */
  githubProject?: string | null;
  /** Read GitLab; null: when the project's repository is there. Absent as `githubProject` is. */
  gitlab?: boolean | null;
}

/** One source as the dialog will search it with the settings, and why not when it cannot. */
export interface TicketSourceState {
  source: TicketSourceName;
  /** Searched by the dialog. */
  on: boolean;
  /** Whether the owner set it (false: the automatic default). */
  set: boolean;
  /** What it searches, in words: example/shop on GitHub; PRJ on example.atlassian.net. */
  label: string | null;
  /** Why it cannot be searched (on), or why the default leaves it off; null when nothing is wrong. */
  problem: string | null;
  /** The account it searches as, where known without asking the provider; absent or null: unknown. */
  account?: string | null;
  /** Why it does not search, in words that follow "because": no Jira site is connected. */
  reason?: string | null;
  /** What the project's page offers to make it search: connect a Jira site, a GitHub or GitLab login. */
  connect?: 'jira' | 'github' | 'gitlab' | null;
}

export interface ProjectTicketSourcesResponse {
  settings: TicketSourceSettings;
  /** GitHub first, then Jira, then GitLab, which is there only for a repository on GitLab. */
  sources: TicketSourceState[];
  suggested: {
    /** owner/repo when the project's repository is on GitHub. */
    githubRepo: string | null;
    /** The Jira project key the keys its sessions name suggest (PRJ). */
    jiraProject: string | null;
    /** The hosts of the Jira sites connected, the one suggested first. */
    jiraSites: string[];
    /** The Jira host the project's tickets' links name most, connected or not. */
    jiraSiteNamed?: string | null;
    /** The GitHub host of the project's repository (github.com, or an Enterprise host). */
    githubHost?: string | null;
    /** The GitLab host of the project's repository. */
    gitlabHost?: string | null;
    /** The open GitHub Projects linked to the repository, as the board's last reading found them. */
    githubProjects?: GitHubProjectRef[];
  };
  /** The Jira sites connected, the suggested first, with the account each reads as when known. */
  sites?: { host: string; account: string | null }[];
}

/** A GitHub Project: a board of an organization or a person, over any of their repositories. */
export interface GitHubProjectRef {
  /** The organization or the person it belongs to. */
  owner: string;
  number: number;
  title: string;
  url: string;
}

// ------------------------------------------------------- a project's tickets
//
// GET /api/projects/:id/tickets answers a TicketBoardResponse: the tickets as last read, without
// asking any tracker. POST /api/projects/:id/tickets/read asks the trackers now and answers the
// same (docs/tickets-board.md). Vitrine keeps no status of its own: a column is the tracker's own
// status, or, where it has only open and closed, worked out from sessions and pull requests.

/** Where a column stands, whatever its name: to do, in work, in review, done, not there any more. */
export type TicketStage = 'todo' | 'work' | 'review' | 'done' | 'gone';

/** What does not fit together between the tracker and what Vitrine knows; the ticket stays where it is. */
export type TicketMark =
  /** The ticket is closed and a pull request of it is still open. */
  | 'closed-pull-open'
  /** Its pull request is merged, none is open, and the ticket is not closed. */
  | 'merged-ticket-open'
  /** In work, and none of its sessions has done anything for three days. */
  | 'quiet'
  /** The issue is closed, and its Status in the GitHub Project is not one of those that are over. */
  | 'closed-not-done'
  /** Not on the board any more because it was archived in the GitHub Project. */
  | 'archived';

export interface TicketBoardColumn {
  /** `worked:<stage>` for one worked out, `own:<status>` for the tracker's own, `gone`. */
  id: string;
  /** The tracker's own name; null for one worked out and for `gone` (the page has the words). */
  name: string | null;
  stage: TicketStage;
}

/** Why the columns are worked out although the repository may have a GitHub Project. */
export type GitHubProjectNeed =
  /** The login of the gh command may not read Projects: what to run, once, where Vitrine runs. */
  | { kind: 'right'; command: string }
  /** A token kept in Settings or in a variable may not read them: it needs the right itself. */
  | { kind: 'token' }
  /** Several Projects are linked to the repository, and none was chosen in Ticket sources. */
  | { kind: 'choose'; count: number };

/** One source of the board and how its last reading went. */
export interface TicketBoardSource {
  source: TicketSourceName;
  /** What is read, in words: example/shop on GitHub. */
  label: string | null;
  /** own: the tracker's statuses; worked: worked out from sessions and pull requests. */
  columnsFrom: 'own' | 'worked';
  /** In the order they stand; one without tickets is there too where the source always has it. */
  columns: TicketBoardColumn[];
  /** When the tickets were last read; null: never. */
  readAt: number | null;
  /** Why the last reading failed, in words; its tickets are then those of `readAt`. */
  problem: string | null;
  /**
   * Only the newest are read (at most `limit`): how many open ones there are, when it says. Of a
   * GitHub Project they are the first of its own order, and the total is of all its items.
   */
  cut: { limit: number; total: number | null } | null;
  /** The GitHub Project whose Status the columns are, with its options in their order; else null. */
  project?: GitHubProjectRef | null;
  /** How many of that Project's items belong to other repositories, and are not here. */
  elsewhere?: number;
  /** How many open issues of the repository are not in that Project. */
  outside?: number;
  /** What is missing for a GitHub Project's columns; null when nothing is. */
  need?: GitHubProjectNeed | null;
}

export interface BoardTicket {
  source: TicketSourceName;
  /** Its identity, the same as a work item's: PRJ-12, github.com/example/shop#12. */
  ref: string;
  /** As people write it: PRJ-12, #12. */
  key: string;
  title: string | null;
  url: string | null;
  /** Bug, Story, Issue; of a GitHub Project also Pull request and Draft issue, which has no number. */
  kind: string | null;
  labels: string[];
  /** The id of its column. */
  column: string;
  /** Its page in Vitrine (/w/<id>), once a session had it or named it. */
  workItemId: string | null;
  /**
   * The session to show: the one that waits for the owner, else the one that works, else the one
   * active last, of those that have it as their own ticket and are not archived.
   */
  session: SessionCard | null;
  /** How many more there are. */
  moreSessions: number;
  /** The pull request to show: an open one, else a draft, else the newest. */
  pullRequest: PullRequestRef | null;
  morePullRequests: number;
  /** One of its sessions waits for the owner. */
  waits: boolean;
  marks: TicketMark[];
  /** When it last changed at the tracker. */
  updatedAt: number | null;
}

/** The tickets of every source by stage, for the line on the project's page. */
export interface TicketBoardCounts {
  todo: number;
  work: number;
  review: number;
  done: number;
  /** Of all of them, how many wait for the owner. */
  waits: number;
}

export interface TicketBoardResponse {
  project: ProjectRef;
  /** GitHub first, then GitLab, then Jira: those read for this project. Empty when there is none. */
  sources: TicketBoardSource[];
  /** In the order they stand in their column. */
  tickets: BoardTicket[];
  counts: TicketBoardCounts;
  /** With no source: why each is not read, in words. */
  missing: string[];
}

export interface WorkItemsResponse {
  /** Most recently active first. */
  workItems: WorkItemSummary[];
  now: number;
}

/**
 * How a session relates to a work item. main: it is the session's own work
 * item (its ticket names it). pullRequest: the session opened, or owns, a pull
 * request that carries it. mention: the session only mentions it (its
 * transcript, a link it published).
 */
export type WorkItemRole = 'main' | 'pullRequest' | 'mention';

/**
 * A session on a work item's page. `link` is its link to the work item; a
 * session linked only through a pull request it opened has no such link and
 * gets main and created false, with that pull request link's source.
 */
export type WorkItemSessionCard = LinkedSessionCard & { role: WorkItemRole };

/** The items of one session, on the page in the owner's order (not in the trash). */
export interface SessionEvidence {
  sessionId: string;
  items: Item[];
}

export interface WorkItemResponse {
  workItem: WorkItem;
  /** Every session linked to it, mentions included (as before; see workedBy and mentionedBy). */
  sessions: LinkedSessionCard[];
  pullRequests: PullRequest[];
  now: number;
  // Always sent; optional only so older fixtures compile.
  /** Sessions that work on it (role main or pullRequest), most recently active first. */
  workedBy?: WorkItemSessionCard[];
  /** Sessions that only mention it (role mention), most recently active first. */
  mentionedBy?: WorkItemSessionCard[];
  /**
   * Evidence: the items of the sessions in `workedBy` that have any, in that
   * order. Sessions that only mention the work item never add evidence.
   */
  evidence?: SessionEvidence[];
}

export interface PullRequestsResponse {
  /** Most recently active first. */
  pullRequests: PullRequestSummary[];
  now: number;
}

export interface PullRequestResponse {
  pullRequest: PullRequest;
  sessions: LinkedSessionCard[];
  workItems: WorkItem[];
  now: number;
}

// --------------------------------------------------------- project sections
//
// A project section is a section of every session's page that a project defines: a title, the
// owner's instructions (Markdown), when it is expected and what it needs. Each session of the
// project is told about it and fills it: a summary, steps, items put in it with
// `--section "<title>"`, or why it does not apply (docs/project-sections.md). The definitions are
// in the store; each one's instructions are a Markdown file in Vitrine's data folder
// (`<data>/projects/<folder>/sections/`), never in the project's repository. The rules every side
// applies are in `project-sections.ts` beside this file.
//
//   GET    /api/projects/:id/sections                              -> ProjectSectionsResponse
//   POST   /api/projects/:id/sections           ProjectSectionInput -> ProjectSectionsResponse
//   PATCH  /api/projects/:id/sections/:section  ProjectSectionPatch -> ProjectSectionsResponse
//          (409 when `base` is not the version of the instructions on disk)
//   PUT    /api/projects/:id/sections/order     { ids: string[] }   -> ProjectSectionsResponse
//   DELETE /api/projects/:id/sections/:section                      -> ProjectSectionsResponse
//
// Reads take the Skills page's read check (Origin, Sec-Fetch-Site). Changes steer every session
// of the project, so they take the Skills page's change check: this machine directly, this
// server's own page, and the terminal token in X-Vitrine-Token.

/** When a section is expected of a session: always, or once it reports its work done. */
export type SectionExpected = 'always' | 'done';

/** What a section asks for besides its instructions. */
export interface ProjectSectionOptions {
  expected: SectionExpected;
  /** A summary must be given (its length is checked whenever one is). */
  summaryRequired: boolean;
  /** A summary's length in characters; null: no bound. */
  summaryMin: number | null;
  summaryMax: number | null;
  /** At least one item must be put in it. */
  itemRequired: boolean;
}

export interface ProjectSection extends ProjectSectionOptions {
  id: string;
  projectId: string;
  title: string;
  /** The owner's Markdown, as its file holds it now ('' when the file is missing). */
  instructions: string;
  /** The version of the instructions read (a hash of the text), sent back with a change to them. */
  version: string;
  /** Its file in the data folder: projects/shop/sections/qa-report.md. */
  file: string;
  /** The file was missing or unreadable. */
  missing?: boolean;
  /** Off: sessions are not told about it and it is not expected. */
  enabled: boolean;
  position: number;
  createdAt: number;
  updatedAt: number;
  /** Removed: what sessions filled stays on their pages, marked as from a removed section. */
  removedAt: number | null;
}

export interface ProjectSectionsResponse {
  projectId: string;
  /** Its sections, in order; removed ones are not listed. */
  sections: ProjectSection[];
  /** The project's folder in the data folder, as a path; null until a section made it. */
  folder: string | null;
  /** How many sessions filled each section, or said it does not apply, by its id. */
  filled: Record<string, number>;
  limits: { titleMax: number; instructionsMax: number; summaryLimit: number };
}

/** A new section: its title and instructions, with options (the defaults when left out). */
export interface ProjectSectionInput extends Partial<ProjectSectionOptions> {
  title: string;
  instructions: string;
  enabled?: boolean;
}

/** A change to a section. `base` must be the version read when `instructions` is given. */
export interface ProjectSectionPatch extends Partial<ProjectSectionOptions> {
  title?: string;
  instructions?: string;
  base?: string;
  enabled?: boolean;
}

/** Where a session stands in a section: nothing yet, some of it, all it needs, or not applicable. */
export type SectionState = 'empty' | 'incomplete' | 'filled' | 'na';

/** What a section still needs from a session. */
export type SectionMissing = 'summary' | 'item';

/** A project section on a session's page, with what the session filled. */
export interface SessionSection extends ProjectSectionOptions {
  id: string;
  projectId: string;
  title: string;
  instructions: string;
  enabled: boolean;
  removed: boolean;
  /** Expected of this session now (always, or its work is reported done). */
  expectedNow: boolean;
  state: SectionState;
  missing: SectionMissing[];
  summary: string | null;
  steps: string[];
  /** Why it does not apply, when the session said so. */
  na: string | null;
  /** The session's items in it, in page order. */
  itemIds: number[];
  /** Who filled it (agent: the session) and when; null while nothing is filled. */
  filledBy: 'agent' | 'owner' | null;
  filledAt: number | null;
}

// ------------------------------------------------------------- work records
//
// What a session records about its work, so much is known without reading its
// transcript: its goal, acceptance criteria, decisions, verifications, changes
// made outside version control, questions for the owner, and what the human
// did or decided (recorded by the agent, done by the human), and action items:
// what the session needs the owner to do outside the conversation. Each record
// has a kind, a state in that kind's words, a one-line `text`, and fields of
// its own. Records change over time; `closedAt` is set while the state is one
// of the kind's closing states (RECORD_STATES). Every change of text, state or
// fields keeps the record's previous version (GET /api/records/:id/versions).
// Open action items and open questions expire after the owner's
// `todoExpiryDays` without a change. Claude Code's own task list, status and
// messages are not kept here.

export const RECORD_KINDS = [
  'goal',
  'criterion',
  'decision',
  'verification',
  'untracked',
  'question',
  'action',
  'human',
] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];

/** Each kind's states: the first is a new record's default; `closed` ones set closedAt. */
export const RECORD_STATES = {
  goal: { open: ['open'], closed: ['met', 'dropped'] },
  criterion: { open: ['open'], closed: ['met', 'failed', 'dropped'] },
  decision: { open: ['made'], closed: ['reversed'] },
  verification: { open: [], closed: ['passed', 'failed', 'partial', 'blocked'] },
  untracked: { open: ['open'], closed: ['undone', 'captured'] },
  question: { open: ['open'], closed: ['answered', 'dropped', 'expired'] },
  human: { open: [], closed: ['done', 'retracted'] },
  action: { open: ['open'], closed: ['done', 'dropped', 'expired'] },
} as const satisfies Record<RecordKind, { open: readonly string[]; closed: readonly string[] }>;

type StatesOf<K extends RecordKind> =
  | (typeof RECORD_STATES)[K]['open'][number]
  | (typeof RECORD_STATES)[K]['closed'][number];

export type GoalState = StatesOf<'goal'>;
export type CriterionState = StatesOf<'criterion'>;
export type DecisionState = StatesOf<'decision'>;
/** The result of the check. */
export type VerificationState = StatesOf<'verification'>;
/** open: still in place and only recorded here; undone: reverted; captured: now in git or Ansible. */
export type UntrackedState = StatesOf<'untracked'>;
export type QuestionState = StatesOf<'question'>;
/** done: it happened; retracted: recorded by mistake, or the human took it back. */
export type HumanState = StatesOf<'human'>;
/** done: the owner did it; dropped: no longer needed; expired: nobody touched it for `todoExpiryDays`. */
export type ActionState = StatesOf<'action'>;

/**
 * Who wrote a record: the owner (through the UI), the session's agent, a classifier, or
 * Vitrine itself (an expiry).
 */
export type RecordAuthor = 'owner' | 'agent' | 'classifier' | 'system';

/**
 * What an action item asks of the owner: something done by hand, a comment to post, a message
 * to send, something to review or approve, something to provide (information, an account).
 */
export const ACTION_KINDS = ['manual', 'comment', 'message', 'review', 'provide'] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];

/**
 * browser: in a real browser; screen: looked at it on another screen (an app, a simulator, a
 * terminal); test: an automated test; command: ran something and read its output; code: read
 * the code only.
 */
export type VerificationMethod = 'browser' | 'screen' | 'test' | 'command' | 'code' | 'other';

/**
 * How a check was confirmed, in one word for the owner, derived from its method: ran (test,
 * command, other), seen (browser, screen), read (code: reasoned from the code, nothing ran),
 * not-checked (recorded as not verified, with why).
 */
export type CheckLabel = 'ran' | 'seen' | 'read' | 'not-checked';

/** What was changed outside version control. */
export type UntrackedTarget = 'server' | 'database' | 'service' | 'file' | 'other';

/**
 * What the human did or decided: approved, rejected or cancelled something;
 * checked something themselves; did a manual step (made an account, changed a
 * setting); supplied information or a credential; gave an instruction that
 * changes the plan.
 */
export type HumanActionCategory =
  | 'approved'
  | 'rejected'
  | 'cancelled'
  | 'checked'
  | 'manual'
  | 'supplied'
  | 'instructed'
  | 'other';

export interface RejectedOption {
  option: string;
  why: string | null;
}

interface RecordBase {
  id: string;
  sessionId: string;
  /** The goal, the criterion, what was decided, what was checked, what was changed, the question, what the human did. */
  text: string;
  /** Ids of items that prove it (criteria and verifications mostly), oldest first. Trashed items are left out. */
  evidence: number[];
  /** Order among the session's records of the same kind. */
  position: number;
  createdBy: RecordAuthor;
  updatedBy: RecordAuthor;
  createdAt: number;
  updatedAt: number;
  closedAt: number | null;
  /** Who moved it to its closing state; null while open. Always sent; optional for old fixtures. */
  closedBy?: RecordAuthor | null;
  /** Where the owner gave their word on it in Vitrine: an answer, Mark done, Looks right. */
  sentFrom?: SentFrom;
}

export interface GoalRecord extends RecordBase {
  kind: 'goal';
  state: GoalState;
}

export interface CriterionRecord extends RecordBase {
  kind: 'criterion';
  state: CriterionState;
  // Optional: older servers do not send them.
  /** The check that will show it is met, ideally a command. */
  doneWhen?: string | null;
  /** Why it is met without a check behind it, in one line. */
  na?: string | null;
}

export interface DecisionRecord extends RecordBase {
  kind: 'decision';
  state: DecisionState;
  why: string | null;
  rejected: RejectedOption[];
  /** A fact checked against the code, the data or the logs, rather than a choice. */
  finding?: boolean;
  /** Seen on the way and deliberately left: not part of this work. */
  outOfScope?: boolean;
}

export interface VerificationRecord extends RecordBase {
  kind: 'verification';
  state: VerificationState;
  method: VerificationMethod;
  /** What was seen, in a sentence or two. */
  notes: string | null;
  // How it was confirmed; every field optional, none required. Older servers send none.
  /** How it was confirmed, from the method; not-checked for a check recorded as not verified. */
  label?: CheckLabel;
  /** The exact command that was run. */
  command?: string | null;
  /** Where: a URL, a path, a host. */
  at?: string | null;
  /** Steps to reproduce it, in order. */
  steps?: string[];
  /** What should happen after the steps. */
  expect?: string | null;
  /** What the owner can do in a minute to see it themselves. */
  checkYourself?: string | null;
  /**
   * True: it was not verified, `why` says why. Stored with state 'blocked', so a build that
   * does not know the field never shows it as passed.
   */
  notVerified?: boolean;
  /** Why it was not verified. */
  why?: string | null;
  /** Why a field that would usually be given does not apply here, in one line. */
  na?: string | null;
  /** Ids of the criteria this check meets. */
  meets?: string[];
  /** How it was seen failing before the fix, in a sentence. */
  red?: string | null;
}

export interface UntrackedChangeRecord extends RecordBase {
  kind: 'untracked';
  state: UntrackedState;
  target: UntrackedTarget;
  /** Which server, database, service or path. */
  where: string;
  /** How to undo it. */
  undo: string | null;
}

export interface QuestionRecord extends RecordBase {
  kind: 'question';
  state: QuestionState;
  /** What the session does if nobody answers. */
  defaultAction: string | null;
  /** The owner's answer, in their own words; null while open. */
  answer: string | null;
  // Optional: older servers do not send them.
  /** The answers the session offered (`vitrine question --option`), in its order. */
  options?: string[];
  /** How the owner's answer from Vitrine travels to the session; null for an answer given otherwise. */
  delivery?: AnswerDelivery | null;
  // Supporting material (`vitrine question --detail --attach --tip --explain`, the ask_owner tool;
  // docs/questions.md). Optional: older servers do not send them, and a card may ignore them.
  /** A longer description, Markdown (at most 4,000 characters). */
  detail?: string | null;
  /** Per offered answer, in the order of `options` (same labels): tooltip, description, attachments. */
  choices?: QuestionChoice[];
  /** The owner may pick several options; absent or false: one. */
  multiple?: boolean;
  /** The owner may write an answer of their own; absent means true. */
  freeText?: boolean;
  /** Supporting material for the question as a whole, in the session's order. */
  attachments?: QuestionAttachment[];
  /** Until when a call of the session waits for the answer right now (ms); null when none waits. */
  waitingUntil?: number | null;
  /** How it was settled (SettledBy); null while open. Absent from older servers. */
  settledBy?: SettledBy | null;
  /** Why it was dropped, as the session or Vitrine said; null when no reason was given. */
  closedWhy?: string | null;
  // The owner changed their answer (docs/questions.md, "Changing an answer"). All absent on a
  // question answered once, and from older servers.
  /** The answers before the one in `answer`, oldest first. */
  earlier?: EarlierAnswer[];
  /** `answer` is a changed one: when the owner changed it, and why when they said. */
  change?: { at: number; why: string | null } | null;
  /** Where the owner gave `answer`; absent when nothing says (closed otherwise, an older one). */
  answerFrom?: AnswerFrom | null;
  // For an answer that comes late (docs/questions.md, "A late answer"). Absent when there is
  // nothing to say, and from older servers.
  /** What the session noted for its later self (`--remember`): shown to the owner, sent back to it alone. */
  remember?: SessionNote | null;
  /** The session went on without the answer: what it did, and why. The question stays open. */
  wentOn?: SessionNote | null;
  /** How many times the session's conversation was compacted since it asked. */
  compactions?: number;
}

/** What a session wrote about its own question, and when. */
export interface SessionNote {
  text: string;
  at: number;
}

/**
 * Where the owner gave an answer: a page on this computer, a paired phone, a linked computer, a
 * card of the Master they pressed, `vitrine answer`, or Claude Code's own question card.
 */
export type AnswerFrom = 'page' | 'phone' | 'computer' | 'master' | 'command' | 'claude';

/** An answer the owner gave before they changed it; null for a question marked answered. */
export interface EarlierAnswer {
  answer: string | null;
  at: number;
  from: AnswerFrom | null;
}

/**
 * How a question or an action item was settled, read from its record. owner: by the owner in
 * Vitrine (an answer given there, Mark done, Drop); chat: by the session from what the owner said
 * in the chat (`vitrine human --re`); session: by the session itself (`vitrine mark`, `vitrine
 * action`), with its reason in closedWhy when it gave one; archived: dropped by Vitrine because
 * its session was archived or removed (closedWhy says which); system: by Vitrine (an expiry).
 */
export type SettledBy = 'owner' | 'chat' | 'session' | 'archived' | 'system';

/** An answer a question offers, with what helps the owner pick it. */
export interface QuestionChoice {
  /** The answer as the owner picks it; the same text as in `options`. */
  label: string;
  /** One line shown on hover (at most 150 characters). */
  tip: string | null;
  /** A longer explanation, Markdown (at most 2,000 characters). */
  detail: string | null;
  attachments: QuestionAttachment[];
}

/**
 * Supporting material of a question or an option. item: an item of the question's own session
 * page (a file the session named is published there first), sent with the item as it is now (null
 * once deleted or trashed); mermaid: a diagram's source; table: a small table of text cells.
 */
export type QuestionAttachment =
  | { kind: 'item'; itemId: number; title: string | null; item?: Item | null }
  | { kind: 'mermaid'; source: string; title: string | null }
  | { kind: 'table'; columns: string[]; rows: string[][]; title: string | null };

/** A QuestionAttachment as written: an item by id (of the same session), a diagram or a table. */
export type QuestionAttachmentInput =
  | { kind: 'item'; itemId: number; title?: string | null }
  | { kind: 'mermaid'; source: string; title?: string | null }
  | { kind: 'table'; columns: string[]; rows: string[][]; title?: string | null };

/**
 * How an answer goes to the session. now: typed into its terminal as a prompt (a hosted session,
 * woken first when asleep); next: added to the next prompt the owner sends it, by Vitrine's prompt
 * hook (any session, hosted or not).
 */
export type AnswerVia = 'now' | 'next';

/**
 * Where an answer is on its way. waiting: kept for the session's next prompt; sending: being typed
 * into the session now; sent: typed and submitted (a session at work queues it as typing would);
 * delivered: Claude Code handed it to the session with a prompt (the prompt hook saw it).
 */
export type AnswerDeliveryState = 'waiting' | 'sending' | 'sent' | 'delivered';

export interface AnswerDelivery {
  /** How it goes now; a failed "now" falls back to next. */
  via: AnswerVia;
  state: AnswerDeliveryState;
  /** When it reached this state. */
  at: number;
  /** The last try to send it now that failed, and why; null when none failed. */
  failed: { at: number; reason: string } | null;
  /**
   * A call of the session was waiting for this answer (ask_owner, `vitrine question --wait`).
   * held: kept for that call (state waiting; the next prompt carries it if the call never takes
   * it); taken: the call handed it back (state delivered), so no prompt carries it. Absent: none.
   */
  wait?: 'held' | 'taken' | null;
}

/**
 * Something the human did or decided, as they reported it or as it happened
 * outside the session. The agent writes it (createdBy); the human is the actor.
 */
export interface HumanActionRecord extends RecordBase {
  kind: 'human';
  state: HumanState;
  category: HumanActionCategory;
  /** True when the session asked for it; false when the human acted on their own. */
  asked: boolean;
  /** Id of a record of the same session it concerns: a question it answers, a criterion or check it covers. */
  relatesTo: string | null;
  /**
   * What the owner said on the page of a check the session reported they did: confirmed (their
   * own word from then on), or disputed (not what they said; the record is retracted). Null until
   * they say. `createdBy` and `createdAt` keep who reported it and when. Optional: older servers
   * do not send it.
   */
  ownerWord?: { word: OwnerWord; at: number } | null;
}

/** The owner's answer to a check the session reported they did. */
export type OwnerWord = 'confirmed' | 'disputed';

/**
 * Something the session needs the owner to do outside the conversation: `text` is its title in
 * the imperative ("Post the review reply on the pull request"). Changed in place, never added
 * twice: a later call with the same `key` (in the same session, or a session of the same
 * ticket) updates it.
 */
export interface ActionRecord extends RecordBase {
  kind: 'action';
  state: ActionState;
  actionKind: ActionKind;
  /** Where to do it: a URL or a place. */
  where: string | null;
  /** Whom a message goes to. */
  to: string | null;
  /** The exact text to post or send, as written (never trimmed or reflowed). */
  draft: string | null;
  /** Why it is needed, in one line. */
  why: string | null;
  /** The session's handle for it: a short slug. */
  key: string | null;
  /** How it was settled (SettledBy); null while open. Absent from older servers. */
  settledBy?: SettledBy | null;
  /** Why it was dropped, as the session or Vitrine said; null when no reason was given. */
  closedWhy?: string | null;
}

export type WorkRecord =
  | GoalRecord
  | CriterionRecord
  | DecisionRecord
  | VerificationRecord
  | UntrackedChangeRecord
  | QuestionRecord
  | HumanActionRecord
  | ActionRecord;

interface InputBase {
  text: string;
  /** Item ids of the same session. */
  evidence?: number[];
}

/** POST /api/sessions/:id/records. Omitted fields take the kind's defaults. */
export type WorkRecordInput =
  | (InputBase & { kind: 'goal'; state?: GoalState })
  | (InputBase & {
      kind: 'criterion';
      state?: CriterionState;
      doneWhen?: string | null;
      na?: string | null;
    })
  | (InputBase & {
      kind: 'decision';
      state?: DecisionState;
      why?: string | null;
      rejected?: RejectedOption[];
      finding?: boolean;
      outOfScope?: boolean;
    })
  | (InputBase & {
      kind: 'verification';
      /** Required, except with notVerified (then blocked). */
      state?: VerificationState;
      /** Required, except with notVerified (then other). */
      method?: VerificationMethod;
      notes?: string | null;
      command?: string | null;
      at?: string | null;
      /** At most 20. */
      steps?: string[];
      expect?: string | null;
      checkYourself?: string | null;
      /** True needs `why`; the state is then blocked. */
      notVerified?: boolean;
      why?: string | null;
      na?: string | null;
      /** Criterion ids of the same session. */
      meets?: string[];
      red?: string | null;
    })
  | (InputBase & {
      kind: 'untracked';
      state?: UntrackedState;
      target: UntrackedTarget;
      where: string;
      undo?: string | null;
    })
  | (InputBase & {
      kind: 'question';
      state?: QuestionState;
      defaultAction?: string | null;
      answer?: string | null;
      options?: string[];
      detail?: string | null;
      /** Rich options; their labels become `options`. */
      choices?: {
        label: string;
        tip?: string | null;
        detail?: string | null;
        attachments?: QuestionAttachmentInput[];
      }[];
      multiple?: boolean;
      freeText?: boolean;
      attachments?: QuestionAttachmentInput[];
    })
  | (InputBase & {
      kind: 'human';
      state?: HumanState;
      category: HumanActionCategory;
      asked: boolean;
      relatesTo?: string | null;
    })
  | (InputBase & {
      kind: 'action';
      state?: ActionState;
      /** Default 'manual'. */
      actionKind?: ActionKind;
      where?: string | null;
      to?: string | null;
      draft?: string | null;
      why?: string | null;
      key?: string | null;
    });

/**
 * PATCH /api/records/:id: any of the record's own fields (the kind cannot
 * change); `evidence` replaces the list. A field of another kind is a 400.
 */
export interface WorkRecordPatch {
  text?: string;
  state?: string;
  evidence?: number[];
  why?: string | null;
  rejected?: RejectedOption[];
  finding?: boolean;
  outOfScope?: boolean;
  method?: VerificationMethod;
  notes?: string | null;
  command?: string | null;
  at?: string | null;
  steps?: string[];
  expect?: string | null;
  checkYourself?: string | null;
  notVerified?: boolean;
  na?: string | null;
  meets?: string[];
  red?: string | null;
  doneWhen?: string | null;
  target?: UntrackedTarget;
  /** An untracked change's place (text required); an action's (null clears it). */
  where?: string | null;
  undo?: string | null;
  defaultAction?: string | null;
  answer?: string | null;
  category?: HumanActionCategory;
  asked?: boolean;
  relatesTo?: string | null;
  /** The owner's answer to a check the session reported they did; only the owner's own write has it. */
  ownerWord?: OwnerWord;
  actionKind?: ActionKind;
  to?: string | null;
  draft?: string | null;
  key?: string | null;
  /** A question's or an action item's reason for being dropped (it forgets it when reopened). */
  closedWhy?: string | null;
}

/** POST /api/records/:id/close: one of the kind's closing states, and a question's answer. */
export interface RecordClose {
  state: string;
  answer?: string;
}

export interface RecordResponse {
  record: WorkRecord;
}

/**
 * One version of a record: what it said after a change. Version 1 is the record as made (for a
 * record older than versions, as it stood when they began).
 */
export interface RecordVersion {
  n: number;
  at: number;
  by: RecordAuthor;
  /** The session whose agent wrote it; null for the owner and Vitrine. */
  sessionId: string | null;
  /** The record as it was then (its evidence is today's). */
  record: WorkRecord;
}

// --------------------------------------------------------------------- to do
//
// What waits on the owner across sessions: open action items and open
// questions, and those closed recently. An open one expires `todoExpiryDays`
// after its last change; a closed action item, and an expired question, go
// for good `trashRetentionDays` after they closed. The server sweeps at start
// and every hour.
//
//   GET  /api/todo[?view=open|closed]      -> TodoResponse
//   GET  /api/records/:id/versions         -> RecordVersionsResponse
//   POST /api/todo/close        TodoClose      -> TodoCloseResponse
//   POST /api/todo/close-older  TodoCloseOlder -> TodoCloseResponse
//   POST /api/todo/reopen       TodoReopen     -> TodoReopenResponse
//   POST /api/todo/leave        TodoLeave      -> TodoLeaveResponse (404: nothing of that key)
//   POST /api/todo/later        TodoLater      -> TodoLaterResponse
//   POST /api/todo/back         TodoBack       -> TodoBackResponse

export type TodoView = 'open' | 'closed';

export interface TodoSession {
  id: string;
  name: string | null;
  /** The title given where Vitrine runs it, named before `name` (src/shared/session-title.ts). */
  givenTitle?: string | null;
  summary: string | null;
  status: SessionStatus;
  project: string | null;
  projectId: string | null;
  /** The session's own ticket: its key and work item id. */
  ticket: string | null;
  workItemId: string | null;
  /** The hosted session (Sessions page) that runs this Claude session, when there is one. */
  hostedId: string | null;
  // Optional: older servers do not send them.
  /** That hosted session's state; null when there is none. */
  hostedState?: HostedState | null;
  /** Its Claude session runs in a process outside Vitrine, so Vitrine cannot type into it. */
  liveElsewhere?: boolean;
  /** Its prompt cache (see CacheStatus); null when nothing says. */
  cache?: CacheStatus | null;
  /** Answers to its questions kept for its next prompt. */
  answersWaiting?: number;
  /** It is archived (docs/sessions.md, "Life cycle"): an answer sent now brings it back. */
  archived?: boolean;
  /**
   * Answers can no longer reach it (set on the open view's `waitingGone`): archived, or the folder
   * it ran in is gone; the latter on the open view's questions too. Absent elsewhere and from older
   * servers.
   */
  gone?: AnswerGone | null;
}

/** Why an answer waiting for a session reaches it no more (src/core/answers.ts, goneSessions). */
export type AnswerGone = 'archived' | 'folder';

export interface TodoItem {
  record: ActionRecord | QuestionRecord;
  /** Its short name in its session: a1, q2. */
  ref: string;
  /** How many versions it has. */
  versions: number;
  session: TodoSession;
  /** Open: when it expires unless changed. Null when closed. */
  expiresAt: number | null;
  /** Closed: when it goes for good; null when it stays (an answered or dropped question). */
  purgeAt: number | null;
  /** Put off by the owner until this time (TodoResponse.later). */
  laterUntil?: number | null;
  /** Put off before, and back since this time. */
  backAt?: number | null;
  /** In the closed list, an answered question whose answer cannot be changed: why. */
  fixed?: AnswerFixed | null;
}

/**
 * Something Vitrine does by itself that waits for the owner. proposed: a routine a session
 * proposed; paused: a routine that paused itself; missed: a routine's time that passed while
 * nothing ran; wake-held and carry-on: a session's wake-up, or its carrying on after a sleep of
 * the machine, that was held back; charter: a change a long-living session proposed for its charter;
 * lesson: one of its lessons that could be shared with the project's other long-living sessions.
 */
export type TodoAutomationKind =
  | 'proposed'
  | 'paused'
  | 'missed'
  | 'wake-held'
  | 'carry-on'
  | 'charter'
  | 'lesson';

export interface TodoAutomation {
  /** Its own in the list, the same from one answer to the next. */
  key: string;
  kind: TodoAutomationKind;
  title: string;
  /** Why it waits, in words; untrusted where a session wrote it. */
  why: string;
  /** Since when. */
  at: number;
  /** What it is about and what its acts name: those of its kind, the others absent. */
  routineId?: string;
  runId?: string;
  scheduleId?: string;
  hostedId?: string;
  sessionId?: string;
  /** charter: the proposed text's id (LongText). */
  textId?: string;
  /** lesson: its id, and whose memory it is in: a session's id, or a routine's. */
  lessonId?: string;
  memoryOf?: string;
}

/**
 * A dialog of Claude Code's own that a running session waits on. question: its question dialog
 * (AskUserQuestion), with the questions as the transcript has them; permission: a tool call
 * waiting for permission (shown, answered in the session); other: something else it waits on.
 */
export interface TodoDialog {
  session: TodoSession;
  kind: 'question' | 'permission' | 'other';
  /** Claude Code's own words for what it waits on ("permission prompt", "input needed"...). */
  waitingFor: string | null;
  /** question: the dialog's call and questions. */
  asking: SessionAsking | null;
  /** permission: the tool and what it wants to do, as the session page says them. */
  tool: string | null;
  action: string | null;
  /** When it started waiting; null when unknown. */
  since: number | null;
}

export interface TodoResponse {
  view: TodoView;
  /** Most recently changed first. */
  items: TodoItem[];
  /**
   * The open view: answers the owner gave that wait for their session's next prompt (or are
   * being sent now), oldest first. Absent from older servers and from the closed view.
   */
  waiting?: TodoItem[];
  /**
   * The open view: answers waiting for a session that is gone (archived, or its folder removed),
   * which wait for no prompt: no open item, shown apart with Withdraw. Their sessions carry
   * `gone`. Absent from older servers and from the closed view.
   */
  waitingGone?: TodoItem[];
  /**
   * The open view: Claude Code's own dialogs that sessions wait on now (a question, a permission
   * prompt), newest first. Absent from older servers and from the closed view.
   */
  dialogs?: TodoDialog[];
  /**
   * The open view: reminders that came due and are not done (docs/scheduling.md, "Reminders and
   * events"), overdue first (the oldest due first). Absent from older servers and the closed view.
   */
  reminders?: ReminderEntry[];
  /**
   * The open view: reviewer batches with changes waiting for the owner, one entry each, newest
   * first (docs/improvements.md, "Deciding"); none while improvements are off. Absent from older
   * servers and the closed view.
   */
  improvements?: TodoImprovements[];
  /**
   * The open view: items the owner put off, soonest back first; they are not in `items`. Absent
   * from older servers and the closed view.
   */
  later?: TodoItem[];
  /**
   * The open view: routines and held wake-ups that wait for the owner, newest first. Absent from
   * older servers and the closed view.
   */
  automation?: TodoAutomation[];
  /**
   * The open view: what sessions cannot go on without (docs/blocked.md), last hit first. Absent
   * from older servers and the closed view.
   */
  blockers?: TodoBlocker[];
  expiryDays: number;
  retentionDays: number;
  now: number;
}

export interface RecordVersionsResponse {
  recordId: string;
  /** Oldest first. */
  versions: RecordVersion[];
}

/**
 * Closes open action items and questions as the owner. done: an action done, a question
 * answered; dropped: no longer needed. Ids that are not open items are skipped.
 */
export interface TodoClose {
  ids: string[];
  state: 'done' | 'dropped';
}

/** Drops every open item not changed in the last `days` days (1 to 3650). */
export interface TodoCloseOlder {
  days: number;
}

export interface TodoCloseResponse {
  closed: number;
  /** The items closed, for Undo. Absent from older servers. */
  ids?: string[];
}

/** Opens closed items again as the owner (1 to 1,000 ids): those open already are skipped. */
export interface TodoReopen {
  ids: string[];
}

export interface TodoReopenResponse {
  reopened: number;
  /** The items opened again. */
  ids: string[];
  /** Their sessions. */
  sessions: string[];
}

/**
 * Puts open items off until a time ahead, at most a year (1 to 1,000 ids); those away already get
 * the new time. Skipped: closed ones, and a question a call of its session waits on now.
 */
export interface TodoLater {
  ids: string[];
  /** Epoch ms. */
  until: number;
}

export interface TodoLaterResponse {
  later: number;
  /** The items put off. */
  ids: string[];
  /** Their sessions. */
  sessions: string[];
}

/** Brings items that are away back now: those that are not are skipped. */
export interface TodoBack {
  ids: string[];
}

export interface TodoBackResponse {
  back: number;
  /** The items brought back. */
  ids: string[];
  /** Their sessions. */
  sessions: string[];
}

/** Leaves a missed run (it becomes skipped) or a held carry-on (cancelled), by TodoAutomation.key. */
export interface TodoLeave {
  key: string;
}

export interface TodoLeaveResponse {
  ok: true;
}

// ------------------------------------------------------------------ answers
//
// The owner answers a session's question from Vitrine: a question the session recorded
// (QuestionRecord; the answer closes it, kept in the owner's words with how it travels, see
// AnswerDelivery), or Claude Code's own question dialog on a hosted session's screen. These
// routes type into sessions, so they are the terminal bridge's, behind its checks (see "hosted
// sessions"); each takes a question's id and the owner's text, and the server looks up the
// question and its session itself.
//
//   GET    /api/hosted-sessions/answers[?session=ID]    -> AnswersResponse (not delivered yet,
//            and with a session, how it can be answered)
//   POST   /api/hosted-sessions/answers                 AnswerInput -> AnswerResponse
//   PATCH  /api/hosted-sessions/answers/:question       AnswerEdit  -> AnswerResponse
//            (the text of an answer still waiting)
//   POST   /api/hosted-sessions/answers/:question/send  -> AnswerResponse
//            (an answer still waiting, sent now)
//   DELETE /api/hosted-sessions/answers/:question       -> AnswerResponse
//            (an answer still waiting, withdrawn: the question is open again, or, for a changed
//            answer, the one before it stands again)
//   GET    /api/hosted-sessions/answers/given?session=ID -> GivenAnswersResponse
//            (what the owner answered this session, newest first)
//   POST   /api/hosted-sessions/answers/:question/change AnswerChangeInput -> AnswerResponse
//            (an answer the session has heard, changed: the session is told, once per id)
//   GET    /api/hosted-sessions/dialogs/:session        -> DialogResponse
//   POST   /api/hosted-sessions/dialogs/:session        DialogAnswerInput -> DialogAnswerResponse
//            (Claude Code's own question dialog on the session's screen)
//
// "now" answers in the background: the answer is kept first (state sending), then typed into
// the session, waking it when asleep; a `change` event follows when it is sent, or kept for the
// next prompt with the reason it could not be sent (`failed`). 409: the question is not open (or
// the answer no longer waits), 404: no such question.

export interface AnswerInput {
  /** The question's record id. */
  question: string;
  text: string;
  via: AnswerVia;
}

export interface AnswerEdit {
  text: string;
}

export interface AnswerResponse {
  item: TodoItem;
}

/** Another answer to a question whose first answer its session has heard. */
export interface AnswerChangeInput {
  text: string;
  /** What the session is told of why; one line or a few. */
  why?: string | null;
  via: AnswerVia;
  /** One per press (8 to 64 letters, digits, - and _): the same again changes and sends nothing. */
  id: string;
}

/**
 * Why an answer cannot be changed. waiting: the session has not heard it yet, so it is edited or
 * withdrawn instead; no-answer: the question closed without one; acted: a permission, whose
 * command ran or did not; plan: a plan, which the session went on from; moved: the session is on
 * another computer; folder: the folder it ran in is gone.
 */
export type AnswerFixed = 'waiting' | 'no-answer' | 'acted' | 'plan' | 'moved' | 'folder';

/** Something the owner answered a session: a question on record, or one of Claude Code's own cards. */
export interface GivenAnswer {
  /**
   * What the change route takes: the record's id, or `ask-<decision>-<n>` for a question of
   * Claude Code's own card that has no record yet.
   */
  id: string;
  kind: 'question' | 'dialog' | 'permission' | 'plan';
  /** Its short name in the session (q3); null for one without a record. */
  ref: string | null;
  /** The question and its answer. For one without a record, made from Claude Code's transcript. */
  question: QuestionRecord;
  /** When the answer that stands now was given. */
  at: number;
  /** Why no change is offered; null when it can be changed. */
  fixed: AnswerFixed | null;
  /** The tool call that asked it, and which of its questions (Claude Code's own card). */
  call: { id: string; n: number } | null;
}

export interface GivenAnswersResponse {
  /** The session as To do items carry it; null when the board lacks it. */
  session: TodoSession | null;
  /** Newest first. */
  items: GivenAnswer[];
}

/**
 * POST /api/hosted-sessions/dialogs/:session: answers the question dialog of Claude Code's that a
 * hosted session shows, typed into its terminal. `call` is the dialog's AskUserQuestion call
 * (SessionAsking.callId); `answer` an option's label, chosen, or other words, typed. The server
 * first checks that the session still waits on that call and that its screen shows that
 * question; 409 with "Open the session" otherwise. When the dialog went with the process (the
 * session slept since), the answer goes as a prompt that quotes the question.
 */
export interface DialogAnswerInput {
  call: string;
  answer: string;
}

/**
 * GET /api/hosted-sessions/dialogs/:session: the question dialog a hosted session shows now, as
 * its screen and transcript say it; null when it shows none. The answer route answers only a
 * dialog read here (or in the transcript).
 */
export interface DialogResponse {
  asking: SessionAsking | null;
}

export interface DialogAnswerResponse {
  /** dialog: chosen or typed in the dialog; prompt: sent as a prompt quoting the question. */
  how: 'dialog' | 'prompt';
}

export interface AnswersResponse {
  /** Answers not delivered yet (waiting or sending), oldest first. */
  items: TodoItem[];
  /** With `?session=`: that session as To do items carry it (how it can be answered); null when the board lacks it. */
  session?: TodoSession | null;
}

// ------------------------------------------------------------ provider sync
//
// Titles, states, CI, reviews and branches of pull requests (GitHub, GitLab)
// and work items (GitHub and GitLab issues, Jira), read from their hosts with
// read-only requests: Vitrine never writes to a provider. While a browser is
// connected the server refreshes open pull requests and unfinished work items
// of sessions active in the last three days every five minutes, and the rest
// once a day; a record whose read failed waits longer each time, and a host
// whose rate limit is spent is left alone until it resets. A run that changed
// something sends `change` naming the sessions linked to it. A work item whose
// tracker is unknown (a bare key such as PRJ-12) or has no provider (Linear)
// is never touched.
//
//   GET  /api/providers        -> ProvidersResponse
//   POST /api/providers/sync   ProviderSyncRequest -> ProviderSyncResponse
//                              (refused from another site; 409 while a run is going)

export type ProviderName = 'github' | 'gitlab' | 'jira';
/**
 * env/file: Vitrine's own secret (README: Secrets); gh/glab: that tool's login on this machine;
 * settings: a login added in Settings, Connections (Jira connections and Connections below).
 */
export type CredentialSource = 'env' | 'file' | 'gh' | 'glab' | 'settings';

export interface ProviderHost {
  provider: ProviderName;
  host: string;
  /** False: no credential was found, so its records are skipped and stay as they are. */
  configured: boolean;
  source: CredentialSource | null;
  /** Records on this host. */
  pullRequests: number;
  workItems: number;
  /** Records whose last read failed (see syncError). */
  failing: number;
  /** When calls may resume after the host's rate limit was spent; null when it is not. */
  rateLimitedUntil: number | null;
}

export interface ProviderRunCounts {
  /** Read, or asked and answered "not changed". */
  checked: number;
  /** Something the board shows changed. */
  changed: number;
  failed: number;
}

export interface ProviderRun {
  startedAt: number;
  /** Null while it runs. */
  finishedAt: number | null;
  /** background: the server's own schedule; manual: the endpoint or `vitrine sync --providers`. */
  trigger: 'background' | 'manual';
  /** HTTP requests made. */
  calls: number;
  pullRequests: ProviderRunCounts;
  workItems: ProviderRunCounts;
  /** Records left alone: no credential for their host, or its rate limit spent. */
  skipped: number;
  /** The first ten failures, such as "github.com acme/shop#7: Could not resolve to a Repository". */
  errors: string[];
}

export interface ProvidersResponse {
  /** Every host with records, and every configured one, by provider and host. */
  hosts: ProviderHost[];
  /** Work items never read: their tracker is unknown or has no provider. */
  untouched: number;
  /** True while the server refreshes on its own (a browser is connected). */
  background: boolean;
  running: boolean;
  /** The last run since the server started; null before the first. */
  lastRun: ProviderRun | null;
  now: number;
}

/** Empty: what is due now. `all`: every record. Ids: just those, due or not. */
export interface ProviderSyncRequest {
  all?: boolean;
  pullRequestIds?: string[];
  workItemIds?: string[];
}

export interface ProviderSyncResponse {
  run: ProviderRun;
}

// ---------------------------------------------------------- Jira connections
//
// A Jira site Vitrine reads tickets from: its address, an account's email and an API token, from
// the environment or secrets.env (README: Secrets), or connected in Settings and kept in
// <data>/connections.json (mode 0600, src/core/connections.ts), never in the database. A site in
// both is read with the environment's or secrets.env's login. Test connection asks the site who
// the login is (GET /rest/api/3/myself, read-only); saving checks the same first and keeps nothing
// when it fails. The API token goes one way: no answer carries it, and no message or log line does.
// Behind the same checks as every hosted-sessions endpoint (loopback, Host, Origin, the
// per-install token).
//
//   GET    /api/connections/jira                     -> JiraConnectionsResponse
//   POST   /api/connections/jira/test JiraConnectRequest -> JiraTestResponse; 400 (input) or 422
//          (the site did not accept the login) with JiraConnectError. An empty token tests the
//          login kept for that site.
//   PUT    /api/connections/jira      JiraConnectRequest -> 201 JiraConnectResponse; 400, 422 as
//          above; 409 when the site comes from the environment or secrets.env
//   DELETE /api/connections/jira/:host               -> { ok: true }; 404 none, 409 not from here

export type JiraSiteSource = 'env' | 'file' | 'settings';

export interface JiraConnection {
  /** example.atlassian.net */
  host: string;
  /** https://example.atlassian.net */
  url: string;
  /** The account's email; never its token. */
  email: string;
  /** The name Jira answered with when it was connected here; null for one from env or file. */
  account: string | null;
  /** env: the server's environment; file: secrets.env; settings: connected in Settings. */
  source: JiraSiteSource;
  /** Only a site connected in Settings is changed or removed there. */
  removable: boolean;
  connectedAt: number | null;
}

export interface JiraConnectionsResponse {
  sites: JiraConnection[];
  /** Where sites connected in Settings are kept. */
  file: string;
}

export interface JiraConnectRequest {
  /** example.atlassian.net, https://example.atlassian.net, or any page of the site. */
  site: string;
  email: string;
  /** Empty in a test: the token kept for that site. */
  token: string;
}

export interface JiraTestResponse {
  /** The name Jira knows the login by. */
  account: string;
}

export interface JiraConnectResponse {
  site: JiraConnection;
}

/** Why a login was not accepted, and the field to fix when one is to blame. */
export interface JiraConnectError {
  error: string;
  field: 'site' | 'email' | 'token' | null;
}

// ---------------------------------------------------------------- Connections
//
// Every login Vitrine reads for GitHub, GitLab and Jira, wherever it comes from, read in this
// order: the server's environment, secrets.env, connections.json (added in Settings, Connections),
// then gh's or glab's login. GitHub tokens and GitLab hosts are added, tested and removed like Jira
// sites (above, whose routes stay): tested first, nothing kept on failure, the token in no answer
// or log line, behind the same checks. Move into Vitrine copies a login from the environment or
// secrets.env into connections.json once it passes a test, and names the variables to delete; the
// environment still wins until they are deleted.
//
//   GET    /api/connections                          -> ConnectionsResponse
//   POST   /api/connections/:provider/test ConnectRequest -> JiraTestResponse; 400, 422 as for
//          Jira. An empty token tests the login kept for that host, wherever it comes from.
//   PUT    /api/connections/:provider      ConnectRequest -> 201 ConnectResponse; 400, 422; 409
//          when the host's login comes from the environment or secrets.env. An empty token keeps
//          the token of the login added here (Edit).
//   DELETE /api/connections/:provider/:host            -> ConnectionRemoveResponse; 404, 409
//   POST   /api/connections/:provider/:host/move       -> ConnectionMoveResponse; 404, 409 (not from
//          the environment or secrets.env), 422 (the test failed: nothing copied)
//
// Composio (docs/composio.md) is one more provider, `composio`, with one login at most: a project
// API key, its region and the Composio user Vitrine acts as, listed under its region's API host
// (backend.composio.dev, backend-eu.composio.dev). Its test, add and remove are the routes above
// with :provider composio; the request's `token` is the key and `region` (or `site`) us or eu.
// While the `composio` setting is off, its test and add answer 409; remove still works. Its key is
// in no answer: `keyHint` shows its first and last two characters at most.

export type ConnectionProvider = 'github' | 'gitlab' | 'jira' | 'composio';

/** env: the server's environment; file: secrets.env; settings: added here; gh, glab: their login. */
export type ConnectionSource = 'env' | 'file' | 'settings' | 'gh' | 'glab';

/** A variable that holds part of a login, by name, and where it is set. Never its value. */
export interface ConnectionVariable {
  name: string;
  where: 'env' | 'file';
}

export interface ConnectionProject {
  id: string;
  name: string;
}

export interface Connection {
  provider: ConnectionProvider;
  /** example.atlassian.net, github.com, gitlab.example.com */
  host: string;
  /** https://example.atlassian.net */
  url: string;
  source: ConnectionSource;
  /** For env and file: the variables that hold it. */
  variables: ConnectionVariable[];
  /** Jira: the account's email; null otherwise. */
  email: string | null;
  /** Who the provider says the login is: from when it was added here, or the last Test. */
  account: string | null;
  /** Why the last Test failed, in the provider's words; null when it passed or never ran. */
  problem: string | null;
  /** When the last Test ran since the server started; null: not tested yet. */
  testedAt: number | null;
  connectedAt: number | null;
  /** Added here: Edit and Remove. */
  removable: boolean;
  /** From env or file and not yet in connections.json: Move into Vitrine. */
  movable: boolean;
  /** From env or file and also in connections.json: the environment still wins. */
  copied: boolean;
  /** The projects whose repositories or ticket sources resolve to it. */
  projects: ConnectionProject[];
  /** Composio: the region its key belongs to. */
  region?: 'us' | 'eu' | null;
  /** Composio: the Composio user Vitrine acts as (vitrine_…). */
  userId?: string | null;
  /** Composio: the key's first and last two characters, never more. */
  keyHint?: string | null;
}

export interface ConnectionsResponse {
  connections: Connection[];
  /** connections.json, where logins added here are kept. */
  file: string;
}

export interface ConnectRequest {
  /** The Jira site, the GitHub host (empty: github.com) or the GitLab host (empty: gitlab.com). */
  site: string;
  /** Jira only. */
  email?: string;
  /** Empty in a test: the token kept for that host; in an edit: the token kept here. */
  token: string;
  /** Composio: us or eu; empty: the kept login's, else us. */
  region?: 'us' | 'eu';
  /** Composio: the user Vitrine acts as; empty: the kept one, else a new vitrine_… id. */
  userId?: string;
}

export interface ConnectResponse {
  connection: Connection;
}

export interface ConnectionRemoveResponse {
  ok: true;
  /** The projects that searched it and stop now. */
  projects: ConnectionProject[];
}

export interface ConnectionMoveResponse {
  connection: Connection;
  /** The variables or secrets.env lines to delete, by name: until then the environment wins. */
  delete: ConnectionVariable[];
}

// ------------------------------------------------------------- Composio apps
//
// The apps connected through Composio (docs/composio.md, "Apps"): every account at the service,
// Vitrine's own user's with Vitrine's row for it (src/core/composio/apps.ts, table composio_apps)
// holding its scope and mode, other users' read-only. On the terminal bridge with the Connections
// routes, behind the same checks. Every route answers 409 while the `composio` setting is off,
// 422 when no Composio key is kept, 404 for an app with no row, and `{ error }` in words.
//
//   GET    /api/connections/composio/apps                 -> ComposioAppsResponse
//   GET    /api/connections/composio/toolkits?q=WORDS     -> ComposioToolkitsResponse
//   POST   /api/connections/composio/apps     ComposioConnectRequest -> 201 ComposioConnectResponse
//          (422 for jira, github and gitlab: Vitrine's own connections, said in a sentence)
//   GET    /api/connections/composio/apps/:id             -> ComposioAppResponse; asks the service,
//          so the page polls it while a sign-in is pending
//   POST   /api/connections/composio/apps/:id/reconnect   -> ComposioConnectResponse
//   DELETE /api/connections/composio/apps/:id             -> ComposioAppRemoveResponse; revokes at
//          the app's provider, deletes at Composio, then forgets the row. When the service fails,
//          502 and the row stays, state `removing`, for Remove to try again
//   PUT    /api/connections/composio/apps/:id/scope  ComposioScopeRequest -> ComposioAppResponse
//   PUT    /api/connections/composio/apps/:id/mode   ComposioModeRequest  -> ComposioAppResponse

/**
 * pending: a sign-in opened and not finished (waited for two minutes); active; failed and expired
 * as Composio says (expired: Reconnect); inactive: turned off at Composio; gone: Composio no
 * longer has the account; removing: a removal began and did not finish (Remove tries again).
 */
export type ComposioAppState =
  | 'pending'
  | 'active'
  | 'failed'
  | 'expired'
  | 'inactive'
  | 'gone'
  | 'removing';

/** read: only the app's tools that read (the default); all: every tool, on the owner's request. */
export type ComposioAppMode = 'read' | 'all';

/** all: every project's sessions; projects: the named projects' sessions only. */
export type ComposioAppScope = 'all' | 'projects';

export interface ComposioApp {
  /** Vitrine's row; null for an account it has no row for (another user's, or made elsewhere). */
  id: string | null;
  /** Composio's toolkit slug: gmail, outlook. */
  toolkit: string;
  /** The toolkit's name as the catalogue gave it; the slug when not known. */
  name: string;
  /** Composio's connected-account id (ca_…); null until the service names one. */
  accountId: string | null;
  /** The account as the service names it (an address, a user name); null when it names none. */
  label: string | null;
  alias: string | null;
  state: ComposioAppState;
  /** What went wrong last, in words: a sign-in not finished, a removal the service refused. */
  problem: string | null;
  scope: ComposioAppScope;
  /** The projects of a `projects` scope; empty for `all`. */
  projectIds: string[];
  /** Their names, in the same order; an id whose project is gone shows as the id. */
  projectNames: string[];
  mode: ComposioAppMode;
  /** Vitrine's own Composio user's account: Reconnect, Remove, Scope and Mode apply to it. */
  own: boolean;
  /** Until when a pending sign-in is waited for (ms); null when none is pending. */
  linkExpiresAt: number | null;
  connectedAt: number | null;
  createdAt: number | null;
}

export interface ComposioAppsResponse {
  apps: ComposioApp[];
  /** Why the service's list could not be read; the rows then show as last known. */
  problem: string | null;
}

export interface ComposioToolkit {
  slug: string;
  name: string;
  description: string | null;
  /** Why it cannot be connected here (jira, github, gitlab); null when it can. */
  refused: string | null;
}

export interface ComposioToolkitsResponse {
  toolkits: ComposioToolkit[];
}

export interface ComposioConnectRequest {
  toolkit: string;
  /** The toolkit's name, as the catalogue showed it; the slug when absent. */
  name?: string | null;
  /** Composio's alias for the account, to tell two of one app apart. */
  alias?: string | null;
}

export interface ComposioConnectResponse {
  app: ComposioApp;
  /** Composio's sign-in page, for the tab the click reserved; null when none is needed. */
  link: string | null;
}

export interface ComposioAppResponse {
  app: ComposioApp;
}

export interface ComposioAppRemoveResponse {
  ok: true;
  /** The account's access was revoked at the app's provider before it was deleted. */
  revoked: boolean;
}

export interface ComposioScopeRequest {
  scope: ComposioAppScope;
  /** For `projects`: one at least, ids of known projects. */
  projectIds?: string[];
}

export interface ComposioModeRequest {
  mode: ComposioAppMode;
}

// ------------------------------------------------------------- data browser
//
// A read-only view of the database for the Data page: the tables, their rows,
// one row with the rows it points at and those pointing at it, and SELECT
// queries. All of it reads through a separate read-only connection. No value
// in the database is a secret (tokens live in data/secrets.env, never in a
// table, and a test keeps it so); a column named like a secret would be masked
// as "[redacted]" all the same. Every /api/data endpoint is refused from
// another site (403).
//
//   GET  /api/data/tables                        -> DataTablesResponse
//   GET  /api/data/tables/:table/rows?QUERY      -> DataRowsResponse
//   GET  /api/data/tables/:table/row?KEY=VALUE   -> DataRowResponse (404 when there is no such row)
//   POST /api/data/query   DataQueryRequest      -> DataQueryResponse
//
// rows: limit 1-500 (default 50) and offset, or page (1-based) instead of
// offset; past the last row the last page is answered; sort=COLUMN and dir=asc|desc;
// q=TEXT matches any text column (substring, any case); filter=COLUMN:OP:VALUE,
// repeatable, all must hold, OP one of eq, ne, lt, lte, gt, gte, like
// (substring), null, notnull (these two take no value). An unknown table is a
// 404, an unknown column or op a 400. row: the primary key's columns as query
// parameters, or rowid for a table without a primary key.

export type DataDialect = 'sqlite';

/** A cell: text, a number, null, or a blob shown by its size in bytes. */
export type DataValue = string | number | null | { blob: number };

export interface DataColumn {
  name: string;
  /** As declared: TEXT, INTEGER... ('' when none). */
  type: string;
  notNull: boolean;
  /** 1-based place in the primary key; 0 when not part of it. */
  primaryKey: number;
  /** The default as SQL text; null when none. */
  defaultValue: string | null;
  /** Its values are shown as "[redacted]": the name looks like a secret's. */
  masked: boolean;
}

export interface DataForeignKey {
  /** Columns of this table. */
  columns: string[];
  table: string;
  /** Columns of `table` they point at. */
  references: string[];
  /** cascade, set null, no action... */
  onDelete: string;
}

/** A foreign key of another table that points at this one. */
export interface DataReference {
  table: string;
  /** Columns of `table`. */
  columns: string[];
  /** Columns of this table they point at. */
  references: string[];
}

export interface DataTable {
  name: string;
  rows: number;
  columns: DataColumn[];
  /** Primary key columns in key order; empty for a table keyed by its rowid only. */
  primaryKey: string[];
  foreignKeys: DataForeignKey[];
  referencedBy: DataReference[];
}

/** A database's files on disk, in bytes. */
export interface DatabaseFileSizes {
  /** The database file itself. */
  main: number;
  /** Its write-ahead log: grows with writes, and shrinks back only when SQLite truncates it. */
  wal: number;
  /** The log's shared-memory index. */
  shm: number;
}

export interface DataTablesResponse {
  dialect: DataDialect;
  /**
   * The database's size on disk: the main file, its write-ahead log and the
   * log's shared-memory index (main + wal + shm, see `files`), measured at
   * the request. StorageResponse.databaseBytes is the same figure.
   */
  bytes: number;
  /** `bytes` file by file. Always sent; optional only so older fixtures compile. */
  files?: DatabaseFileSizes;
  /** By name. SQLite's own tables and full-text index internals are left out. */
  tables: DataTable[];
  now: number;
}

/** Values by column name. */
export type DataRow = Record<string, DataValue>;

export interface DataRowsResponse {
  table: string;
  columns: DataColumn[];
  rows: DataRow[];
  /** Rows matching q and the filters, before limit and offset. */
  total: number;
  limit: number;
  /**
   * Where `rows` start. An offset (or page) past the last row answers the last
   * page instead, and this says where it starts (0 when nothing matches).
   */
  offset: number;
  /** Null: the table's own order (its primary key, else rowid). */
  sort: string | null;
  dir: 'asc' | 'desc';
  now: number;
  // Always sent; optional only so older fixtures compile.
  /** The 1-based page `rows` are: offset / limit + 1. */
  page?: number;
  /** Pages of `limit` rows in all; at least 1. */
  pages?: number;
}

export interface DataRelated {
  /** outgoing: the row a foreign key of this row points at; incoming: rows whose foreign key points at this one. */
  direction: 'outgoing' | 'incoming';
  table: string;
  /** The foreign key's columns: this table's when outgoing, `table`'s when incoming. */
  columns: string[];
  /** At most 50. */
  rows: DataRow[];
  total: number;
}

export interface DataRowResponse {
  table: string;
  columns: DataColumn[];
  row: DataRow;
  /** Foreign keys of this table first, then the other tables' that point here. */
  related: DataRelated[];
  now: number;
}

export interface DataQueryRequest {
  /**
   * One SELECT, WITH or EXPLAIN statement; anything else is refused (400).
   * Text SQLite cannot parse is answered with its parser's error ('near
   * "SELEKT": syntax error'); a statement that parses but is no read with why
   * it is refused.
   */
  sql: string;
  /** Rows to return, 1-5000 (default 1000). */
  limit?: number;
}

/**
 * A refused statement or an SQL error answers 400 { error }; a query that runs
 * past the 5 s time limit is stopped and answers 504 { error: 'took longer
 * than 5 s' }.
 */
export interface DataQueryResponse {
  /** In select order; names may repeat. */
  columns: string[];
  rows: DataValue[][];
  /** Why `rows` stopped early: the row limit, or the 2 MB response cap; null when it holds them all. */
  truncated: 'rows' | 'size' | null;
  ms: number;
  now: number;
}

// ---------------------------------------------------------------- the gate
//
//   GET /api/gate      -> GateResponse: the requests the gate (src/server/gate.ts) refused since
//                         the server started, by the Host or Origin they gave; `vitrine doctor`
//                         says it in one line. Its `load`: the slow requests, loop lags and slow
//                         periodic tasks of the last hour (src/server/load-log.ts), another line.
//                         Its `traceOverAt`: when a trace last ran over, on its line "callers"

/**
 * The gate's checks that refuse, by the reason code its log and count name (src/server/gate.ts,
 * docs/architecture.md "How a request is checked"): host (1), funnel (2), proxy (3), remote (4),
 * login (5), origin (6), device (7), mac-only (8), token (9); and computer, the check of a linked
 * computer's key, between 2 and 3.
 */
export type GateCheckName =
  | 'host'
  | 'funnel'
  | 'proxy'
  | 'remote'
  | 'login'
  | 'origin'
  | 'device'
  | 'mac-only'
  | 'token'
  | 'computer';

/** One name the gate refused: a Host or Origin value, counted per check and status. */
export interface GateRefusedName {
  /**
   * The check that refused: Host (400 missing or malformed, 421 not this server), Origin (403), or
   * one of the later checks (GateCheckName).
   */
  check: GateCheckName;
  status: 400 | 401 | 403 | 421;
  /** The value as the log shows it: control characters removed, clipped; "(none)" when absent. */
  value: string;
  count: number;
  /** When the last one came (ms since 1970). */
  lastAt: number;
}

export interface GateResponse {
  /** When the server started counting (ms since 1970). */
  since: number;
  /** Every refusal since then. */
  refused: number;
  /** The most refused first; the first 50 names only, the rest counted in `others`. */
  names: GateRefusedName[];
  /** Refusals of names past the first 50. */
  others: number;
  now: number;
  /** What kept the server busy in the last hour; absent from an older server. */
  load?: ServerLoad | null;
  /**
   * When finding who made a request last took longer than its limit (src/core/vault/caller.ts; ms
   * since 1970); absent when it never did since the server started.
   */
  traceOverAt?: number;
}

// ---------------------------------------------------------------- remote access
//
// docs/remote.md. Every route but pairing's, "who am I", "forget this device", and the devices'
// list with Revoke is Mac-only (src/server/mac-only.ts) and answers only this board's own page on
// this machine.
//
//   GET  /api/remote                       -> RemoteStatusResponse: on or off, the address, why not
//   POST /api/remote/on    RemoteOnRequest -> RemoteStatusResponse (on, or off with its refusal)
//   POST /api/remote/off                   -> RemoteStatusResponse
//   POST /api/remote/pair-code             -> RemotePairCodeResponse; 409 while remote access is off
//   GET  /api/remote/devices               -> RemoteDevicesResponse; to a paired device without what
//                                             each one did (`actions` and `opened` empty)
//   POST /api/remote/devices/:id/revoke    -> RemoteDevicesResponse; 404 for no such live device; any
//                                             paired device may cut another off
//
// From a remote caller through the way in (the gate lets an unpaired one reach these two only):
//   GET  /api/remote/whoami                -> RemoteWhoamiResponse (from this machine too)
//   POST /api/remote/pair  RemotePairRequest -> RemotePairResponse and the device's cookie;
//                                             403 for a wrong, used or expired code, 429
//                                             while one caller must wait before its next try
// From a paired device only:
//   POST /api/remote/forget                -> { ok: true }: the device revokes itself

/** Why remote access cannot be turned on, or went off by itself. */
export type RemoteRefusalCode =
  | 'not-installed'
  | 'not-running'
  | 'signed-out'
  | 'no-name'
  | 'no-https'
  | 'no-login'
  | 'port-taken'
  | 'public'
  | 'unreadable'
  | 'failed'
  | 'not-verified'
  | 'changed'
  | 'certificates'
  /** Something besides remote access forwards to this server's port (a TCP forward, another port). */
  | 'forwarded';

export interface RemoteRefusal {
  code: RemoteRefusalCode;
  /** What is wrong, one sentence. */
  words: string;
  /** What to do about it, one sentence; null when nothing can be done here. */
  todo: string | null;
}

export interface RemoteStatusResponse {
  on: boolean;
  /** The address a paired device opens while on (`https://<name>`); null while off. */
  address: string | null;
  /** The Mac's remote name: the one served while on, else the one the way in reports. */
  name: string | null;
  /** The owner's login on the way in: recorded as it was turned on, else as reported. */
  login: string | null;
  /** When it was turned on (ms since 1970); null while off. */
  since: number | null;
  /** What the way in is called ("Tailscale"). */
  way: string;
  /** While off: whether it could be turned on now. */
  ready: boolean;
  /** While off: why it cannot be turned on, or why the last On failed; null when nothing is wrong. */
  refusal: RemoteRefusal | null;
  /** Why it went off by itself (the server's start found it no longer served); null otherwise. */
  offReason: string | null;
  /**
   * Off for now: the server started while it was on, and waits for the way in to answer to put it
   * on again; absent from an older server.
   */
  waiting?: boolean;
  /** The next On must first confirm that the Mac's name enters public certificate logs. */
  warnCertificates: boolean;
  /** How to stop the way in by hand: one command line. */
  offByHand: string;
  /** The last pairing code issued while on; null when none, absent from an older server. */
  code?: RemoteCodeState | null;
}

/** A pairing code as Settings tells it after it was issued, never the code itself. */
export interface RemoteCodeState {
  expiresAt: number;
  /** It still pairs a device: not used, not over. */
  live: boolean;
  /** Wrong codes typed while it was live, by any device. */
  wrongTries: number;
}

export interface RemoteOnRequest {
  /** The owner confirmed the certificate logs' warning (needed the first time only). */
  acknowledged?: boolean;
}

export interface RemotePairCodeResponse {
  /** Eight characters without look-alikes; shown as two groups of four. */
  code: string;
  expiresAt: number;
  now: number;
}

export interface RemoteDeviceAction {
  at: number;
  method: string;
  path: string;
  sessionId: string | null;
  status: number | null;
}

export interface RemoteDevice {
  id: string;
  name: string;
  pairedAt: number;
  lastSeenAt: number | null;
  revokedAt: number | null;
  /** When it stops being let in: unused for 30 days, or 90 days after it was paired. */
  expiresAt: number;
  /** Its latest writes, newest first. */
  actions: RemoteDeviceAction[];
  /** The sessions it opened last, newest first (at most 20); absent from an older server. */
  opened?: RemoteDeviceOpening[];
}

/** A paired device opened a session's terminal or its chat. */
export interface RemoteDeviceOpening {
  at: number;
  view: 'terminal' | 'chat';
  /** The id it was opened by: the terminal's record's, or the Claude session's for a chat. */
  sessionId: string;
  title: string;
}

export interface RemoteDevicesResponse {
  devices: RemoteDevice[];
  now: number;
}

export interface RemotePairRequest {
  code: string;
  /** What Settings calls the device; from its browser when empty. */
  name?: string;
}

export interface RemotePairResponse {
  device: { id: string; name: string; pairedAt: number };
}

export interface RemoteWhoamiResponse {
  /** Who the gate says is asking (src/server/gate.ts, Caller). */
  caller: 'local' | 'device' | 'unpaired' | 'outside';
  /** The paired device asking; null for any other caller. */
  device: { id: string; name: string; pairedAt: number } | null;
  /** The settings a device may never change: shown read-only on one, "only on the Mac". */
  macOnlySettings: string[];
  /**
   * The port the server listens on, on the Mac, for a paired device alone: a `localhost` link to
   * it is this Vitrine's own page. Absent from an older server and for any other caller.
   */
  port?: number;
  /**
   * The Mac's time zone (IANA), for a paired device alone: the clock times written into a prompt's
   * marker are in it. Absent from an older server and for any other caller.
   */
  zone?: string;
}

/** What kept the server busy in the last hour, as its log says it (src/server/load-log.ts). */
export interface ServerLoad {
  /** Requests answered in over 1 s. */
  slowRequests: number;
  /** Times the event loop's one-second timer fired over 500 ms late. */
  loopLags: number;
  /** Runs of a periodic task over 250 ms. */
  slowTasks: number;
  /** When the server started counting (ms since 1970): the hour is shorter before an hour has passed. */
  since: number;
  /**
   * The ten routes and periodic tasks that took the most time since the server started, the most
   * first. Absent from an older server.
   */
  busiest?: ServerBusy[];
  /**
   * The ten parts of the answers asked for most (`sessions: checks`) that took the most time since
   * the server started, the most first; their time is in their routes' too. Absent from an older
   * server.
   */
  parts?: ServerBusy[];
}

/** What the server spent on one route or one periodic task since it started. */
export interface ServerBusy {
  /**
   * A method and a route's pattern (`GET /api/sessions/:id`), a task's name (`indexer step`), or a
   * part's (`sessions: checks`).
   */
  name: string;
  /** Milliseconds in all; a request's until its answer, what it waited for included. */
  ms: number;
  /** How many requests or runs. */
  runs: number;
}

// --------------------------------------------------------- storage and backup
//
//   GET /api/storage   -> StorageResponse
//   GET /api/backup    -> a backup archive (application/x-tar, as `vitrine backup`
//                         writes it) as a download; refused from another site.
//                         HEAD: the type and file name only, no snapshot taken
//
// Sizes are bytes. An item's size counts all its files: the file, its poster
// and its thumbnail.

export interface StorageGroup {
  /** Session id, project id ('none': no project) or item kind. */
  key: string;
  /** The session's or project's name; null for kinds and unnamed sessions. */
  label: string | null;
  bytes: number;
  items: number;
}

export interface StorageItem {
  itemId: number;
  sessionId: string;
  sessionName: string | null;
  kind: ItemKind;
  title: string | null;
  bytes: number;
  createdAt: number;
  trashed: boolean;
}

export interface StorageResponse {
  /** The database's size on disk, as DataTablesResponse.bytes: main + wal + shm. */
  databaseBytes: number;
  /** `databaseBytes` file by file. Always sent; optional only so older fixtures compile. */
  databaseFiles?: DatabaseFileSizes;
  /** Everything in the files folder, orphans included. */
  filesBytes: number;
  /** Files in the folder that no item uses; nothing deletes them. */
  orphanFiles: number;
  orphanBytes: number;
  /** Most bytes first, at most 50; trashed items not counted. */
  bySession: StorageGroup[];
  /** Most bytes first; trashed items not counted. */
  byProject: StorageGroup[];
  byKind: StorageGroup[];
  /** Largest first, at most 20, trashed ones included. */
  largest: StorageItem[];
  trash: {
    items: number;
    bytes: number;
    /** What the next hourly purge deletes for good. */
    expiringItems: number;
    expiringBytes: number;
  };
  /** What a cleanup frees: the trash emptied now, and the videos old enough for the retention setting. */
  cleanup: {
    trashBytes: number;
    /** The setting; null when off. */
    videoRetentionDays: number | null;
    /** Videos the next purge moves to the trash (0 when the setting is off). */
    videos: number;
    videoBytes: number;
  };
  /** Archived sessions in the store: what Remove for good could take (docs/sessions.md). */
  archivedSessions?: number;
  now: number;
}

/** manifest.json, the first entry of a backup archive. */
export interface BackupManifest {
  format: 'vitrine-backup';
  formatVersion: 1;
  createdAt: number;
  host: string;
  /** The version of the Vitrine that wrote it (package.json). */
  vitrineVersion: string;
  /** The database's migration count (PRAGMA user_version); restore migrates older ones. */
  schemaVersion: number;
  counts: {
    sessions: number;
    items: number;
    objects: number;
    files: number;
    fileBytes: number;
    databaseBytes: number;
    /** Files of the projects' folders (`projects/`: section instructions); absent before them. */
    projectFiles?: number;
    /** The vault's file (`vault/vault.json`, sealed, as on disk) in bytes, 0 without one; absent before it. */
    vaultBytes?: number;
  };
}

// --------------------------------------------------------- hosted sessions
//
// Claude Code sessions Vitrine runs itself: the session daemon (`vitrine
// session daemon`) owns one terminal per session, which outlives the browser
// and the web server. A record is backed by a terminal now and may be backed
// by an Agent SDK chat later; either way it resumes the same Claude session.
//
// Every endpoint below needs the request to come from this machine (loopback,
// not through a proxy) or carry the board access token, its Host to be this
// server's own name, its Origin (when sent) to be this server, and the
// header X-Vitrine-Token (or ?token= on the WebSocket) to hold the per-install
// terminal token, which only the token endpoint hands out. Errors answer
// { error } with 400, 403, 404, 409 or 503 (no daemon).
//
//   GET    /api/hosted-sessions/token        -> HostedTokenResponse
//   GET    /api/hosted-sessions              -> HostedSessionsResponse
//   POST   /api/hosted-sessions              HostedSessionCreate -> HostedSessionResponse (201)
//   PATCH  /api/hosted-sessions/:id          { title }           -> HostedSessionResponse
//   PUT    /api/hosted-sessions/order        { ids }             -> HostedSessionsResponse
//   POST   /api/hosted-sessions/:id/stop                         -> HostedSessionResponse
//   POST   /api/hosted-sessions/:id/wake                         -> HostedSessionResponse
//   POST   /api/hosted-sessions/:id/backing HostedSwitchRequest  -> HostedSessionResponse
//   POST   /api/hosted-sessions/:id/branch  HostedBranchRequest  -> HostedBranchResponse (201)
//            (between a terminal and the Agent SDK, once the new process runs; 409 with why when
//            it cannot be now, or how a switch that failed left it; on this machine only)
//   POST   /api/hosted-sessions/:id/compact HostedCompactRequest -> HostedSessionResponse
//            (`/compact <focus>` typed now; 409 unless it runs and Claude is idle)
//   POST   /api/hosted-sessions/:id/fresh                        -> HostedFreshResponse (201)
//            (a new session that reads its newest handoff; 409 without one)
//   DELETE /api/hosted-sessions/:id                              -> { ok: true }
//   GET    /api/hosted-sessions/herdr                            -> HerdrImportResponse
//   POST   /api/hosted-sessions/herdr        HerdrImportRequest  -> HerdrImportResponse
//   GET    /api/hosted-sessions/herdr/installed                  -> HerdrStatusResponse
//   POST   /api/hosted-sessions/groups       SessionGroupCreate  -> SessionGroupResponse (201)
//   PATCH  /api/hosted-sessions/groups/:id   SessionGroupPatch   -> SessionGroupResponse
//   PUT    /api/hosted-sessions/groups/order SessionGroupOrder   -> SessionGroupsResponse
//   PUT    /api/hosted-sessions/groups/members SessionGroupMembers -> SessionGroupsResponse
//   DELETE /api/hosted-sessions/groups/:id                       -> SessionGroupRemoved
//   GET    /api/hosted-sessions/start/:project                   -> HostedStartResponse
//   GET    /api/hosted-sessions/start/:project/tickets           -> HostedTicketsResponse
//   GET    /api/hosted-sessions/start/:project/tickets/search?source=S&q=Q
//                                                                -> HostedTicketSearchResponse
//            (S: github or jira; Q empty: its recent open ones; Q a key: that one issue)
//   POST   /api/hosted-sessions/worktrees    HostedWorktreeCreate -> HostedWorktreeResponse (201)
//   GET    /api/hosted-sessions/resumable                        -> HostedResumableResponse
//   GET    /api/hosted-sessions/resumable/search?q=Q&limit=N     -> HostedResumableSearchResponse
//   GET    /api/hosted-sessions/folders?path=P[&files=1]         -> HostedFoldersResponse (files=1: files too)
//   GET    /api/hosted-sessions/place?path=P                     -> HostedPlaceResponse
//   GET    /api/hosted-sessions/base?folder=F&base=B             -> HostedBaseResponse
//   GET    /api/hosted-sessions/:id/replies?limit=N              -> HostedRepliesResponse (gone: no such session)
//   GET    /api/hosted-sessions/:id/terminal?token=T&cols=C&rows=R&wake=1   WebSocket
//
// The WebSocket: text frames are JSON, HostedTerminalServerMessage from the
// server and HostedTerminalClientMessage from the browser. Binary frames start
// with one type byte: from the server 2 (terminal output, write it as is) or
// 3 (a snapshot: reset the terminal, resize it to the last `size`, then write
// it); from the browser 2 (keyboard input). The first messages are
// `attached`, `size` and a snapshot; then live output. The terminal has one
// size: that of the viewer that most recently attached, resized or typed;
// every viewer is told each change with `size`. A browser that falls behind
// gets no output until it drains, then a fresh snapshot.

/** terminal: Claude Code in a terminal; chat: Claude Code through the Agent SDK, with no terminal. */
export type HostedBacking = 'terminal' | 'chat';
/** running: a process runs; exited: Claude ended or was stopped; sleeping: to resume when opened. */
export type HostedState = 'running' | 'exited' | 'sleeping';
/** How the record was made: a new session, a resumed one, or one moved over from herdr. */
export type HostedOrigin = 'new' | 'resume' | 'herdr';
/**
 * How a hosted session's last process ended. stopped: someone asked (stop, remove, the
 * daemon shutting down), whatever its exit code; exited: Claude ended on its own with code 0
 * (/exit); crashed: it ended on its own with another code or a signal (`exitCode` says which);
 * untrusted: Claude Code ended at its folder trust dialog ("No, exit"), so it never started.
 */
export type HostedExitReason = 'stopped' | 'exited' | 'crashed' | 'untrusted';
/**
 * What waits on the owner on a session's screen before Claude has a status of its own.
 * trust: Claude Code's folder trust dialog ("Is this a project you created or one you trust?").
 * shell: the login shell, started on the terminal (when its environment could not be read without
 * one), still runs its start-up files and shows something that waits, such as a question
 * (`dialogText` is its last line). Older daemons send only trust; read any other value as none.
 */
export type HostedDialog = 'trust' | 'shell';

/**
 * What holds a process, as its ancestors show (src/core/where-running.ts):
 * terminal     a terminal app (iTerm2, Terminal, WezTerm);
 * multiplexer  tmux, screen, Zellij, herdr;
 * editor       an editor's integrated terminal (VS Code, Cursor, a JetBrains IDE);
 * ssh          an SSH login on this machine;
 * background   no terminal at all, and nothing known holds it;
 * unknown      a terminal, but no program the table knows (its own name is then given).
 */
export type LiveWhereKind =
  | 'terminal'
  | 'multiplexer'
  | 'editor'
  | 'ssh'
  | 'background'
  | 'unknown';

/**
 * Where a Claude session that runs outside Vitrine runs: read from its process (Claude Code's live
 * session file names it) and that process's ancestors, once per process and kept while it lives.
 * Absent while not read yet, or when `ps` could not be asked: then only "Running elsewhere" is
 * known.
 */
export interface LiveWhere {
  kind: LiveWhereKind;
  /** The program's own name (an app's or an executable's, never a path); null when none holds it. */
  program: string | null;
  /** Its readable name ("kitty", "tmux", "VS Code"), else the program's own name; null with none. */
  name: string | null;
  /** What that program itself runs in, when known: the terminal a multiplexer is attached from, the terminal around an editor's. */
  inside: { kind: LiveWhereKind; name: string } | null;
  /** Its terminal device ("ttys003", "pts/2"); null with none. */
  tty: string | null;
  /** The Claude process. */
  pid: number;
  /** When that process started (Claude Code's live session file), ms; null when not said. */
  since: number | null;
}

/** A session of a thread as another one's row or page names it (docs/sessions.md, "Threads"). */
export interface ThreadSession {
  /** Its Claude session's id. */
  id: string;
  /** Its title; null when Vitrine does not have the session. */
  title: string | null;
  /**
   * What made the branch between the two, when it was not the owner: wake, a wake-up of the
   * original's own (`vitrine wake --as branch`). Absent for every other branch, for a session of a
   * rewind and from older servers.
   */
  by?: 'wake';
}

/** A session of a rewind (docs/sessions.md, "Rewind to before this"), and when it was. */
export interface RewoundSession extends ThreadSession {
  at: number;
}

/** The other session of a fresh start (docs/compaction.md, "Start fresh from the handoff"). */
export interface ContinuedSession {
  /** Its Claude session (`/s/<id>`); null before it has one, or when Vitrine does not have it. */
  id: string | null;
  /** Its hosted record; null when Vitrine did not run it. */
  hostedId: string | null;
  title: string | null;
  /** When the fresh one was started. */
  at: number;
}

/** GET /api/sessions/:id: how often its conversation was compacted, by whomever. */
export interface SessionCompactions {
  count: number;
  /** Older ones may have been forgotten: at least that many. */
  atLeast?: boolean;
  lastAt: number;
}

export interface HostedSession {
  id: string;
  title: string | null;
  /** The folder Claude runs in. */
  cwd: string;
  /** Learned from Claude Code's SessionStart hook; follows /clear, resume and fork. */
  claudeSessionId: string | null;
  backing: HostedBacking;
  state: HostedState;
  position: number;
  origin: HostedOrigin;
  /** What it came from: a herdr pane id for 'herdr'. */
  originRef: string | null;
  /** The terminal's process while running. */
  pid: number | null;
  exitCode: number | null;
  cols: number | null;
  rows: number | null;
  createdAt: number;
  updatedAt: number;
  startedAt: number | null;
  exitedAt: number | null;
  lastAttachedAt: number | null;
  // Always sent; optional only so older fixtures compile.
  /** When a prompt was last submitted to it (`vitrine session prompt`); null when never. */
  promptedAt?: number | null;
  /** How its last process ended; null while it never ended (or before this was recorded). */
  exitReason?: HostedExitReason | null;
  /** Claude's own status from its live session file; null when not running or not known yet. */
  status: SessionStatus | null;
  waitingFor: string | null;
  /**
   * After a plan limit it is told once to go on, a minute after the reset: its own switch
   * (POST /api/hosted-sessions/:id/carry-on-after-limit), else the setting limitCarryOn. Absent
   * from an older server.
   */
  limitCarryOn?: boolean;
  /** Viewers attached now; 0 when the daemon is not running. */
  viewers: number;
  /**
   * While it runs and Claude has no status yet: the start-up question its screen shows, which
   * waits on the owner. Null otherwise, and when the daemon is not running. Optional only so
   * older fixtures compile.
   */
  dialog?: HostedDialog | null;
  /**
   * With dialog `shell`: the last line the screen shows (the shell's question), trimmed, at most
   * 200 characters. Null otherwise; absent from older daemons.
   */
  dialogText?: string | null;
  // What the board knows of the record, added by the web server as it answers (REST only: the
  // daemon's own answers and the terminal WebSocket's messages leave these out, and so does an
  // older server). Read them as absent when missing.
  /**
   * The project its folder belongs to, as the board resolves it: its Claude session's project,
   * else the project whose checkout or worktree holds the folder. Null when no known project
   * does (the Sessions page then groups it under its folder's name).
   */
  project?: ProjectRef | null;
  /** Its Claude session's name as the board shows it (Claude Code's title for it); null when not known. */
  claudeTitle?: string | null;
  /**
   * The name the owner gave its Claude session with Rename (sessions.given_title), which the one
   * title rule reads after the record's own title (titleGiven in src/shared/session-title.ts).
   * Null when none; absent from older servers.
   */
  boardTitle?: string | null;
  /**
   * The start of its first prompt, on one line, as its transcript has it: what the Sessions list
   * calls it while nothing has given it a title. Null once it has one, and while none is known.
   */
  firstPrompt?: string | null;
  /** Ticket keys the board knows for it: its Claude session's own ticket first, each once. */
  tickets?: string[];
  /** Its Claude session's own pull request, else the one it opened (as on its board card). */
  pullRequest?: PullRequestRef | null;
  /**
   * When it last did something, in ms: the latest of its Claude session's transcript's last entry
   * (as far as the board has read it), its current status beginning while it runs, its process
   * starting here or ending here on its own or when stopped (not the daemon putting it to sleep),
   * and a prompt sent to it (`vitrine session prompt`). Claude Code's last report on its Claude
   * session (its live file's update time, which the board's "Last active" reads) counts while
   * that session runs, here or elsewhere, or while the board has not read its transcript. Its
   * creation only when none of these is known. Opening it, renaming it or a resize does not count.
   */
  activeAt?: number;
  /** While it runs: when Claude's current status began (Claude Code's statusUpdatedAt); else null. */
  statusAt?: number | null;
  /**
   * While it does not run here: its Claude session runs in a process outside Vitrine (Claude
   * Code's live session file names it and that process runs, as in herdr or another terminal).
   * Waking it is refused until that one is closed. False otherwise.
   */
  liveElsewhere?: boolean;
  /** With liveElsewhere: where that process runs, when read (see LiveWhere); else absent or null. */
  liveWhere?: LiveWhere | null;
  /** Its Claude session's prompt cache (see CacheStatus); null when nothing says. */
  cache?: CacheStatus | null;
  /**
   * Its Claude session's heavy-use flag (HeavyMark); null when not flagged. Added by the web
   * server; absent from older builds.
   */
  heavy?: HeavyMark | null;
  /**
   * How full its Claude session's context is (sessionContext in src/core/compact.ts, the reading
   * and window its compaction reminders use): tokens after the newest reply or compaction, the
   * window they are counted in, and when the transcript was last written. Null when nothing says.
   * Added by the web server; absent from older builds.
   */
  context?: { tokens: number; window: number | null; at: number | null } | null;
  /**
   * The first sentence of the last thing it said, plain text of about 90 characters, while it rests
   * (idle, waiting or asleep) and the setting `sessionLastWords` is on; null otherwise. Added by
   * the web server; absent from older builds.
   */
  lastWords?: string | null;
  /**
   * It may have stopped before the end: its last turn, less than a day old, ended on a message that
   * only promises work, with nothing asked, left running or scheduled (src/core/last-turn.ts). `at`:
   * when it said so. Null otherwise, and while the setting `sessionStoppedEarly` is off. Added by
   * the web server; absent from older builds.
   */
  stoppedEarly?: { at: number | null } | null;
  /**
   * What it cannot go on without (docs/blocked.md), the one hit last; null when nothing blocks it.
   * It outranks working and resting. Absent from older servers.
   */
  blocker?: SessionBlocker | null;
  /** How often something it tried was refused today. Absent when nothing was. */
  blockedToday?: number;
  // Its life cycle (docs/sessions.md, "Life cycle"). Read from the record by the daemon and,
  // for an older daemon's answers, added by the web server; absent from older builds.
  /** The owner's Keep awake switch: never put to sleep for being idle. */
  keepAwake?: boolean;
  /** When a rule or the owner last put it to sleep, and why; null when nothing did since. */
  sleptAt?: number | null;
  sleptWhy?: HostedSleptWhy | null;
  /** It is on its way to a linked computer, or from one; absent while it is not. */
  moving?: SessionMove;
  /** When it was archived, and why; null while it is not archived. */
  archivedAt?: number | null;
  archivedWhy?: ArchivedWhy | null;
  /** The session whose command archived it (`owner` in archivedWhy); absent when none did. */
  archivedFrom?: SessionSender | null;
  /** Other sessions whose worktree changes the same files (docs/worktrees.md); null when none. */
  overlaps?: WorktreeOverlap[] | null;
  /** When the daemon resumed it by itself after a forced restart (rule C); null otherwise. */
  restartResumedAt?: number | null;
  /** That restart cut it off in the middle of a turn: "Interrupted while working". */
  cutBusy?: boolean;
  // Sent by daemons that queue wakes (Hello.features has 'wake-queue'); absent from older ones.
  /** A wake waits its turn: how many go first (0: it starts now). Null when none waits. */
  wakeAhead?: number | null;
  /** Why the last queued wake could not start it (the folder is gone, it runs elsewhere). */
  wakeError?: string | null;
  /** When someone last typed into its terminal (this daemon run); null when nobody has. */
  inputAt?: number | null;
  /** Answers to its Claude session's questions kept for its next prompt (see AnswerDelivery). */
  answersWaiting?: number;
  /**
   * Whether its permission prompts are accepted by themselves (docs/chat.md), its switch and how
   * many were. Added by the web server; absent from older ones.
   */
  autoAccept?: HostedAutoAccept | null;
  /**
   * Its permission prompts are declined while the person is away (docs/chat.md): true, or false for
   * one left waiting (`declineExcept`). Null while the setting is off; absent from older servers.
   */
  declinedWhenAway?: boolean | null;
  /**
   * The group the owner put it in on the Sessions list (SessionGroup); null in none. Added by the
   * web server; absent from older ones.
   */
  groupId?: string | null;
  /**
   * The team it is in (TeamBrief), its part there and its own word on its work; null in none. Added
   * by the web server; absent from older ones, and while teams are off.
   */
  team?: HostedTeam | null;
  /** Its Claude session's icon (Session.icon). Added by the web server; absent from older ones. */
  icon?: IconChoice | null;
  /**
   * The wake-ups it asked for that are pending, due or held (docs/scheduling.md), soonest first.
   * Added by the web server; absent from older ones.
   */
  wakeUps?: WakeUpView[];
  /**
   * What it asked for itself and still waits for its turn to end: sleep or archive. Added by the
   * web server; absent from older ones, null when it asked for nothing.
   */
  selfControl?: SelfControlView | null;
  /**
   * Set while it is long-living (docs/long-living.md); null for a short-living one. Added by the web
   * server; absent from older ones.
   */
  long?: LongMark | null;
  /**
   * Its carry-on held after the Mac slept (docs/scheduling.md, "After the Mac slept"), the newest
   * when there are several: its Carry on is offered in the row's menu and the palette. Added by
   * the web server; absent from older ones, null when none is held.
   */
  carryOn?: CarryOnView | null;
  /**
   * The routine whose run started or prompted it last (docs/scheduling.md, "Routines"). Added by
   * the web server; absent from older ones and for a session no routine ran.
   */
  routine?: HostedRoutineMark | null;
  // Its thread (docs/sessions.md, "Threads"), added by the web server for a session branched from
  // another one; absent for every other session and from older servers.
  /** The Claude session it was branched from, kept when Vitrine does not have that one. */
  parentId?: string | null;
  /** The same, with its title (null when Vitrine does not have it). */
  branchOf?: ThreadSession | null;
  /** The thread's first session, by its Claude session id: `parentId` unless that is a branch too. */
  threadRoot?: string | null;
  /** When it was branched, as near as is known. */
  branchedAt?: number | null;
  /** The sessions it went on from by Rewind to before this, kept as they were, the newest first. */
  rewoundFrom?: RewoundSession[];
  /** When it last wrote a handoff with `vitrine compact`: Start fresh reads it. Absent from older servers. */
  handoffAt?: number | null;
  /** The newest session started fresh from its handoff; absent when none was. */
  continuedIn?: ContinuedSession;
  /**
   * The start options it was made with (src/shared/start-options.ts), applied at each start of
   * its terminal: only those other than Claude Code's own default; null or absent when none (and
   * from daemons without the 'start-options' feature, which apply none).
   */
  startOptions?: HostedStartOptions | null;
  /**
   * What the daemon knows of a session it runs through the Agent SDK (backing 'chat'). Null or
   * absent for one in a terminal, for one that does not run, and from daemons without the 'sdk'
   * feature.
   */
  sdk?: HostedSdkState | null;
}

/** The live state of a session run through the Agent SDK. */
export interface HostedSdkState {
  /** A turn runs. */
  turn: boolean;
  /** Requests waiting on the owner. */
  pending: number;
  /** The permission mode and model in effect; null or absent while not known. */
  mode?: string | null;
  model?: string | null;
  /** Background tasks still running. */
  background?: number;
  /** Why it last failed, in words; null or absent when it did not. */
  error?: string | null;
}

// The contract of a session run through the Agent SDK, between the session daemon, the server and
// the page (docs/sessions.md, "The contract"). The calls and the attach view that carry these
// shapes are in src/daemon/protocol.ts. All of it is JSON; what the SDK types itself is `unknown`
// here, so that the page needs none of the SDK's types.

/**
 * The whole live state, as the daemon tells an attached server. HostedSession.sdk, the row's
 * field, is its subset: what a list needs. `mode` is the SDK's own word (`default`, where the
 * start options say `manual`).
 */
export interface SdkState extends HostedSdkState {
  mode: string | null;
  model: string | null;
  error: string | null;
  /** Messages sent that Claude has not read yet. */
  queued: number;
  /** Those messages, the next one first; absent from a daemon that only counts them. */
  queuedMessages?: SdkQueued[];
  /** The Claude session's id; null until Claude Code said it. */
  sessionId: string | null;
  /** The `claude` process; null while none runs. */
  pid: number | null;
}

/** A message sent to a session through the Agent SDK that Claude has not read yet. */
export interface SdkQueued {
  /** Its id, for sdkWithdraw (and in the transcript once read). */
  uuid: string;
  text: string;
}

/** One message of the SDK, as it came. */
export interface SdkRelayed {
  /**
   * Counts from 1 for each session, through its sleeps, for as long as the daemon runs. A
   * restarted daemon starts over: after a reconnect to one (Hello.startedAt differs) ask from 0.
   */
  seq: number;
  /** When the daemon got it. */
  at: number;
  /** The SDKMessage, unchanged. */
  message: unknown;
}

/**
 * A request the daemon holds until it is answered: what the SDK's `canUseTool` was asked (tool),
 * an MCP server's question (elicitation), or a dialog of Claude Code's own (dialog; only of a kind
 * in src/shared/refusal.ts). A key the SDK left undefined is absent. ChatRequest is the card the
 * server makes of it.
 */
export interface SdkHeld {
  requestId: string;
  kind: 'tool' | 'elicitation' | 'dialog';
  /** elicitation: the MCP server's name; dialog: its kind, as Claude Code names it. */
  tool: string;
  /** The tool's input as it came; elicitation: the SDK's ElicitationRequest; dialog: its payload. */
  input: Record<string, unknown>;
  /** When it reached the daemon; the wait before accepting it by itself counts from here. */
  arrivedAt: number;
  toolUseID?: string;
  /** The SDK's PermissionUpdates; an "always" gives them back as they are. */
  suggestions?: unknown[];
  title?: string;
  displayName?: string;
  description?: string;
  blockedPath?: string;
  decisionReason?: string;
  /** The subagent that asks; absent for the session itself. */
  agentID?: string;
  defaultToNo?: boolean;
  suppressAlwaysAllowRule?: boolean;
  matchedAskRule?: { source: string; toolName: string; ruleContent?: string };
  /** Only a person may answer it. The SDK passes it, though its types leave it out. */
  requiresUserInteraction?: boolean;
  /** Whatever else the SDK passed (`mcpServer`, a key newer than this build), by its own name. */
  extra?: Record<string, unknown>;
}

/**
 * The answer to a held request: for a tool the SDK's PermissionResult, for an elicitation its
 * ElicitationResult, for a dialog its UserDialogResult.
 */
export type SdkAnswerResult =
  | {
      behavior: 'allow';
      /**
       * Send it always, the input unchanged when nothing changed it: older Claude Code refuses an
       * allow without it. The daemon puts the held input in when it is absent.
       */
      updatedInput?: Record<string, unknown>;
      /** From SdkHeld.suggestions. */
      updatedPermissions?: unknown[];
    }
  | {
      behavior: 'deny';
      message: string;
      /** Stop the turn too. */
      interrupt?: boolean;
    }
  | { action: 'accept' | 'decline' | 'cancel'; content?: Record<string, unknown> }
  | { behavior: 'completed'; result: 'retry_fallback' | 'edit_prompt' }
  | { behavior: 'cancelled' };

/**
 * How a held request ended. answered: by sdkAnswer, from any server; cancelled: the SDK withdrew
 * it (the turn was interrupted); lost: Claude ended or was stopped with it unanswered.
 */
export type SdkSettledHow = 'answered' | 'cancelled' | 'lost';

/** What sdkControl may call on the running session, each with its arguments in the SDK's order. */
export interface SdkControlArgs {
  /** Stops the turn; held requests are cancelled, queued messages still run. */
  interrupt: [];
  /** The SDK's own word: `default`, not `manual`. */
  setPermissionMode: [mode: string];
  /** Null: Claude Code's default. */
  setModel: [model: string | null];
  /** A background task's id. */
  stopTask: [taskId: string];
  supportedCommands: [];
  /** summary: from the last reply's usage and Claude Code's own estimates, with nothing asked of the API. */
  getContextUsage: [] | [{ detail: 'summary' | 'full' }];
  /**
   * The files Claude changed since a prompt, back to how they were at it: its uuid. `dryRun`: says
   * what would change and changes nothing. From daemons with the feature `sdk-files`.
   */
  rewindFiles: [messageId: string, how: { dryRun: boolean }];
}

export type SdkControlMethod = keyof SdkControlArgs;

/**
 * GET /api/hosted-sessions/:id/sdk/files?at=: what Restore files would change in a session through
 * the Agent SDK: the files Claude changed with its tools since the prompt `at` (its uuid). Asking
 * changes nothing. 409, in words, while it cannot be asked (asleep, working, an older daemon).
 */
export type SdkFilesPreview =
  | {
      can: true;
      /** By their path in the session's folder, or whole when outside it; the first 200. */
      files: string[];
      /** All of them. */
      count: number;
      /** Lines that come back and lines that go. */
      insertions: number;
      deletions: number;
      /** What was shown, for the POST. */
      seen: string;
    }
  /** There is nothing to put back, or no copy to put back from. */
  | { can: false; why: string };

/** POST /api/hosted-sessions/:id/sdk/files: puts them back, when they are still what was `seen`. */
export interface SdkFilesRestoreInput {
  at: string;
  seen: string;
}

export interface SdkFilesRestored {
  restored: number;
  /** Files left as they are: behind a link, or no plain file. */
  left: number;
}

/**
 * What fills a session's context, part by part, in the order the page draws them. system: Claude
 * Code's own prompt; tools: its built-in tools; mcp: the tools and instructions of MCP servers;
 * agents: the subagents it may start; skills; memory: memory and instruction files (CLAUDE.md);
 * messages: what was said and the calls made; results: what the tools answered; other: what fits
 * none of them; reserve: room Claude Code keeps for compacting; free: what is left.
 */
export type ContextPartKey =
  | 'system'
  | 'tools'
  | 'mcp'
  | 'agents'
  | 'skills'
  | 'memory'
  | 'messages'
  | 'results'
  | 'other'
  | 'reserve'
  | 'free';

export interface ContextPart {
  key: ContextPartKey;
  tokens: number;
}

/**
 * GET /api/hosted-sessions/:id/context: what fills its context, as Claude Code itself counts it.
 * Only a running session through the Agent SDK can be asked; any other answers `known: false` with
 * why, and nothing is estimated. Asking changes nothing and costs nothing.
 */
export type SessionContextParts =
  | {
      known: true;
      /** Each part once, none empty. */
      parts: ContextPart[];
      /** All but `reserve` and `free`. */
      total: number;
      window: number;
      /** False when Claude Code did not say how much of the messages are tool results. */
      split: boolean;
      at: number;
    }
  | {
      known: false;
      /**
       * terminal: Claude Code tells it only in the session's own terminal (/context); asleep: it
       * does not run; failed: it was asked and did not say, `error` in words.
       */
      why: 'terminal' | 'asleep' | 'failed';
      error?: string;
    };

/** One sdkControl call: a method with its own arguments. */
export type SdkControlCall = {
  [M in SdkControlMethod]: { method: M; args: SdkControlArgs[M] };
}[SdkControlMethod];

/** A part of a message sent to Claude, as the Messages API takes it. */
export type SdkContentBlock =
  | { type: 'text'; text: string }
  | {
      type: 'image';
      source: {
        type: 'base64';
        media_type: 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp';
        data: string;
      };
    };

/** next: read in the running turn, after its tool calls, else in the next; now: interrupts it. */
export type SdkPriority = 'now' | 'next';

/** What an attach with `view: 'sdk'` streams, beside `attached`, `state`, `exit` and `removed`. */
export type SdkFrame =
  | ({ t: 'sdk' } & SdkRelayed)
  | { t: 'sdk-request'; request: SdkHeld }
  /** Sent to every viewer, the one that answered included. `why`: in words, when not answered. */
  | { t: 'sdk-settled'; requestId: string; how: SdkSettledHow; why?: string }
  | { t: 'sdk-state'; state: SdkState }
  /** Messages are missing here: the ring no longer holds what was asked. Read the transcript. */
  | { t: 'sdk-gap' };

/** `claude --permission-mode`'s modes (src/shared/start-options.ts). */
export type StartPermissionMode =
  | 'manual'
  | 'acceptEdits'
  | 'plan'
  | 'auto'
  | 'dontAsk'
  | 'bypassPermissions';

/** `claude --effort`'s levels. */
export type StartEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/**
 * How Claude Code is started for one hosted session, beyond its folder, prompt and model: each
 * field absent or null is Claude Code's own default (no flag). Checked by the daemon before any
 * reaches the command line.
 */
export interface HostedStartOptions {
  permissionMode?: StartPermissionMode | null;
  effort?: StartEffort | null;
  /** Absolute folders Claude may also work in (`--add-dir`), at most 8. */
  addDirs?: string[] | null;
}

/**
 * A wake-up a hosted session asked for (`vitrine wake`), as the pages show it: when, its note,
 * how the session will be woken and what that will read again. docs/scheduling.md.
 */
export interface WakeUpView {
  /** w- and eight hex digits. */
  id: string;
  /** When it is due (ms). */
  at: number;
  note: string;
  /**
   * How the session will be woken: same (as it is), compacted (compacted before it sleeps), fresh
   * (a new session in the same folder), branch (a branch of it, itself left as it is), start (a
   * session it wanted to start, held back until the plan has room). A later build may send another
   * word: show it as same.
   */
  as: string;
  /** Who chose how: the session with --as, or the context rule. */
  by: 'session' | 'rule';
  /**
   * active: pending, or due and waiting (`why`: working, draft, starting, at-once, starts, clock);
   * queued: due, and also rides on the session's next prompt (`why`: waits-on-you, working); held:
   * waits for the owner (`why`: off, missed, elsewhere, day-spend, wake-spend, failed).
   */
  state: 'active' | 'queued' | 'held';
  why: string | null;
  /** Which wake-up this is in a row with no word from the owner (1 for the first). */
  chain: number;
  /** When it was set, and by whom: session (the session itself). */
  setAt: number;
  setBy: string;
  /** The session sleeps until then (put to sleep once the turn that asked ended). */
  sleeps: boolean;
  /** What the wake will read again, as things stand now; null when nothing says. */
  forecast?: WakeForecast | null;
  /**
   * Vitrine made it because a plan limit stopped the session (docs/scheduling.md, "After a plan
   * limit"): when it stopped, and the window as Claude Code names it.
   */
  limit?: { stoppedAt: number; window: string | null };
  /** Until when the plan's kept share holds it (`why`: plan-share); null when not known. */
  heldUntil?: number | null;
  /** What it waits for in place of a time; `at` is its last moment until it has happened. */
  waits?: WakeWaitView;
}

/** What a wake-up waits for, and what the last look at it saw. */
export interface WakeWaitView {
  /** In words, after "waits for": the checks of pull request 12, “make smoke” to succeed. */
  for: string;
  /** command, file, session, pull, run; a later build may send another word. */
  kind: string;
  /** Its last moment (ms): the session is woken then anyway, and told it did not happen. */
  until: number;
  looks: number;
  lookedAt: number | null;
  /** What the last look saw, a command's last lines on lines of their own; null before one. */
  said: string | null;
  /** The last look could not be made: `said` is why. */
  trouble: boolean;
  /** How the wait ended: happened, never (it cannot any more), time (its last moment came); null while it goes on. */
  result: 'happened' | 'never' | 'time' | null;
  /** The whole check command, for kind command. */
  command?: string;
}

export interface WakeForecast {
  /** The context the wake reads again at full price: 0 when the cache will still be alive. */
  tokens: number | null;
  /** The cache will still be alive at the wake time. */
  warm: boolean;
  /** What that costs at list price; null when the model's price is not known. */
  usd: number | null;
}

/**
 * POST /api/hosted-sessions/wake-ups/:id/cancel (the owner cancels a wake-up) and .../:id/now (the
 * owner wakes the session with its note now, whatever the caps). Bridge routes: they get its
 * checks.
 */
export interface WakeUpResponse {
  wakeUp: WakeUpView | null;
  /** The session as it is after it, when it is hosted. */
  session?: HostedSession | null;
}

/**
 * A carry-on after the Mac slept mid-response (docs/scheduling.md, "After the Mac slept"): one per
 * error entry Claude Code wrote, typed by the clock, or held for the owner's Carry on.
 */
export interface CarryOnView {
  id: string;
  /** held: waits for the owner's Carry on; done: typed. */
  state: 'held' | 'done';
  /** Why it is held: cache-gone, wake-spend, carry-ons, off, day-spend; null once typed. */
  why: string | null;
  /** When Claude Code wrote that the Mac slept mid-response (the error entry's time). */
  stoppedAt: number;
  /** When it was typed; null while held. */
  at: number | null;
  /** Who typed it: the clock, or the owner's Carry on; null while held. */
  by: 'clock' | 'owner' | null;
  /** The cache when typed: warm (read at the cached price) or gone; null while held. */
  cache: 'warm' | 'gone' | null;
  /** The context carrying on reads; null when unknown. */
  tokens: number | null;
  /** What reading it again with the cache gone costs at list price; null when unknown. */
  coldUsd: number | null;
}

/**
 * POST /api/hosted-sessions/after-sleep/:id/carry-on (the owner's Carry on for a held one: the
 * prompt typed once now, whatever the cache and the caps). A bridge route: it gets its checks.
 */
export interface CarryOnResponse {
  carryOn: CarryOnView | null;
  /** The session as it is after it. */
  session?: HostedSession | null;
}

/**
 * A group the owner made inside a project on the Sessions list, to put sessions in and fold
 * (src/core/session-groups.ts). One level under a project today.
 */
export interface SessionGroup {
  id: string;
  /** The list's project key: `p:<project id>`, or `f:<folder name>` for a folder no project holds. */
  projectKey: string;
  /** The group it sits in; null: right under its project (nesting is not offered yet). */
  parentId: string | null;
  name: string;
  /** Its place among its project's groups, from 0. */
  position: number;
  createdAt: number;
}

/**
 * POST /api/hosted-sessions/groups: a new group, with these sessions moved into it. `id` and
 * `position` put a removed group back as it was (Undo).
 */
export interface SessionGroupCreate {
  projectKey: string;
  name: string;
  sessions?: string[];
  id?: string;
  position?: number;
}

/** PATCH /api/hosted-sessions/groups/:id: its new name. */
export interface SessionGroupPatch {
  name: string;
}

/** PUT /api/hosted-sessions/groups/order: a project's groups in their new order. */
export interface SessionGroupOrder {
  projectKey: string;
  ids: string[];
}

/** PUT /api/hosted-sessions/groups/members: these sessions into a group; null: out of theirs. */
export interface SessionGroupMembers {
  sessions: string[];
  group: string | null;
}

export interface SessionGroupResponse {
  group: SessionGroup;
}

export interface SessionGroupsResponse {
  groups: SessionGroup[];
}

/** DELETE /api/hosted-sessions/groups/:id: the group removed, and the sessions it held. */
export interface SessionGroupRemoved {
  group: SessionGroup;
  sessions: string[];
}

// ------------------------------------------------------------------------ teams
// A team is hosted sessions that work on one goal, with one lead at most (src/core/teams.ts,
// docs/teams.md). On the bridge, with its checks; every write is the owner's, a session has
// `vitrine team`.
//
//   GET    /api/teams/:id                         -> TeamResponse
//   POST   /api/teams          TeamCreate         -> TeamResponse (201)
//   PATCH  /api/teams/:id      TeamPatch          -> TeamResponse
//   PUT    /api/teams/:id/members TeamMembersPut  -> TeamResponse
//   DELETE /api/teams/:id                         -> TeamResponse (dissolved; its sessions stay)
//   POST   /api/teams/:id/messages  TeamSend      -> TeamSent (201)
//   POST   /api/teams/:id/pause     TeamPausePost -> TeamResponse
//   POST   /api/teams/:id/go-on                   -> TeamResponse
//   PATCH  /api/teams/:id/limits    TeamLimits    -> TeamResponse (on this computer alone)

export type TeamRole = 'lead' | 'member';
/** A member's own word on its work. */
export type TeamWord = 'on' | 'blocked' | 'done';
export type TeamMadeBy = 'owner' | 'master' | 'session';

/** A hosted session's place in its team, on its row. */
export interface HostedTeam {
  id: string;
  role: TeamRole;
  word: TeamWord | null;
  /** What it said with its word. */
  said: string | null;
}

export interface TeamBrief {
  id: string;
  name: string;
  goal: string | null;
  /** Null: the default mark. */
  icon: IconChoice | null;
  madeBy: TeamMadeBy;
  /** Its lead's hosted session; null for a team without one. */
  leadId: string | null;
  /** How many sessions are in it now, archived ones too. */
  members: number;
  position: number;
  createdAt: number;
  /** Nothing starts by itself in its sessions while it is set. Absent from older servers. */
  paused?: TeamPause | null;
}

export interface TeamPause {
  at: number;
  /** vitrine: the day's budget is used up; it goes on by itself the next day. */
  by: 'owner' | 'session' | 'vitrine';
  why: string | null;
}

export type TeamMessageKind = 'task' | 'message' | 'report';
/** with-next: given with the session's next prompt; dropped: it reaches nobody any more. */
export type TeamMessageState = 'waits' | 'typing' | 'typed' | 'with-next' | 'refused' | 'dropped';

/** What one session, or the owner, wrote to one session of the team. */
export interface TeamMessage {
  id: string;
  /** One press or command: what went to many has it in common. */
  batch: string;
  kind: TeamMessageKind;
  from: { by: 'owner' | 'session'; hostedId: string | null; title: string | null };
  to: { hostedId: string; title: string | null };
  text: string;
  state: TeamMessageState;
  /** Why it waits, was refused or dropped: a word of TeamMessageWhy, or a sentence. */
  why: string | null;
  createdAt: number;
  /** When it got to where it is. */
  at: number;
}

/** What a team's sessions cost at list price, from the day each joined. */
export interface TeamCost {
  todayUsd: number;
  sinceUsd: number;
  /** Today, in turns the owner did not start: what the budget counts. */
  byItselfUsd: number;
  /** Its part of what every session here cost in the last 7 days, 0 to 1; null: nothing did. */
  weekShare: number | null;
  /** By hosted session: the same per member. */
  members: Record<string, { todayUsd: number; sinceUsd: number }>;
}

export interface TeamLimits {
  /** How many sessions that its sessions started run at once; null: the setting for each alone. */
  maxRunning?: number | null;
  /** The most its sessions spend a day in turns the owner did not start; null: no such limit. */
  budgetUsd?: number | null;
}

/** A message from the owner's page. `to`: a hosted session of the team, its lead, or all. */
export interface TeamSend {
  text: string;
  to: 'all' | 'lead' | { hostedId: string };
  /** As a task: recorded as what the session is to do. */
  task?: boolean;
  /** Wakes those asleep; without it it is typed once they run again. */
  wake?: boolean;
  sendId?: string;
}

export interface TeamSent {
  messages: TeamMessage[];
}

export interface TeamPausePost {
  /** Interrupts what works now as well (Esc to each). */
  interrupt?: boolean;
}

export interface TeamMember extends HostedTeam {
  /** Its hosted session; the state and the rest of it are on that row. */
  hostedId: string;
  /** Its Claude session, whose page can be opened; null before it has one. */
  sessionId: string | null;
  title: string;
  /** Who put it in: `start` when a session of the team started it. */
  addedBy: TeamMadeBy | 'start';
  task: string | null;
  taskAt: number | null;
  wordAt: number | null;
  joinedAt: number;
  leftAt: number | null;
  /** Why it left: taken out, by itself, moved to another computer, the team ended, or another team. */
  leftWhy: 'owner' | 'self' | 'moved' | 'dissolved' | 'other-team' | null;
  /** The start of what Claude last wrote in it; null when nothing is known. */
  lastWords: string | null;
}

export interface TeamResponse {
  team: TeamBrief & { dissolvedAt: number | null; madeByTitle: string | null };
  /** Who is in it: the lead first, then as they joined. */
  members: TeamMember[];
  /** Who was, the last to leave first. */
  past: TeamMember[];
  /** The most sessions one team may have (the setting teamMembersMax). */
  most: number;
  /** The newest first, at most 100. This and the next two: absent from older servers. */
  messages?: TeamMessage[];
  cost?: TeamCost;
  limits?: Required<TeamLimits>;
}

/** A new team with these sessions in it, each taken out of the team it was in. */
export interface TeamCreate {
  name: string;
  goal?: string | null;
  icon?: IconChoiceBody | null;
  members?: string[];
  lead?: string | null;
}

/** What changes; `dissolved: false` brings a dissolved team back with who was in it at the end. */
export interface TeamPatch {
  name?: string;
  goal?: string | null;
  icon?: IconChoiceBody | null;
  dissolved?: false;
}

/** Hosted sessions put in or taken out, and the lead (null: none). */
export interface TeamMembersPut {
  add?: string[];
  remove?: string[];
  lead?: string | null;
  /**
   * Undo of taking `add` out: each one's stay goes on as it was, with who had added it, in place of
   * a new one. An older server ignores it.
   */
  undo?: boolean;
}

/**
 * Why a hosted session was put to sleep, when a rule or the owner did it: idle, the idle rule
 * (sessionSleepAfterHours); archived, archiving stopped it; wake-up, it sleeps until a wake-up it
 * asked for (docs/scheduling.md); asked, it put itself to sleep (vitrine session sleep). Older pages
 * show an unknown reason as plain Sleeping.
 */
export type HostedSleptWhy = 'idle' | 'archived' | 'wake-up' | 'asked';

/**
 * Why a session was archived: owner, the owner's Done (or the board's Archive), or another
 * session's `vitrine session archive`, which archivedFrom then names; untouched, nobody
 * touched it for sessionArchiveAfterDays; gone, it ran in a temporary folder that no longer exists;
 * self, it archived itself (vitrine session archive); routine, the session of a routine's run past
 * those the routine keeps.
 */
export type ArchivedWhy = 'owner' | 'untouched' | 'gone' | 'self' | 'routine';

/** What a session may ask for itself: to go to sleep, or to be archived. */
export type SelfControlAction = 'sleep' | 'archive';

/**
 * What a session asked for itself and the server does once its turn has ended (docs/sessions.md,
 * "A session ends itself"). The owner takes it back with POST
 * /api/hosted-sessions/self-control/:id/cancel, answered with SelfControlResponse; no route asks
 * for one, only the session's own command on this machine does.
 */
export interface SelfControlView {
  id: string;
  action: SelfControlAction;
  /** Its one line on why (archiving: what was finished); null when it gave none. */
  why: string | null;
  /** When it asked. */
  at: number;
}

export interface SelfControlResponse {
  selfControl: SelfControlView | null;
}

/**
 * POST /api/hosted-sessions/:id/compact: the owner compacts a session from its menu. Typed through
 * the daemon's prompt call as `/compact <focus>` (or `/compact` alone), only while it runs, its
 * Claude is idle and no compaction of it is already scheduled (`vitrine compact`).
 */
export interface HostedCompactRequest {
  /** One line the summary should keep in view, at most 500 characters; empty for none. */
  focus?: string | null;
}

/** POST /api/hosted-sessions/:id/backing: the kind to move the session to. */
export interface HostedSwitchRequest {
  to: HostedBacking;
}

/**
 * POST /api/hosted-sessions/:id/branch: copies the session's conversation into a session of its
 * own and starts it in the same folder, as the same kind, with the same model; the original is
 * only read. `:id` is a hosted session's id or a Claude session's, one Vitrine does not run
 * included. Refused in words (409): no conversation yet, a transcript that is gone, a first reply
 * not finished, what a new session of its kind is refused for.
 */
export interface HostedBranchRequest {
  /** The message the copy ends at, included: a transcript line's id. Absent: its end. */
  at?: string | null;
  /** The new session's title; absent: the original's with "(branch)". */
  name?: string | null;
  /** The first prompt; absent: the copy waits for one. */
  prompt?: string | null;
}

/**
 * POST /api/hosted-sessions/:id/fresh: starts a new session in the same folder, as the same kind,
 * with the same model and start options, whose first prompt names this one's newest handoff and what
 * is open on its card. No body. Refused in words (409): no handoff, and what Branch is refused for.
 */
export interface HostedFreshResponse {
  session: HostedSession;
  /** The Claude session it goes on from, which stays as it was. */
  from: string;
  /** When the handoff it reads was written. */
  handoffAt: number;
}

export interface HostedBranchResponse {
  session: HostedSession;
  /** The Claude session it was copied from. */
  parentId: string;
  /** The message the copy ends at; null: the whole conversation. */
  at: string | null;
  /** The original was in the middle of a turn, so the copy ends at its last finished reply. */
  cut: boolean;
}

/**
 * Ask (docs/sessions.md): a question to a session, answered by a copy of it that is never saved.
 * timeout: ended at its limit of five minutes. failed: `error` says why.
 */
export type SessionAskState = 'running' | 'answered' | 'stopped' | 'timeout' | 'failed';

export interface SessionAsk {
  id: string;
  /** The Claude session asked. */
  sessionId: string;
  question: string;
  state: SessionAskState;
  /** Markdown; null until it is answered, or when it was not. */
  answer: string | null;
  error: string | null;
  model: string | null;
  /** At list price; null when nothing was counted. */
  costUsd: number | null;
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number } | null;
  /** The conversation came from the session's prompt cache; false: it was read again in full. */
  cacheRead: boolean | null;
  createdAt: number;
  endedAt: number | null;
}

/**
 * POST /api/hosted-sessions/:id/ask: starts one and answers at once (202); its answer is in the
 * list. `:id` as Branch takes it. Refused in words (409): one is being asked of this session, two
 * are on this machine, no transcript, or its cache is gone and reading it again costs over the cap.
 */
export interface SessionAskRequest {
  question: string;
}

/** Also POST /api/hosted-sessions/:id/ask/stop: ends the one that runs, and answers once it is over. */
export interface SessionAskResponse {
  ask: SessionAsk;
}

/** GET /api/hosted-sessions/:id/asks: the newest 20, the newest first. */
export interface SessionAsksResponse {
  asks: SessionAsk[];
  /** The most one may cost, in US dollars (the `askSpendUsd` setting). */
  capUsd: number;
}

/**
 * POST /api/hosted-sessions/:id/rewind: the session goes on from just before one of the owner's
 * prompts, in a copy of its conversation that ends there; the conversation as it was is kept as a
 * session of its own. Files stay as they are. Refused in words (409) while Claude works or waits
 * on the owner, while the terminal's input box holds unsent text, and for a first prompt.
 */
export interface HostedRewindRequest {
  /** The prompt: its transcript line's id. */
  at: string;
}

export interface HostedRewindResponse {
  session: HostedSession;
  /** The Claude session as it was before. */
  parentId: string;
  /** The message the copy ends at. */
  at: string;
  /** The prompt as it was typed, for the box. */
  prompt: string;
  /** Images it held: they stay in the session before. */
  images: number;
}

/**
 * POST /api/hosted-sessions/:id/restore-files: types /rewind into a running session's terminal,
 * where Claude Code's own menu restores files; refused as a rewind is. Answers HostedSessionResponse.
 */

/** POST /api/hosted-sessions/archive: archive (or bring back) hosted sessions by id. */
export interface HostedArchiveRequest {
  ids: string[];
  archived: boolean;
}

export interface HostedArchiveResponse {
  sessions: HostedSession[];
}

/**
 * POST /api/hosted-sessions/remove-preview and POST /api/hosted-sessions/remove (Mac-only):
 * remove ended, archived sessions for good, named as archiving names them (hosted record ids or
 * Claude session ids, at most 500). The preview changes nothing (docs/sessions.md, "Removing for
 * good").
 */
export interface SessionRemovalRequest {
  ids: string[];
  /** Leave the conversations before a rewind (`before` of the answer) where they are. */
  keepBefore?: boolean;
}

/** Why a session cannot be removed for good. */
export type RemoveRefusal = 'running' | 'hosted-alive' | 'not-archived' | 'unknown';

export interface RemoveRefused {
  /** The id as it was named. */
  id: string;
  reason: RemoveRefusal;
  title: string | null;
}

export interface SessionRemovalResponse {
  /** The board sessions (Claude session ids) that go, or would. */
  sessions: string[];
  /** The hosted records that go with them. */
  hosted: string[];
  /** Those that may not go, with why; nothing of theirs changes. */
  refused: RemoveRefused[];
  /** Rows that go, per table. */
  rows: Record<string, number>;
  /** Rows that stay with their link to the session cleared, per table. */
  unlinked: Record<string, number>;
  /** Vitrine's own files of them under its data folder, and their size in bytes. */
  files: number;
  bytes: number;
  /** Work items made from a mention only, left with no session and no pull request: they go too. */
  workItems: number;
  /** True for the removal, false for the preview. */
  removed: boolean;
  /**
   * The conversations these sessions went on from by Rewind to before this, kept as they were. They go
   * too and are counted above (in `sessions`, `rows`, `files`), unless the request keeps them.
   * Absent when there are none, and from older servers.
   */
  before?: RewoundSession[];
}

/** DELETE /api/work-items/:id (Mac-only): a work item removed for good. */
export interface WorkItemRemoval {
  id: string;
  key: string;
  /** Links to sessions and pull requests that went with it; those stay. */
  sessions: number;
  pullRequests: number;
}

export interface WorkItemRemovalResponse {
  removed: WorkItemRemoval;
}

/**
 * What archiving a session leaves open, as warnings that never block (the Done dialog). Each is
 * null or empty when it does not hold, or when it could not be told.
 */
export interface SessionLeftovers {
  /** The hosted record's id, or the Claude session id of a board session. */
  id: string;
  title: string;
  /** It is in the middle of a turn: archiving stops it there. */
  working: boolean;
  /** Its pull request, when not merged or closed. */
  pullRequest: PullRequestRef | null;
  /** `git status --porcelain` lines of its folder (at most 20), and how many there are. */
  uncommitted: string[];
  uncommittedCount: number;
  /** Its open questions and action items for the owner, by their text. */
  openRecords: { kind: 'question' | 'action'; text: string }[];
  /** Its prompt cache, while it is alive (archiving lets it expire). */
  cache: CacheStatus | null;
  /** Its pending wake-ups: archiving cancels them. Absent from older servers. */
  wakeUps?: { at: number; note: string }[];
}

/** GET /api/hosted-sessions/leftovers?ids=a,b (hosted ids or Claude session ids). */
export interface SessionLeftoversResponse {
  sessions: SessionLeftovers[];
}

export interface HostedSessionsResponse {
  sessions: HostedSession[];
  /** Whether the session daemon answered; without it nothing runs and records are read-only. */
  daemon: boolean;
  /** The groups the owner made on the Sessions list (SessionGroup). Absent from older servers. */
  groups?: SessionGroup[];
  /** The teams there are, in their order. Absent from older servers, and while teams are off. */
  teams?: TeamBrief[];
  /** Up to when the owner read each session, on any device. Absent from older servers. */
  readMarks?: ReadMarks;
  /**
   * False when this computer has no Claude Code a session could start, true when it has. Told only
   * while there is no session, for the first screen; null when it could not be told. Absent
   * otherwise, and from older servers.
   */
  claudeFound?: boolean | null;
  /**
   * Whether the session daemon can put files back in a session through the Agent SDK. Told while one
   * runs; absent otherwise, and from older servers.
   */
  restoresFiles?: boolean;
}

export interface HostedSessionResponse {
  session: HostedSession;
}

export interface HostedTokenResponse {
  token: string;
}

/** One reply of Claude's: the text of one assistant message, as Markdown. */
export interface HostedReply {
  /** Claude's message id, stable while the reply is in the transcript. */
  id: string;
  /** When its last line was written (ms); null when the transcript did not say. */
  at: number | null;
  /** What Claude wrote: the message's text blocks, joined by a blank line. */
  text: string;
  /** The prompt it answers (at most 300 characters), when the part of the transcript read holds it. */
  prompt: string | null;
}

/**
 * The latest replies of the Claude session a hosted session's terminal runs now (it follows
 * /clear, resume and fork), newest first, read from the end of its transcript as the request comes.
 */
export interface HostedRepliesResponse {
  id: string;
  /** The Claude session they come from; null while none is known. */
  claudeSessionId: string | null;
  replies: HostedReply[];
  /** Earlier replies exist that were not sent. */
  more: boolean;
  /**
   * True when no hosted session has this id (any more): removed while a page showed it. Absent
   * otherwise, and from an older server, which answered 404.
   */
  gone?: boolean;
}

export interface HostedSessionCreate {
  cwd: string;
  title?: string | null;
  prompt?: string | null;
  /** A Claude session id to resume. */
  resume?: string | null;
  /**
   * What the session runs in; absent: the setting startBacking, or a terminal where that cannot
   * run now. 'chat' is refused (409) while the setting sdkSessions is off, the session daemon
   * cannot run it, the folder is not trusted yet or the permission mode is bypassPermissions; an
   * older server ignores it.
   */
  backing?: HostedBacking;
  /**
   * The model for this session's start only (`claude --model`, as `vitrine session new --model`):
   * Claude Code's settings keep their default. Refused (409) by a server whose session daemon
   * runs a build that would ignore it; an older server ignores it.
   */
  model?: string | null;
  cols?: number;
  rows?: number;
  /**
   * Answer Claude Code's folder trust dialog with Yes when it shows, and nothing else (as
   * `vitrine session new --trust`). A folder starting with ~/ is taken in the home folder.
   */
  trust?: boolean;
  /**
   * The ticket the session is made for: its key, or the key with its title and link. With no
   * `prompt` and no `resume`, the server makes the first prompt from it (the settings
   * ticketStartsWork and ticketStartPrompt, src/shared/ticket-start.ts); a title or link left out
   * (not null) is taken from the store's work item of that key. An older server ignores it.
   */
  ticket?: string | { key: string; title?: string | null; url?: string | null } | null;
  /** false: no first prompt is made for the ticket, the session opens and waits. Default true. */
  startWork?: boolean;
  /** Its own switch Carry on after a limit, from the start; absent: it follows limitCarryOn. */
  limitCarryOn?: boolean;
  /**
   * Long-living or not (docs/long-living.md); absent, the setting longDefault says. From a paired
   * device `true` is refused (403) unless that setting says the same. An older server ignores it.
   */
  long?: boolean;
  /** With a long-living session: what it is for, the first line of its charter. */
  purpose?: string | null;
  /**
   * The team it starts in (docs/teams.md): one that exists by its id, or a new one by its name, which
   * the session then leads. Refused (409) while teams are off and when the team is full or has ended.
   * An older server ignores it.
   */
  team?: { id: string } | { name: string } | null;
  /**
   * The start options for this session (src/shared/start-options.ts), the whole record: absent,
   * the defaults (the settings startPermissionMode, startEffort, startAddDirs). Refused (409) when
   * any is other than Claude Code's own default and the session daemon runs a build without the
   * 'start-options' feature; from a paired device, a looser permission mode than the default's is
   * refused (403). An older server ignores it.
   */
  startOptions?: HostedStartOptions | null;
}

/**
 * GET /api/hosted-sessions/start-options: whether the running session daemon applies start
 * options (null: no daemon answers), and the defaults a new session gets.
 */
export interface StartOptionsResponse {
  applies: boolean | null;
  defaults: HostedStartOptions;
  /**
   * Whether a new session can run through the Agent SDK now; `why` says in words why not, and
   * `startBacking` is that setting. Absent from an older server: it cannot. `folderWhy`, asked for
   * with a folder (`?cwd=`), says in the start's own words why one cannot start in it (Claude Code
   * was never asked to trust it); absent when one can, or when `applies` is false.
   */
  sdk?: { applies: boolean; why?: string; startBacking?: HostedBacking; folderWhy?: string };
}

/** What importing a herdr pane does: adds a sleeping session, or why it does not. */
export type HerdrImportAction = 'add' | 'hosted already' | 'no Claude session' | 'no folder';

/** One herdr pane, as `vitrine session import-herdr` plans it. */
export interface HerdrImportRow {
  paneId: string;
  workspaceId: string | null;
  /** The title the session gets: the pane's label, else its folder's name. */
  title: string;
  /** The folder the session resumes in. */
  cwd: string | null;
  claudeSessionId: string | null;
  /** herdr's word for what the agent is doing (working, idle, ...). */
  agentStatus: string | null;
  action: HerdrImportAction;
  /** Its Claude session still runs (in herdr or elsewhere): it wakes here only once closed there. */
  live: boolean;
  /** With live: where that process runs, when read (see LiveWhere). */
  liveWhere?: LiveWhere | null;
  /** The record made; null in a plan, or for a pane not chosen. */
  id: string | null;
}

export interface HerdrImportResponse {
  /** Whether herdr answered; `error` says why not. */
  available: boolean;
  error: string | null;
  rows: HerdrImportRow[];
}

/** The panes to import, by pane id; the rest of the plan is left as it is. */
export interface HerdrImportRequest {
  panes: string[];
}

/** Whether herdr is on this machine (its command found), asked without running it. */
export interface HerdrStatusResponse {
  installed: boolean;
}

/** A git worktree of a project's repository, as `git worktree list` gives it. */
export interface HostedWorktree {
  path: string;
  /** Its folder's name. */
  name: string;
  /** The branch checked out, without refs/heads/; null when detached. */
  branch: string | null;
  /** Made where `claude --worktree` makes them: <repository>/.claude/worktrees/<name>. */
  claude: boolean;
  /**
   * When a session last worked in it (or in a folder in it), in ms, as the Sessions list tells it
   * (its transcript's last entry, not when a record was made); else its HEAD commit's time; null
   * when neither is known. Always sent by the start endpoints; optional only so older fixtures
   * compile.
   */
  usedAt?: number | null;
}

/** One of a project's folders on this machine: its main checkout, or a plain folder. */
export interface HostedStartFolder {
  path: string;
  /** A git repository's main checkout: worktrees can be listed and made in it. */
  git: boolean;
  /**
   * What a new worktree starts from by default, as `claude --worktree` does: the default branch
   * on the origin remote (origin/main), else the checkout's HEAD. Null without git.
   */
  base: string | null;
  /** Its linked worktrees (the main checkout left out), by path. */
  worktrees: HostedWorktree[];
}

/**
 * Where a new session in a project runs by default: its folder, or a new worktree, from where
 * the project's recent sessions ran.
 */
export type HostedStartWhere = 'folder' | 'new-worktree';

/** Where a new session runs: the project's folder, one of its worktrees, or a new worktree. */
export interface StartWhere {
  kind: 'folder' | 'worktree' | 'new';
  /** The project's folder (its main checkout) it is in or made in; null when it has none here. */
  folder: string | null;
  /** The existing worktree chosen (kind worktree). */
  worktree: string | null;
}

/** What the New session dialog offers for a project. */
export interface HostedStartResponse {
  project: ProjectRef;
  /** Its folders that exist on this machine; empty when none does. */
  folders: HostedStartFolder[];
  where: HostedStartWhere;
  /** The first prompts of its latest sessions, newest first, each once. */
  recentPrompts: string[];
  /** Its command for a new worktree, which the owner runs in it (docs/worktrees.md); null when none is set. */
  setup?: string | null;
}

/** A new worktree, made as `claude --worktree <name>` makes one. */
export interface HostedWorktreeCreate {
  /** The project, by id; '' for none (a repository no project holds). A project named must exist. */
  project: string;
  /**
   * A folder in the git repository to make it in: its main checkout (one of
   * HostedStartResponse.folders), one of its worktrees, or a folder in either. It is made in the
   * repository's main checkout. Bare repositories, submodules and repositories in temporary folders
   * are refused.
   */
  folder: string;
  /**
   * Letters, digits, dots, underscores and dashes, at most 64, not starting with a dot or a
   * dash. It goes to <folder>/.claude/worktrees/<name> on a new branch worktree-<name>.
   */
  name: string;
  /** What it starts from (a branch, a remote branch or a commit); the folder's `base` when left out. */
  base?: string | null;
  /**
   * A branch the repository has already, to check out in the new worktree instead of making
   * worktree-<name> (origin's, as a new local branch tracking it, when there is no local one).
   * Refused when it is checked out elsewhere. `base` is not read then.
   */
  branch?: string | null;
}

export interface HostedWorktreeResponse {
  worktree: HostedWorktree;
  /** The commit it starts at. */
  head: string;
}

/** A folder offered while a path is typed: directories only, never what is in them. */
export interface HostedFolderChoice {
  path: string;
  name: string;
  /** It holds a git repository (.git). */
  git: boolean;
  /** A file, listed only when asked for (`files=1`, the chat's @); absent for a folder. */
  file?: boolean;
}

export interface HostedFoldersResponse {
  /** The folder listed: the path typed when it ends in /, else the one it is in. */
  folder: string | null;
  /** Its folders whose names start with what follows the last /, by name (at most 50). */
  folders: HostedFolderChoice[];
}

/**
 * The folders sessions last ran in on this machine, and the projects' own, the most recent first
 * (GET .../recent-folders): only those that still exist, none temporary or a subagent's worktree.
 */
export interface HostedRecentFoldersResponse {
  folders: HostedFolderChoice[];
}

/** A folder typed for a new session, as the server finds it. */
export interface HostedPlaceResponse {
  /** The folder, ~ read as the home folder; null when it is not an absolute path. */
  path: string | null;
  /** Why no session can start there (not absolute, no such folder, a file); null when one can. */
  problem: string | null;
  /** The git repository holding it, as a project's folder is offered; null without one. */
  repository: HostedStartFolder | null;
  /**
   * Why the repository holding it gets no worktrees (a bare repository, a submodule, one in a
   * temporary folder); null otherwise.
   */
  repositoryProblem: string | null;
  /** The repository's linked worktree it is in (one of repository.worktrees); null otherwise. */
  worktree: string | null;
}

/** Whether a base names a commit in a repository, as a new worktree would start from it. */
export interface HostedBaseResponse {
  base: string;
  /** The commit it names; null when it names none. */
  commit: string | null;
  /** Why it cannot be started from; null when it can. */
  problem: string | null;
}

/** Where a ticket's title comes from: its tracker, or its latest session's title (without the key). */
export type HostedTicketTitleFrom = 'tracker' | 'session';

/** One of a project's tickets, as the New session dialog offers it. */
export interface HostedTicket {
  /** The work item's id. */
  id: string;
  /** As people write it: PRJ-1501, #12. */
  key: string;
  title: string | null;
  /** Null when there is no title. */
  titleFrom: HostedTicketTitleFrom | null;
  state: string | null;
  /** Null when the tracker's state is not known (a tracker Vitrine does not read). */
  stateCategory: StateCategory | null;
  /** The newest activity of a session linked to it. */
  lastActiveAt: number | null;
  /**
   * The other keys the same issue is known by (#1614 for WEB-1614), as a work item's page may name
   * it. Always sent; optional only so older fixtures compile.
   */
  aliases?: string[];
  /** Its page at the tracker, when known; absent from older servers. */
  url?: string | null;
}

/**
 * Why a session Claude Code could resume is not offered to resume here:
 * hosted       a Vitrine terminal runs it already (open that one);
 * running      its Claude runs in another terminal now;
 * archived     archived on the board;
 * temporary    it ran in a temporary folder;
 * subagent     it ran in a worktree a subagent left;
 * no-prompt    nobody typed in it;
 * print        made by `claude -p`, the Agent SDK or a /loop, which Claude Code's own list
 *              leaves out too;
 * gone         its folder is gone, and no checkout of its repository is here to resume in.
 */
export type HostedResumableHeld =
  | 'hosted'
  | 'running'
  | 'archived'
  | 'temporary'
  | 'subagent'
  | 'no-prompt'
  | 'print'
  | 'gone';

/** A session of this machine's Claude Code, as the Resume tab lists it (src/core/resumable.ts). */
export interface HostedResumable {
  /** Claude's session id. */
  id: string;
  /** Its names, the latest first: Claude Code's (set, generated), the board's, Vitrine's terminal's. */
  names: string[];
  summary: string | null;
  /** The start of the first prompt typed in it (secrets masked). */
  firstPrompt: string | null;
  ticket: string | null;
  projectId: string | null;
  /** The project's name. */
  project: string | null;
  /** The folder it last worked in, as recorded; it may be gone. */
  cwd: string | null;
  /** The name of the worktree it worked in (under .claude/worktrees), still there or not. */
  worktree: string | null;
  /** A folder it worked in that is gone (a removed worktree); null while its folder is there. */
  gone: string | null;
  /** Where it resumes here: its folder, else (gone) its repository's checkout; null when nowhere. */
  resumeIn: string | null;
  branch: string | null;
  /** When it was last worked in (its last message, else the transcript's last line). */
  lastAt: number | null;
  /** Prompts typed in it; null when not known. */
  prompts: number | null;
  /** Why it is not offered to resume; null when it is. */
  held: HostedResumableHeld | null;
  /** Held running: where its Claude runs, when read (see LiveWhere). */
  liveWhere?: LiveWhere | null;
  /** The Vitrine terminal running it (held hosted). */
  hostedId: string | null;
  /** Its folder is gone: the branch checked out where it resumes, what the person finds there. */
  resumeBranch?: string | null;
  /**
   * Its worktree is gone, but the branch that worktree had is still in the repository (its own, or
   * origin's only: `remote`) and checked out nowhere: a new worktree `name` on it, made in
   * `folder`, is where it can resume instead (POST .../worktrees with `branch`).
   */
  reopen?: { branch: string; remote: boolean; folder: string; name: string } | null;
}

/**
 * GET .../resumable. `ids`: the board's ended sessions that can be resumed in the folder the board
 * knows for them (kept for pages loaded before `sessions`): ended, not archived, with a prompt a
 * person typed, in a folder that still exists and is not a temporary one or a subagent's worktree.
 * `sessions`: every session in Claude Code's transcripts on this machine, the latest first, each
 * offered or held with the reason.
 */
export interface HostedResumableResponse {
  ids: string[];
  sessions?: HostedResumable[];
}

/**
 * Where a search found a session: its id or ticket key exactly, a title (one of its names), its
 * folder, worktree or branch, a report, its summary or recap, a pull request's title, a prompt.
 */
export type HostedResumableSource =
  | 'id'
  | 'ticket'
  | 'title'
  | 'place'
  | 'report'
  | 'summary'
  | 'pull-request'
  | 'prompt';

export interface HostedResumableMatch {
  /** The session (one of HostedResumableResponse.sessions). */
  id: string;
  /** 0 an exact ticket key or id, 1 a title, folder or branch, 2 a report, summary or pull request, 3 a prompt. */
  rank: number;
  source: HostedResumableSource;
  /** The text around the words found (not for a title, id or ticket key), the words at `highlights`. */
  snippet: string | null;
  highlights: [number, number][];
}

/**
 * GET .../resumable/search?q=Q&limit=N (50, at most 200): the sessions found, the best first (see
 * src/core/resume-search.ts), held back or not; `total` counts them all.
 */
export interface HostedResumableSearchResponse {
  query: string;
  total: number;
  matches: HostedResumableMatch[];
  /** How long the search took on the server. */
  ms: number;
  /**
   * Every session found, not only those sent, counted per project: the dialog's totals. Absent
   * from an older server.
   */
  counts?: HostedResumableCount[];
}

/** The sessions a search found in one project, all of them. */
export interface HostedResumableCount {
  /** The project; null for the sessions of no project known. */
  projectId: string | null;
  /** How many are offered to resume. */
  offered: number;
  /** How many are held back, for each reason, the most first. */
  held: { reason: HostedResumableHeld; count: number }[];
}

export interface HostedTicketsResponse {
  /**
   * Most recently active first. An issue known both by a key of its project's prefix and by its
   * number (WEB-1614 and #1614) is one entry, in the key form.
   */
  tickets: HostedTicket[];
  /**
   * The project's ticket sources for the Ticket field (GitHub, Jira): those it searches (`on`),
   * and those left on Automatic that cannot be searched, with why. Absent from an older server.
   */
  sources?: TicketSourceState[];
}

/** An issue or pull request a ticket source found. */
export interface TicketHit {
  /** As people write it: PRJ-1501 (Jira), #12 (GitHub). */
  key: string;
  title: string | null;
  /** The tracker's own word: In Progress, open, merged. */
  state: string | null;
  stateCategory: StateCategory | null;
  /** Bug, Story, Issue, Pull request. */
  kind: string | null;
  url: string | null;
  /** When it last changed (ms); null when not known. */
  updatedAt: number | null;
}

export interface HostedTicketSearchResponse {
  source: TicketSourceName;
  /** What was searched, in words: example/shop on GitHub. */
  label: string | null;
  /** The most recently changed first, at most 20. */
  hits: TicketHit[];
  /** Why the source could not be searched this time, in words; null when it was. */
  problem: string | null;
}

export type HostedTerminalServerMessage =
  | { t: 'attached'; session: HostedSession }
  | { t: 'size'; cols: number; rows: number }
  | { t: 'state'; session: HostedSession }
  /** `stopped`: someone asked it to stop (code and signal are then how it took it). */
  | { t: 'exit'; code: number | null; signal: string | null; stopped?: boolean }
  | { t: 'removed' }
  | { t: 'error'; message: string }
  /**
   * Fit to this phone (docs/remote.md): whether the terminal is at this paired device's size now,
   * sent to that device only. False once it gave the size back (Back to the Mac's size) or a
   * viewer on the Mac took the size again. An older server never sends it.
   */
  | { t: 'fit'; fitted: boolean };

export type HostedTerminalClientMessage =
  /**
   * This viewer's size. A paired device's is dropped, unless `fit` says otherwise (docs/remote.md):
   * `fit: true` asks for the terminal at this size, the server keeping the size before; `fit:
   * false` gives that size back (cols and rows are then not read). Only a paired device's `fit`
   * counts; an older server drops a device's resize whatever it says.
   */
  | { t: 'resize'; cols: number; rows: number; fit?: boolean }
  /** Ask for a fresh snapshot. */
  | { t: 'snapshot' }
  | { t: 'detach' };

// ------------------------------------------------- clone a repository first
//
// The New session dialog's third way in: a repository on GitHub, cloned to a folder the person
// confirms, then started in as any other folder. Cloning runs the forge's own command line tool
// (`gh repo clone`), so it uses the person's own protocol and login; Vitrine reads the login only
// to list repositories (read-only requests) and never asks for, prints or stores a token. Only
// GitHub is built; the forge names leave room for GitLab (`glab repo clone`). Behind the same
// checks as every hosted-sessions endpoint.
//
//   GET    /api/hosted-sessions/github[?fresh=1]                    -> HostedGitHubResponse
//          (gh's logins are asked again after 30 s, or at once with fresh=1)
//   GET    /api/hosted-sessions/github/repositories?host=H&after=C  -> HostedRepositoriesResponse
//   GET    /api/hosted-sessions/github/repository?repository=R      -> HostedRepositoryResponse
//   GET    /api/hosted-sessions/clones/destination?path=P           -> HostedCloneDestination
//   POST   /api/hosted-sessions/clones   HostedCloneRequest         -> 200, a stream of
//          HostedCloneEvent, one JSON object a line (application/x-ndjson); refused before the
//          stream with 400 (input), 409 (a clone to that folder runs already) or 503 (no gh, or
//          gh not logged in to the host). Closing the stream cancels the clone.
//   DELETE /api/hosted-sessions/clones/:id                          -> { ok: true } (404: none runs)
//
// A clone goes to a hidden folder beside the destination and is renamed to it only once it
// finished, so a failed, cancelled or interrupted clone leaves nothing at the destination; the
// hidden folder is removed then, and on the server's next start when it stopped mid-way.

/** A forge Vitrine can clone from: GitHub (through gh). */
export type HostedForge = 'github';

/** A repository, as host, owner and name. */
export interface HostedRepositoryRef {
  forge: HostedForge;
  /** github.com, or a GitHub Enterprise host gh is logged in to. */
  host: string;
  owner: string;
  name: string;
}

/** A host the forge's command line tool is logged in to. */
export interface HostedForgeAccount {
  forge: HostedForge;
  host: string;
  /** The account it is logged in as; null when the tool did not say. */
  login: string | null;
  /** The organisations the account belongs to (to tell its own repositories); empty when not known. */
  organizations: string[];
  /** The login's scopes; null when the tool does not say (a token without classic scopes). */
  scopes: string[] | null;
  /** Whether private repositories are listed: the repo scope, or scopes not known. */
  privateRepositories: boolean;
  /** How the tool clones: https or ssh; null when not known. */
  protocol: string | null;
  /** Why this login cannot be used now (it failed its check); null when it can. */
  problem: string | null;
  /** The command that fixes `problem`, or that adds the scope private repositories need. */
  fix: string | null;
}

export interface HostedGitHubResponse {
  /** The GitHub CLI (gh) is installed where the server runs. */
  cli: boolean;
  /** Each host gh is logged in to, github.com first; empty when none. */
  accounts: HostedForgeAccount[];
  /** Why nothing can be cloned (no gh, no login); null when something can. */
  problem: string | null;
  /** The command that fixes it: `gh auth login`, or how to install gh. */
  fix: string | null;
  /** Where a repository is cloned by default: the folder most known projects are in. */
  parent: string;
}

/** A repository the account can clone. */
export interface HostedRepository extends HostedRepositoryRef {
  private: boolean;
  /** When something was last pushed to it, in ms; null when never. */
  pushedAt: number | null;
  description: string | null;
  fork: boolean;
  archived: boolean;
}

/** The account's own repositories and its organisations', the most recently pushed first. */
export interface HostedRepositoriesResponse {
  host: string;
  repositories: HostedRepository[];
  /** What to send as `after` for the next page; null on the last one. */
  next: string | null;
  /** How many there are in all; null when not known. */
  total: number | null;
}

/** A folder on this machine that holds a repository already. */
export interface HostedCloneHere {
  path: string;
  /** The known project it is a folder of; null for a folder no project has yet. */
  project: ProjectRef | null;
}

/** A repository typed or chosen, as the server finds it. */
export interface HostedRepositoryResponse {
  /** Read as host, owner and name; null when it reads as none (`problem` says why). */
  repository: HostedRepositoryRef | null;
  /** What the forge says of it; null when it has no such repository the login can see. */
  found: HostedRepository | null;
  /** Why it cannot be cloned; null when it can. */
  problem: string | null;
  /** Owned by the account or one of its organisations; null when that cannot be told. */
  own: boolean | null;
  /** The folders on this machine that hold it already (a known project's, the default destination). */
  here: HostedCloneHere[];
  /**
   * Where it is cloned by default: <usual parent>/<name>, or <name>-2 and on when that is taken (a
   * copy already there); null without a repository.
   */
  destination: string | null;
}

/** A folder typed to clone into, as the server finds it. */
export interface HostedCloneDestination {
  /** The folder the repository lands in: absolute, its parent's links resolved; null when not told. */
  path: string | null;
  /** The missing parent folder made first (one level only); null when the parent is there. */
  makes: string | null;
  /** The destination is an empty folder already there, which the clone takes. */
  empty: boolean;
  /** Why nothing is cloned there; null when the clone can go there. */
  problem: string | null;
}

export interface HostedCloneRequest {
  /** owner/name, host/owner/name, or a repository URL (https or ssh form, .git optional). */
  repository: string;
  /** The folder to clone into: absolute, or starting with ~/. */
  destination: string;
}

/**
 * What a clone says as it goes: `started` first, then `progress` as git reports it (its phase,
 * such as "Receiving objects", and that phase's percent when it gives one), and one of `done`,
 * `failed` (why, from gh or git) and `cancelled` last.
 */
export type HostedCloneEvent =
  | { t: 'started'; id: string; path: string; makes: string | null }
  | { t: 'progress'; phase: string; percent: number | null }
  | { t: 'done'; path: string }
  | { t: 'failed'; error: string }
  | { t: 'cancelled' };

// --------------------------------------------------------------- heavy slot
// A limited number of heavy processes at a time on this machine, across every Claude Code session
// (src/core/slot.ts): up to `count` sessions hold a slot each, the others wait in one queue. What
// is heavy, whether the slot is on and the count are its configuration (src/core/slot-config.ts);
// its state is read and changed by the hook and `vitrine slot` too, with or without the server.
//
//   GET    /api/hosted-sessions/slot                         -> SlotResponse
//   POST   /api/hosted-sessions/slot/release  SlotTarget     -> SlotResponse   frees that session's
//          hold (without `session`: the first hold, `holder`) and stops what was recorded for it
//   POST   /api/hosted-sessions/slot/keep     SlotKeepRequest -> SlotResponse  409 when it is free
//   POST   /api/hosted-sessions/slot/unkeep   SlotTarget     -> SlotResponse
//   GET    /api/slot/config                                  -> SlotConfigResponse
//   PATCH  /api/slot/config                   SlotConfigPatch -> SlotConfigResponse; 400 { error }
//
// The slot's routes are the hosted sessions' (they carry the terminal token): releasing stops
// processes. A change of holder, queue or history reaches the pages as a `change` event.

export type SlotKindId = 'server' | 'e2e' | 'tests' | 'build' | 'install' | 'deploy';

export interface SlotLimits {
  capMinutes: number;
  idleServerMinutes: number;
  idleEmptyMinutes: number;
  keepMinutes: number;
}

export interface SlotHolder {
  /** Which of the slots it holds, from 1. Absent from an older server: 1. */
  slot?: number;
  /** The Claude Code session id (or manual-<pid> for a person's shell). */
  session: string;
  /** The name Vitrine knows it by: its hosted session's title, its own name, else its folder. */
  name: string;
  /** The hosted session that runs it, when Vitrine runs it. */
  hosted: string | null;
  cwd: string | null;
  since: number;
  lastActive: number;
  /** Kept running at the owner's request until then; null when not kept. */
  keptUntil: number | null;
  /** Kept until released. */
  keptForever: boolean;
  kind: SlotKindId | null;
  /** What the heavy command that took it starts: "a build". */
  phrase: string;
  /** The heavy command that took it; empty when it was taken with `vitrine slot acquire`. */
  command: string;
  /** Processes recorded alive for the hold at the last pass. */
  processes: number;
  /** A dev server is among them. */
  server: boolean;
}

export interface SlotWaiter {
  session: string;
  name: string;
  hosted: string | null;
  cwd: string | null;
  since: number;
}

export type SlotEventKind =
  | 'granted'
  | 'refused'
  | 'waiting'
  | 'dropped'
  | 'released'
  | 'reaped'
  | 'kept'
  | 'unkept';

export interface SlotHistoryEvent {
  id: number;
  at: number;
  what: SlotEventKind;
  session: string | null;
  name: string | null;
  /**
   * granted, refused: what the command starts; dropped (from the queue), reaped: why; released: by
   * whom; kept: until when (the time in ms, or "until released").
   */
  detail: string | null;
}

/** How many sessions may hold a slot at once, and how that number came about. */
export interface SlotCount {
  /** In force now. */
  value: number;
  /** The setting: worked out from the machine, or a number set by hand. */
  setting: 'auto' | number;
  /** What `auto` gives on this machine and from what; null while the machine is not measured. */
  auto: {
    value: number;
    /** Memory as sold, in GB. */
    memoryGb: number;
    performanceCores: number;
    efficiencyCores: number;
  } | null;
  /** The highest number that can be set. */
  max: number;
}

export interface SlotResponse {
  /** "Coordinate heavy commands" is on. A hold can outlast turning it off. */
  enabled: boolean;
  now: number;
  /** The first hold (the lowest slot); null when none. */
  holder: SlotHolder | null;
  /** Every hold, by slot. Absent from an older server: `holder` alone. */
  holders?: SlotHolder[];
  /** Absent from an older server: one slot. */
  count?: SlotCount;
  /** In the order they get it. */
  queue: SlotWaiter[];
  /** The last day, newest first. */
  history: SlotHistoryEvent[];
  limits: SlotLimits;
}

/** Which hold: that session's. Without it, the first hold (`holder`). */
export interface SlotTarget {
  session?: string | null;
}

export interface SlotKeepRequest extends SlotTarget {
  /** Minutes from now; null: until released. */
  minutes: number | null;
}

export interface SlotKindSetting {
  id: SlotKindId;
  on: boolean;
  /** The patterns in force: the owner's, else the defaults. */
  patterns: string[];
  defaults: string[];
  /** The owner changed the patterns. */
  edited: boolean;
}

export interface SlotConfigResponse {
  enabled: boolean;
  /** Absent from an older server: one slot. */
  count?: SlotCount;
  kinds: SlotKindSetting[];
  limits: SlotLimits;
  /** Claude Code's settings: whether Vitrine's PreToolUse hook is in them. */
  hooks: {
    settings: string;
    installed: boolean;
    /** No longer sent; read as absent. */
    foreign?: string | null;
  };
}

export interface SlotConfigPatch {
  enabled?: boolean;
  /** "auto" or a whole number from 1 to SlotCount.max. */
  count?: 'auto' | number;
  /** patterns null: back to the defaults. */
  kinds?: Partial<Record<SlotKindId, { on?: boolean; patterns?: string[] | null }>>;
  limits?: Partial<SlotLimits>;
}

// ------------------------------------------------------------------- skills
//
// The Claude Code skills this machine's sessions can load, read from every place Claude Code
// reads them (src/core/skills.ts, docs/skills.md), with how often the sessions Vitrine has read
// used each one; and the few things the owner does with them: turn one off and on (a Claude Code
// setting, src/core/skill-settings.ts), copy or move one between Personal and a project, and
// delete one into Vitrine's skills trash, from which it is restored (src/core/skills-manage.ts).
//
//   GET    /api/skills                     -> SkillsResponse
//   GET    /api/skills/search?q=           -> SkillSearchResponse: the skills whose words match
//   GET    /api/skills/trash               -> SkillTrashResponse
//   POST   /api/skills/trash/:entry/restore -> SkillRestoreResponse (409: refused, with `refusal`)
//   DELETE /api/skills/trash/:entry        -> { ok: true }: gone for good
//   GET    /api/skills/:id                 -> SkillResponse
//   GET    /api/skills/:id/file?path=      -> SkillFileResponse: one file of the skill's folder
//   GET    /api/skills/:id/plan?action=move|copy&to=&checkout= -> SkillPlanResponse
//   POST   /api/skills/:id/switch   SkillSwitchRequest -> SkillSwitchResponse
//   POST   /api/skills/:id/move     SkillMoveRequest   -> SkillMoveResponse (409: refused)
//   POST   /api/skills/:id/copy     SkillMoveRequest   -> SkillMoveResponse (409: refused)
//   DELETE /api/skills/:id                             -> SkillDeleteResponse (409: refused)
//
// Every file read stays inside the skill's own folder as it really is on disk (links resolved).
// Every POST and DELETE must come from this machine (a loopback peer, no proxy headers) and carry
// the per-install terminal token in X-Vitrine-Token, as the hosted sessions' endpoints do. Paths
// are never taken from a request: a destination is a key of SkillsResponse.destinations and the
// index of one of its checkouts.

/**
 * Where a skill comes from. managed: an organisation's managed settings; personal: the owner's
 * Claude folder; synced: the claude.ai account's skills; project: a project's checkout;
 * plugin: an installed plugin.
 */
export type SkillSourceKind = 'managed' | 'personal' | 'synced' | 'project' | 'plugin';

/** skill: a folder with a SKILL.md; command: the older single Markdown file in commands/. */
export type SkillFormat = 'skill' | 'command';

export interface SkillPluginInstall {
  /** user, project, local or managed, as Claude Code recorded it. */
  scope: string;
  projectPath: string | null;
  version: string | null;
  path: string;
}

export interface SkillSource {
  /** managed, personal, synced, project:<project id> or plugin:<plugin id>. */
  key: string;
  kind: SkillSourceKind;
  /** The project's or the plugin's name; null for the others. */
  name: string | null;
  /** The folder its skills are read from: a project's first checkout, a plugin's install. */
  path: string;
  plugin?: {
    /** name@marketplace */
    id: string;
    version: string | null;
    /**
     * Turned on or off in Claude Code's settings; null when they do not say, which leaves a
     * marketplace plugin off.
     */
    enabled: boolean | null;
    /** Every install of it; the one read is `path`. */
    installs: SkillPluginInstall[];
  } | null;
  /** A project's other checkouts and worktrees, read for skills the first one does not have. */
  checkouts?: string[];
}

/** What may be worth a look about a skill: hints, not errors. */
export type SkillProblemKind =
  | 'noDescription'
  | 'badFrontmatter'
  | 'nameMismatch'
  | 'duplicate'
  | 'longDescription'
  | 'missingFile'
  | 'brokenLink'
  | 'unused';

export interface SkillProblem {
  kind: SkillProblemKind;
  /** missingFile: the path as the body writes it; brokenLink: where the link points; nameMismatch: the folder's name. */
  path?: string | null;
  /** longDescription: description and when_to_use together, in characters. */
  chars?: number | null;
  /** duplicate: the ids of the skills that go by the same name in the same sessions. */
  others?: string[] | null;
  /** duplicate: this one runs, by Claude Code's documented order; null when the docs do not say. */
  wins?: boolean | null;
  /** badFrontmatter: what the parser said. */
  message?: string | null;
  /** unused: when it was last used; null when never. */
  lastAt?: number | null;
}

export interface SkillSummary {
  /** Stable while the skill stays where it is: its source and its path inside it. */
  id: string;
  /** Its name: the frontmatter's `name`, else its folder's (a command: its file's). */
  name: string;
  /** What starts it: `/<invocation>`, and the Skill tool's `skill` (`plugin:name` for a plugin's). */
  invocation: string;
  format: SkillFormat;
  /** Its source's key (SkillSource.key). */
  source: string;
  /** The frontmatter's description; null when it has none. */
  description: string | null;
  /** The frontmatter's when_to_use, which Claude reads after the description. */
  whenToUse: string | null;
  /** What Claude reads when it has no description: the body's first line. */
  fallback: string | null;
  /** Characters it adds to the skill listing of the sessions that load it (0: it adds none). */
  listingChars: number;
  /** Claude may start it on its own (disable-model-invocation is not set). */
  model: boolean;
  /** It shows in the / menu (user-invocable is not false). */
  user: boolean;
  /** Its folder (a command: its file), where Claude Code finds it. */
  path: string;
  /** Where the folder really lives when it is reached through a link; null otherwise. */
  target: string | null;
  /** A link into Vitrine's own skills folder: managed by Vitrine and replaced on deploy. */
  vitrine: boolean;
  /** When its SKILL.md (a command: its file) last changed. */
  changedAt: number | null;
  bytes: number;
  /** Uses counted in the transcripts Vitrine has read. */
  uses: number;
  lastUsedAt: number | null;
  /** Sessions that used it. */
  sessions: number;
  problems: SkillProblem[];
  /** Turned off: its skillOverrides entry is "off", or its plugin is off. Absent from older servers. */
  off?: boolean;
  /** Its skillOverrides value in effect; null when none (on). Plugin skills have none. */
  override?: SkillOverride | null;
  /** What its switch turns off and on here: the skill, or its whole plugin; null when Vitrine does not switch it. */
  switchable?: 'skill' | 'plugin' | null;
}

export interface SkillsResponse {
  skills: SkillSummary[];
  sources: SkillSource[];
  /** The documented cap on one skill's description and when_to_use, in characters. */
  descriptionLimit: number;
  /** The skill listing every session carries: the skills that load everywhere and their characters. */
  listing: { skills: number; chars: number };
  /**
   * Sessions whose transcripts have been read for skills, of every session Vitrine knows, and of
   * those active in the last 30 days. A skill is called unused only once nearly all of the last
   * 30 days' sessions have been read.
   */
  usage: {
    read: number;
    total: number;
    recent?: { read: number; total: number } | null;
    /** Enough of them were read for the "not used in 30 days" hints to be given. */
    unusedChecked?: boolean;
  };
  now: number;
  /** Where a skill can be copied or moved to: Personal, then every project Vitrine knows. */
  destinations?: SkillDestination[];
  /** Entries in Vitrine's skills trash. */
  trash?: number;
}

/** A skillOverrides value: listed with its description, by its name only, only in the / menu, or off. */
export type SkillOverride = 'on' | 'name-only' | 'user-invocable-only' | 'off';

/** What a skill's switch changes in Claude Code's settings. */
export interface SkillSwitch {
  /** skill: skillOverrides[<name>]; plugin: enabledPlugins[<plugin id>], the whole plugin at once. */
  kind: 'skill' | 'plugin';
  /** The key written: the skill's name, or the plugin's id. */
  key: string;
  /** The settings file it is written to. */
  file: string;
  /** What that file holds for the key now; null when nothing. */
  value: SkillOverride | boolean | null;
  /** On in effect, all settings files taken together. */
  on: boolean;
  /** managed: the organisation's managed settings decide it, so it is not switched here. */
  locked: 'managed' | null;
  /** skill: the value in effect, all files together; null when none. */
  override?: SkillOverride | null;
  /** plugin: how many skills it turns off and on with it. */
  skills?: number;
  /** A project's settings.local.json: whether its ignore files keep it out of git (false: it shows as a new file). */
  ignored?: boolean | null;
}

/** Why Vitrine will not copy, move, delete or restore a skill (each in words in glossary-skills.ts). */
export type SkillRefusal =
  | 'vitrine'
  | 'plugin'
  | 'managed'
  | 'synced'
  | 'command'
  | 'broken'
  | 'outside'
  | 'sameSource'
  | 'exists'
  | 'sameName'
  | 'unknownDestination'
  | 'gone';

/** Which of copy, move and delete a skill allows; each null when allowed, else why not. */
export interface SkillActions {
  copy: SkillRefusal | null;
  move: SkillRefusal | null;
  delete: SkillRefusal | null;
  /** The folder Claude Code reads is itself a link to this folder: a delete removes only the link. */
  link?: string | null;
  /** The git repository a delete or a move shows in as uncommitted; null when none. */
  repository?: string | null;
}

/** A place a skill can go: Personal, or a project, in one of its checkouts (the main one first). */
export interface SkillDestination {
  /** personal, or project:<project id>. */
  key: string;
  kind: 'personal' | 'project';
  /** The project's name; null for Personal. */
  name: string | null;
  /** The checkouts on this machine, main checkout first; Personal: the Claude folder. */
  checkouts: string[];
}

export interface SkillMoveRequest {
  /** A SkillDestination key. */
  to: string;
  /** The index of one of its checkouts; 0 when not given. */
  checkout?: number;
}

/** What a copy or a move would do, asked before anything happens. */
export interface SkillPlanResponse {
  action: 'copy' | 'move';
  /** The folder Claude Code reads now. */
  from: string;
  /** Where it would go; null when the destination is unknown. */
  to: string | null;
  /** Why it would be refused; null when it would go ahead. */
  refusal: SkillRefusal | null;
  /** The source is a link to this folder: a copy copies what it holds, a move moves the link only. */
  link: string | null;
  /** The git repositories the change shows in as uncommitted, source's first. */
  repositories: string[];
  /** A project skill's other checkouts, which keep their own copy. */
  copies: string[];
}

export interface SkillMoveResponse {
  /** The skill's id where it went. */
  id: string;
  from: string;
  to: string;
}

/** Turn on or off; or put back the value the file held (`value`, from a previous answer: undo). */
export interface SkillSwitchRequest {
  on?: boolean;
  value?: SkillOverride | boolean | null;
}

export interface SkillSwitchResponse {
  id: string;
  /** The switch after the change. */
  switch: SkillSwitch | null;
  /** What the file held before, for an undo. */
  previous: SkillOverride | boolean | null;
}

/** A skill in Vitrine's skills trash, as it was when deleted. */
export interface SkillTrashEntry {
  id: string;
  name: string;
  format: SkillFormat;
  /** Where Claude Code read it: where a restore puts it back. */
  from: string;
  /** Its source then: personal, or project:<id>. */
  source: string;
  /** The project's name; null for Personal. */
  sourceName: string | null;
  /** When it was deleted. */
  at: number;
  /** It was a link to this folder: only the link was removed, the folder stays. */
  link: string | null;
  /** When the hourly sweep removes it for good. */
  expiresAt: number;
}

export interface SkillTrashResponse {
  entries: SkillTrashEntry[];
  /** Days an entry is kept (the skillsTrashDays setting). */
  days: number;
  /** The trash's folder, in Vitrine's data folder. */
  folder: string;
  now: number;
}

export interface SkillDeleteResponse {
  entry: SkillTrashEntry;
}

export interface SkillRestoreResponse {
  /** The skill's id, back where it was. */
  id: string;
  path: string;
}

export interface SkillSearchResponse {
  query: string;
  /** Skills whose name, description or body hold every word of the query. */
  ids: string[];
}

export type SkillFieldValue =
  | string
  | number
  | boolean
  | null
  | SkillFieldValue[]
  | { [key: string]: SkillFieldValue };

export interface SkillField {
  key: string;
  value: SkillFieldValue;
  /** A field Claude Code's documentation lists (others are ignored by Claude Code). */
  known: boolean;
}

export interface SkillFileEntry {
  /** Inside the skill's folder, with forward slashes. */
  path: string;
  dir: boolean;
  size: number | null;
  /** A link; `outside` when it points out of the skill's folder, and is then never read. */
  link: boolean;
  outside: boolean;
}

export interface SkillUse {
  sessionId: string;
  name: string | null;
  cwd: string | null;
  ticket: string | null;
  project: string | null;
  uses: number;
  lastAt: number | null;
  /** How it was started in that session: by Claude (tool), or as /name (command). */
  via: ('tool' | 'command')[];
}

export interface SkillResponse {
  skill: SkillSummary;
  source: SkillSource;
  /** Its SKILL.md, or the command's file, where Claude Code reads it. */
  file: string;
  /** The frontmatter, field by field, in the file's order. */
  fields: SkillField[];
  /** The whole file as written, cut at 512 kB. */
  raw: string;
  /** The Markdown after the frontmatter. */
  body: string;
  /** Everything in the skill's folder, SKILL.md included; none for a command. */
  files: SkillFileEntry[];
  /** More files than the list holds. */
  filesCut: boolean;
  /** The git repository its real folder is in; null when none. */
  repository: string | null;
  /** The project's other checkouts that hold the same skill. */
  copies: string[];
  /** The sessions that used it, latest first, at most 50. */
  usedBy: SkillUse[];
  now: number;
  /** Its switch; null when Vitrine does not switch it. Absent from older servers. */
  switch?: SkillSwitch | null;
  /** Which of copy, move and delete it allows. Absent from older servers. */
  actions?: SkillActions | null;
}

export interface SkillFileResponse {
  path: string;
  size: number;
  /** Null when it is not shown: not text, or larger than the cap. */
  text: string | null;
  reason: 'binary' | 'tooLarge' | null;
}

// --------------------------------------------------------------- tool calls
//
// A session's tool calls as they happen, read from the end of its transcript and its subagents'
// transcripts on request (src/core/calls.ts), for any session whose transcript this machine has,
// hosted or not. The ids are Claude session ids. Read-only; the reads carry the same Host, Origin
// and Sec-Fetch-Site checks as the Skills page's reads (src/server/call-routes.ts).
//
//   GET /api/sessions/:id/calls?after=<seq>        -> SessionCallsResponse
//   GET /api/sessions/:id/calls/:call/images/:n    -> the n-th image (from 0) a call's result holds
//   GET /api/calls/now                             -> SessionsNowResponse (every live session)

/** running: no result yet while the session runs; stopped: none came (interrupted, refused, the session ended). */
export type ToolCallState = 'running' | 'done' | 'failed' | 'stopped';

/** What a browser call did, in a word; `command` is a shell command that drives a browser. */
export type BrowserAction =
  | 'open'
  | 'click'
  | 'type'
  | 'key'
  | 'screenshot'
  | 'read'
  | 'script'
  | 'wait'
  | 'close'
  | 'command'
  | 'other';

export interface BrowserStep {
  action: BrowserAction;
  /** The page it opened (or the address a command names). */
  url: string | null;
  /** What it clicked or typed into, the key it pressed, the command it ran; never the text typed. */
  label: string | null;
}

export interface ToolCall {
  /** The tool_use id. */
  id: string;
  /** The tool's name as Claude Code writes it (Bash, Edit, mcp__<server>__<tool>...). */
  name: string;
  at: number | null;
  /** When its result came; null while it runs or when none came. */
  endAt: number | null;
  state: ToolCallState;
  /** What it acts on, in its own words: the command, the file, the URL, the search, the subagent's task. Redacted, clipped. */
  target: string | null;
  /** A second word on it: Bash's description, the subagent's type. */
  note: string | null;
  /** Its input as indented JSON, redacted, clipped. */
  input: string;
  /** The start of its result's text, redacted, clipped; null when none came. */
  output: string | null;
  /** Images its result holds, served one by one from .../calls/:call/images/:n. */
  images: number;
  /** The subagent that made it (its agent id); null for the session's own calls. */
  agent: string | null;
  /** For an Agent call, the agent id of the subagent it started, when known. */
  child: string | null;
  /** Set when the call counts as browser use (see docs/sessions.md, "Activity"). */
  browser: BrowserStep | null;
  /** Read when it last changed; the cursor of the answer that carried it. */
  seq: number;
}

export interface CallAgent {
  id: string;
  /** The Agent call that started it, when known. */
  parent: string | null;
  /** Its task as the Agent call described it, else its name. */
  description: string | null;
  /** Its type (general-purpose, Explore...). */
  type: string | null;
}

export interface SessionCallsResponse {
  sessionId: string;
  /** The cursor: pass it back as `after` to get only the calls new or changed since. */
  seq: number;
  now: number;
  /** Claude Code runs the session now (its live session file names a running process). */
  live: boolean;
  /** The answer holds every call kept, not what changed after `after`: replace what was held. */
  reset: boolean;
  /** Earlier calls are left out: only the transcripts' last part was read, or older calls were let go. */
  cut: boolean;
  /** Oldest first. */
  calls: ToolCall[];
  agents: CallAgent[];
  /** No transcript of this session on this machine. */
  missing: boolean;
  /**
   * What Claude Code keeps for the session (goal, plan, modes, context, background work,
   * schedules, queue, environment), read from the same lines. Sent when it changed after
   * `after`, and with every reset; absent otherwise (keep what was held) and from older servers.
   */
  state?: SessionState | null;
  /** Self-compaction's reminders and requests, with every answer. Absent from older servers. */
  selfCompact?: SessionSelfCompact | null;
  /** Its permission prompts accepted by themselves, newest first (docs/chat.md). Absent from older servers. */
  autoAccepts?: AutoAcceptRecord[];
  /** Who switched its "Accept prompts by itself" on or off, newest first. Absent from older servers. */
  autoAcceptSwitches?: AutoAcceptSwitchRecord[];
  /**
   * What Vitrine refused it by itself, newest first (docs/chat.md): commands on the never-run list,
   * and prompts declined while the person was away. Absent from older servers.
   */
  refusals?: RefusalRecord[];
  /** What the master agent did to it, newest first (docs/master.md). Absent from older servers. */
  masterActions?: MasterActionRecord[];
  /**
   * What the owner did to it from a linked computer in the last 30 days, newest first
   * (docs/computers.md, "The record"). Absent from older servers.
   */
  fromComputers?: ComputerActRecord[];
  /** What sessions sent to it by command, newest first (docs/sessions.md). Absent from older servers. */
  sends?: SessionSendRecord[];
}

/** What a live session does now, as its newest calls say. */
export interface SessionNow {
  /** The session's own newest call still running, else its newest call; null before any. */
  call: {
    name: string;
    target: string | null;
    state: ToolCallState;
    at: number | null;
    endAt: number | null;
    browser: boolean;
  } | null;
  /** When it (or a subagent) last called a browser: the newest browser call's end, else its start. */
  browserAt: number | null;
  /** A browser call of it or a subagent is running now. */
  browserRunning: boolean;
  /** The few parts of its state that a row shows as marks; absent from older servers. */
  marks?: StateMarks | null;
}

export interface SessionsNowResponse {
  now: number;
  /** By Claude session id, for every session Claude Code runs now. */
  sessions: Record<string, SessionNow>;
}

// ------------------------------------------------------------------ plugins
//
// The plugin marketplaces Claude Code knows on this machine and what each offers, read from its
// own records and the marketplaces' local catalogues (src/core/plugins.ts, docs/skills.md); and
// installing, updating and removing a plugin, and refreshing a marketplace, each through Claude
// Code's own command (`claude plugin install|update|uninstall`, `claude plugin marketplace
// update`), never by writing its records.
//
//   GET    /api/skills/plugins                        -> PluginsResponse
//   GET    /api/skills/plugins/:id                    -> PluginResponse (404: not in the listing)
//   POST   /api/skills/plugins/:id/install   PluginInstallRequest -> PluginActionResponse
//   POST   /api/skills/plugins/:id/update    PluginInstallChoice  -> PluginActionResponse
//   POST   /api/skills/plugins/:id/uninstall PluginInstallChoice  -> PluginActionResponse
//   POST   /api/skills/marketplaces/:name/refresh                 -> PluginActionResponse
//
// `:id` is `<plugin>@<marketplace>`, looked up in the server's own listing; a scope is one of
// user, project and local, a project is a SkillDestination key and a checkout's index, an install
// is its index in PluginSummary.installs. No path, URL or argument comes from a request. The
// changes have the same checks as the skills' (the token, this machine, this server's page); a
// command that fails answers 200 with `ok: false` and what it printed. One runs at a time (409).

/** Where a marketplace's catalogue says a plugin is fetched from. */
export type PluginOriginKind =
  | 'path'
  | 'github'
  | 'url'
  | 'git-subdir'
  | 'npm'
  | 'archive'
  | 'command'
  | 'other';

export interface PluginOrigin {
  kind: PluginOriginKind;
  /** github: owner/repo. */
  repo?: string | null;
  /** url, git-subdir, archive: the address. */
  url?: string | null;
  /** path: inside the marketplace; git-subdir: inside the repository. */
  path?: string | null;
  ref?: string | null;
  sha?: string | null;
  /** npm: the package. */
  package?: string | null;
}

export interface PluginMarketplace {
  name: string;
  /** How it was added, as Claude Code recorded it: github, git, url, directory, file, ... */
  source: string | null;
  /** owner/repo, the URL or the path it was added from. */
  from: string | null;
  /** Where Claude Code keeps its catalogue on this machine. */
  location: string | null;
  description: string | null;
  owner: string | null;
  /** When Claude Code last fetched it. */
  updatedAt: number | null;
  /** Refreshed and its plugins updated in the background; null when its record does not say. */
  autoUpdate: boolean | null;
  /** Plugins its catalogue lists. */
  plugins: number;
  /** Why its catalogue could not be read: none on disk, not JSON, no plugin list. Null when read. */
  problem: 'missing' | 'unreadable' | 'invalid' | null;
  /** In Claude Code's known_marketplaces.json; false for one only an install still names. */
  known: boolean;
}

/** on: installed and turned on; off: installed and off everywhere; available: not installed. */
export type PluginState = 'on' | 'off' | 'available';

export interface PluginInstallInfo extends SkillPluginInstall {
  /** On for this install, in the settings files that decide it. */
  enabled: boolean;
  /** The project a project or local install belongs to, by name, when Vitrine knows it. */
  project: string | null;
  updatedAt: number | null;
  /** The catalogue offers another version (or another commit) than this install has. */
  update: boolean;
}

export interface PluginSummary {
  /** <plugin>@<marketplace>: the install id and the enabledPlugins key. */
  id: string;
  name: string;
  marketplace: string;
  displayName: string | null;
  description: string | null;
  author: string | null;
  category: string | null;
  tags: string[];
  /** The version the catalogue offers; null when it does not say. */
  version: string | null;
  homepage: string | null;
  repository: string | null;
  origin: PluginOrigin;
  state: PluginState;
  installs: PluginInstallInfo[];
  /** Some install is behind the catalogue. */
  update: boolean;
  /** In its marketplace's catalogue; false for an install the catalogue no longer lists. */
  listed: boolean;
}

export interface PluginsResponse {
  marketplaces: PluginMarketplace[];
  plugins: PluginSummary[];
  /** Where a plugin can be installed for one project: the projects Vitrine knows, their checkouts. */
  projects: SkillDestination[];
  /** The claude command the changes run; null when none was found (they are then refused). */
  command: string | null;
  now: number;
}

/** A skill or an older command a plugin brings. */
export interface PluginSkillPart {
  name: string;
  /** How it is started: `<plugin>:<name>`. */
  invocation: string;
  kind: 'skill' | 'command';
  description: string | null;
  /** Characters it adds to every session's skill listing (0: none). */
  listingChars: number;
  /** Its page on the Skills page, when it is installed and listed there. */
  skillId: string | null;
}

export interface PluginAgentPart {
  name: string;
  description: string | null;
}

/** One hook: the event it runs on, and what it runs. */
export interface PluginHookPart {
  event: string;
  matcher: string | null;
  /** command, http, prompt, agent, ... */
  type: string;
  /** The command, the URL or the prompt, as written (cut at 500 characters). */
  run: string | null;
}

/** An MCP server, a language server or a background monitor the plugin starts. */
export interface PluginServerPart {
  name: string;
  /** stdio, http, sse, bundle; a monitor's `when`. */
  transport: string;
  command: string | null;
  args: string[];
  url: string | null;
  /** Names of the environment variables and headers it is given (never their values). */
  env: string[];
  description?: string | null;
}

export interface PluginContents {
  /** Read from the marketplace's copy (catalogue) or from the installed copy (install). */
  from: 'catalogue' | 'install';
  /** The plugin's folder they were read from. */
  path: string;
  /** Its manifest's name: what its skills are started with, before the colon. */
  name: string;
  skills: PluginSkillPart[];
  agents: PluginAgentPart[];
  hooks: PluginHookPart[];
  mcpServers: PluginServerPart[];
  lspServers: PluginServerPart[];
  monitors: PluginServerPart[];
  /** Files in bin/, put on the Bash tool's PATH while the plugin is on. */
  executables: string[];
  /** Characters its skills' descriptions add to every session's skill listing. */
  listingChars: number;
  /** What could not be read, in words: a path that leaves the plugin, a file that does not parse. */
  problems: string[];
}

export interface PluginResponse {
  plugin: PluginSummary;
  marketplace: PluginMarketplace | null;
  /**
   * What it brings into every session; null when the catalogue only says where to fetch it from
   * (a repository, a package) and it is not installed: Claude Code knows its parts only then.
   */
  contents: PluginContents | null;
  /** Its README as written (cut at 64 kB); null when it has none here. */
  readme: string | null;
  now: number;
}

export interface PluginInstallRequest {
  scope: 'user' | 'project' | 'local';
  /** project and local: a SkillDestination key of kind project. */
  project?: string | null;
  /** The index of one of its checkouts; 0 when not given. */
  checkout?: number;
}

export interface PluginInstallChoice {
  /** The index of the install in PluginSummary.installs. */
  install: number;
}

export interface PluginActionResponse {
  ok: boolean;
  action: 'install' | 'update' | 'uninstall' | 'refresh';
  /** Claude Code's own message. */
  message: string;
  /** The command as it ran, in words. */
  command: string;
  /** What it printed, standard output then standard error (cut at 64 kB). */
  output: string;
  /** Claude Code's code for a failure (not_found, not_installed_at_scope, ...); null when none. */
  failureCode?: string | null;
  /** The marketplace wants a command run to fetch the plugin: shown, never accepted from here. */
  shownCommand?: string | null;
  /** update: the versions before and after. */
  from?: string | null;
  to?: string | null;
  /** The plugin after the change; null when it is no longer listed. */
  plugin?: PluginSummary | null;
}

// ------------------------------------------------------------- session state
//
// What Claude Code itself keeps track of for a session, read from its transcript by the same
// cursor-based reader as the calls (src/core/session-state.ts), and sent with the calls when it
// changed. Times are epoch milliseconds. Texts are the owner's private words: redacted, clipped
// and shown as text or sanitised Markdown only. See docs/sessions.md, "State".

/** active: set and evaluated after each turn; met: the evaluator said it holds; cleared: `/goal clear` or a new conversation; failed: judged impossible or ended by an error. */
export type SessionGoalState = 'active' | 'met' | 'cleared' | 'failed';

/** The goal set with `/goal`: Claude keeps working until a model judges the condition met. */
export interface SessionGoal {
  condition: string;
  state: SessionGoalState;
  setAt: number | null;
  /** When it was met, cleared or failed. */
  endedAt: number | null;
  /** The evaluator's newest reason. */
  reason: string | null;
  /** Turns evaluated, tokens spent and time taken, as Claude Code says once the goal is met. */
  turns: number | null;
  tokens: number | null;
  durationMs: number | null;
}

/** drafting: plan mode on, no plan proposed yet; proposed: waiting for approval. */
export type PlanState = 'drafting' | 'proposed' | 'approved' | 'rejected';

export interface SessionPlan {
  state: PlanState;
  /** The plan's Markdown (from the proposal, or from its plan file while drafting); null when unknown. */
  text: string | null;
  /** The plan file's name, as Claude Code named it. */
  file: string | null;
  at: number | null;
}

/** default (shown as Manual), acceptEdits, plan, auto, dontAsk, bypassPermissions; any other value as written. */
export type PermissionMode = string;

export interface SessionModes {
  /** As of the newest prompt or turn end; Claude Code writes no line when it only changes. */
  permission: PermissionMode | null;
  /** The model of the newest reply, its id. */
  model: string | null;
  /** Its name as Claude Code says it ("Opus 5.5"). */
  modelName: string | null;
  /** low, medium, high, xhigh or max, as the newest reply ran. */
  effort: string | null;
  /** The newest reply ran in fast mode. */
  fast: boolean;
  /** The output style named in the newest reminder; null for the default. */
  outputStyle: string | null;
}

export interface SessionContext {
  /** Tokens in the context window after the newest reply (input, cache writes and reads). */
  tokens: number | null;
  /** The model's context window, from Claude Code's model list; null when unknown. */
  window: number | null;
  /** Compactions in the part of the transcript read (see `cut` on the answer). */
  compactions: number;
  lastCompaction: {
    at: number | null;
    /** manual (`/compact`) or auto. */
    trigger: string | null;
    before: number | null;
    after: number | null;
  } | null;
  /** The newest compactions in the part read, oldest first, at most 20. Absent from older servers. */
  history?: SessionCompactionMark[];
  /**
   * The session's auto-compact window (the one its context is counted in, as its reminders and
   * Claude Code's status line count) and about where in it Claude Code compacts by itself (null
   * when its automatic compaction is off), as the session's hooks found it in its own environment,
   * else as its model, settings files and Vitrine's environment say (sessionWindow in
   * src/core/compact.ts). Absent from older servers.
   */
  autoWindow?: number | null;
  autoAt?: number | null;
  /** Rewind points (file checkpoints) in the part read. */
  checkpoints: number;
  /** Claude Code's own cost figures, as it last saved them. */
  cost: { usd: number; linesAdded: number | null; linesRemoved: number | null } | null;
}

/** A compaction, as the transcript records it. */
export interface SessionCompactionMark {
  at: number | null;
  /** manual (`/compact`) or auto. */
  trigger: string | null;
  before: number | null;
  after: number | null;
  /** What the `/compact` asked the summary to keep; null for none, or an automatic one. */
  focus: string | null;
}

/**
 * Self-compaction (docs/compaction.md): the reminders Vitrine's hooks sent the session and the
 * compactions Claude asked for with `vitrine compact`, from the store.
 */
export interface SessionSelfCompact {
  /** The Self-compaction setting. */
  on: boolean;
  /** The Remind from setting: a percentage of the auto-compact window. */
  remindAt: number;
  /** The newest reminders, oldest first, at most 20. */
  reminders: SelfCompactReminder[];
  /** The newest requests, oldest first, at most 20. */
  requests: SelfCompactRequest[];
  /** The transcript's compactions (SessionContext.history), each with who started it, oldest first. */
  compactions: SelfCompaction[];
}

/** A compaction and who started it. */
export interface SelfCompaction {
  at: number | null;
  /**
   * claude: Claude, through `vitrine compact`; person: someone typed `/compact` (perhaps because
   * Claude asked them to: then `request` is set); auto: Claude Code by itself.
   */
  by: 'claude' | 'person' | 'auto';
  focus: string | null;
  before: number | null;
  after: number | null;
  /** The request it carried out, and that request's handoff and its item on the session's page. */
  request: string | null;
  handoff: string | null;
  itemId: number | null;
}

export interface SelfCompactReminder {
  at: number;
  /** The context's size then, and the auto-compact window it was measured against. */
  tokens: number;
  window: number;
  /** Claude Code's own compaction was near. */
  late: boolean;
}

/**
 * waiting: for the turn to end; compacting: /compact typed; compacted; continued: compacted and
 * told to continue; failed (`reason` says why); cancelled; asked: Vitrine could not type into the
 * session and Claude asked the person to.
 */
export type SelfCompactState =
  | 'waiting'
  | 'compacting'
  | 'compacted'
  | 'continued'
  | 'failed'
  | 'cancelled'
  | 'asked';

export interface SelfCompactRequest {
  id: string;
  at: number;
  focus: string;
  /** Claude asked to continue from the handoff afterwards. */
  continueAfter: boolean;
  /** Where Vitrine types the /compact: a Vitrine terminal, a herdr pane, or nowhere (asked). */
  host: 'vitrine' | 'herdr' | 'none';
  state: SelfCompactState;
  reason: string | null;
  sentAt: number | null;
  compactedAt: number | null;
  /** The handoff file, and the item on the session's page holding a copy of it. */
  handoff: string | null;
  itemId: number | null;
}

export type BackgroundKind = 'command' | 'monitor' | 'workflow' | 'subagent' | 'teammate';

export interface SessionBackgroundTask {
  /** Claude Code's task id (or the Agent call's id for a subagent). */
  id: string;
  kind: BackgroundKind;
  /** Its description, else its command or name; redacted, clipped. */
  label: string;
  state: 'running' | 'done' | 'failed' | 'stopped';
  startedAt: number | null;
  endedAt: number | null;
}

/** cron: scheduled with CronCreate or a fixed-interval `/loop`; wakeup: the next turn a self-paced loop asked for. */
export type ScheduleKind = 'cron' | 'wakeup';

export interface SessionSchedule {
  id: string;
  kind: ScheduleKind;
  /** The schedule in Claude Code's words or as a cron expression. */
  schedule: string | null;
  /** The prompt it runs (or the wakeup's reason); redacted, clipped. */
  prompt: string | null;
  recurring: boolean;
  /** When it fires next, when known. */
  nextAt: number | null;
  /** When it last fired. */
  firedAt: number | null;
}

export interface SessionEnvironment {
  cwd: string | null;
  worktree: { name: string | null; path: string | null; branch: string | null } | null;
  /** Folders added with `/add-dir` or `--add-dir`. */
  addedDirs: string[];
  /** The name set with `/rename` or `--name`, else Claude's own title. */
  name: string | null;
  /** MCP servers whose tools the session called, and those that failed to connect or need a login. */
  mcpUsed: string[];
  mcpFailed: string[];
  mcpNeedsAuth: string[];
  /** Skills the session used. */
  skills: string[];
  /** Instruction and memory files Claude Code loaded (CLAUDE.md, rules, auto memory), with their kind. */
  memory: { path: string; kind: string | null }[];
  /** The agent team it leads or belongs to. */
  team: string | null;
  /** Claude Code's version, as the newest line says. */
  version: string | null;
}

export interface SessionState {
  goal: SessionGoal | null;
  plan: SessionPlan | null;
  modes: SessionModes;
  context: SessionContext;
  /** Background commands, monitors, workflows, subagents and teammates: running ones, and ones ended in the last 10 minutes. */
  background: SessionBackgroundTask[];
  /** Scheduled prompts and wakeups that have yet to fire (only while the session runs, unless kept on disk). */
  scheduled: SessionSchedule[];
  /** Prompts typed while Claude worked, not sent yet; oldest first. */
  queued: string[];
  /** What Claude Code waits on (its live session file): `permission prompt`, `dialog open`, `input needed`, `sandbox request`. */
  waitingFor: string | null;
  environment: SessionEnvironment;
  /**
   * The newest question dialog Claude opened (an AskUserQuestion call) that has no answer in the
   * transcript yet, whether or not it still shows. Absent from older servers.
   */
  asking?: SessionAsking | null;
}

/** A question dialog Claude Code opened for the session: its call and its questions, unanswered. */
export interface SessionAsking {
  /** The AskUserQuestion call's id. */
  callId: string;
  /** When Claude asked. */
  at: number | null;
  questions: AskedQuestion[];
  /** Read from the screen, which shows one question of several at a time: there are more. */
  more?: boolean;
}

/** The parts a session's row shows as marks (GET /api/calls/now). */
export interface StateMarks {
  /** The active goal's condition, clipped. */
  goal: string | null;
  /** Plan mode is on. */
  plan: boolean;
  /** A permission mode worth a mark (bypassPermissions); null for the everyday ones. */
  mode: PermissionMode | null;
  /** Scheduled prompts and wakeups, and the soonest next time. */
  scheduled: number;
  nextAt: number | null;
  /** Background work running: commands, monitors, workflows, subagents, teammates. */
  background: number;
}

// ------------------------------------------------------------------- helper
//
// The helper: a small Claude conversation inside the app that finds sessions, opens pages,
// changes the owner's preferences (with Undo) and proposes sessions as cards the owner presses
// (src/server/helper/, docs/helper.md). Its endpoints pass the hosted sessions' checks: this
// server's name in Host, the app's own pages (Origin, Sec-Fetch-Site), this machine or the board
// access token, and the terminal token in X-Vitrine-Token. While the `helper` setting is off they
// answer 403 and do nothing.
//
//   GET    /api/helper                 -> HelperState
//   GET    /api/helper/stream          NDJSON, one HelperEvent a line, while the box is open; a
//                                      `state` first, a `ping` every 25 s; no idle timeout
//   POST   /api/helper/messages        HelperSend      -> HelperState (the answer streams)
//                                      409 while it answers, 429 past the daily cap or the
//                                      owner's usage limit, 503 without a usable claude
//   POST   /api/helper/stop            stops the answer -> HelperState
//   POST   /api/helper/new             a new, empty conversation -> HelperState
//   POST   /api/helper/continue        HelperContinue: an earlier one becomes current -> HelperState
//   POST   /api/helper/undo            HelperUndo: puts a message's changes back -> HelperState

/** answering: being written; cut: a server restart ended it; stopped: the owner stopped it. */
export type HelperMessageState = 'done' | 'answering' | 'cut' | 'stopped' | 'failed';

/** A session's state in the helper's words. */
export type HelperSessionState = 'running' | 'needs-you' | 'sleeping' | 'ended';

/** One tool the helper used, as a quiet line ("Looked through 38 sessions"). */
export interface HelperStep {
  /** The tool's name (find_sessions, change_settings...). */
  tool: string;
  /** How many things it went through or found, when it says. */
  count?: number | null;
  /** What it looked for or opened, a few words. */
  subject?: string | null;
  failed?: boolean;
}

/** Something to open: a session, an action item, a page. `path` is an app path. */
export interface HelperRow {
  id: string;
  title: string;
  /** A second line: the project, the session an item belongs to. */
  detail?: string | null;
  state?: HelperSessionState | null;
  /** When it was last active. */
  at?: number | null;
  ticket?: string | null;
  path: string;
  /** The words that matched, for a session found by what it said. */
  match?: string | null;
}

/** A setting the helper changed, with what it was: Undo puts `before` back. */
export interface HelperChange {
  key: string;
  label: string;
  before: unknown;
  after: unknown;
  beforeText: string;
  afterText: string;
  /** Put back since. */
  undone?: boolean;
  /** This line is itself an undo (no Undo of its own). */
  revert?: boolean;
}

/** A proposal the owner decides on with a button; nothing has happened yet. */
export type HelperCard =
  | {
      kind: 'new-session';
      project: string | null;
      projectName: string | null;
      /** The folder New session opens with; null: its own default for the project. */
      folder: string | null;
      ticket: string | null;
      title: string | null;
      prompt: string | null;
      /** Where New session will start it, by the dialog's own rule; absent from an older server. */
      where?: StartWhere | null;
    }
  | {
      kind: 'resume';
      /** Claude's session id. */
      session: string;
      title: string;
      project: string | null;
    }
  | {
      kind: 'wake' | 'stop';
      /** The hosted session's id. */
      hosted: string;
      title: string;
      project: string | null;
    }
  | {
      /**
       * A change to a project's sections (docs/project-sections.md): nothing changes until the
       * owner presses Apply, which sends `input` to the project's sections endpoints as the
       * project page does. Absent from an older server.
       */
      kind: 'project-section';
      action: 'add' | 'change' | 'remove';
      project: string;
      projectName: string;
      /** The section changed or removed; null when adding. */
      section: string | null;
      /** Its title before the change; null when adding. */
      current: string | null;
      /** What adding or changing sends (instructions with the version they were read at). */
      input: ProjectSectionPatch | null;
      /** Each field that changes, in words, the instructions whole. */
      lines: { label: string; text: string }[];
    };

export interface HelperMessage {
  id: string;
  role: 'owner' | 'helper';
  text: string;
  state: HelperMessageState;
  at: number;
  steps: HelperStep[];
  rows: HelperRow[];
  cards: HelperCard[];
  changes: HelperChange[];
  /** Pages it offered to open. */
  links: HelperRow[];
  /** A page it opened at once ("take me to..."). */
  navigate?: string | null;
  /** Why it failed or stopped, in words. */
  error?: string | null;
  model?: string | null;
  costUsd?: number | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  /** From the message's arrival to the first word of the answer. */
  firstWordMs?: number | null;
}

/** first: the first ever; new: the owner asked; quiet: after the quiet time; summary: after it, with a summary; continued: an earlier one made current again. */
export type HelperStart = 'first' | 'new' | 'quiet' | 'summary' | 'continued';

export interface HelperConversation {
  id: string;
  startedAt: number;
  /** The owner's last message, or when it was made current. */
  lastAt: number;
  start: HelperStart;
  /** The conversation before it, for the divider's link. */
  previous?: HelperEarlier | null;
  messages: HelperMessage[];
}

export interface HelperEarlier {
  id: string;
  startedAt: number;
  lastAt: number;
  /** Its first message, cut. */
  title: string;
  messages: number;
}

export interface HelperState {
  enabled: boolean;
  conversation: HelperConversation | null;
  /** Earlier conversations, newest first (the last ten of the kept days). */
  earlier: HelperEarlier[];
  /** The helper message being written, or null. */
  answering: string | null;
  /** The quiet time has passed: the next message starts a new conversation. */
  freshNext: boolean;
  quietMinutes: number;
  afterQuiet: HelperAfterQuiet;
  model: HelperModel;
  today: { costUsd: number; capUsd: number; messages: number };
  /** The owner's Claude usage limit, as the last answer reported it. */
  limit: { status: 'warning' | 'reached'; resetsAt: number | null } | null;
  /** Why it cannot answer now (no claude command, too old), in words; null when it can. */
  problem: string | null;
}

export type HelperEvent =
  | { t: 'state'; state: HelperState }
  | { t: 'message'; message: HelperMessage }
  | { t: 'text'; message: string; text: string }
  | { t: 'navigate'; message: string; path: string }
  | { t: 'ping' };

export interface HelperSend {
  text: string;
  /** The page the owner is on (path and search), told to the helper. */
  page?: string | null;
}

export interface HelperContinue {
  id: string;
}

export interface HelperUndo {
  /** The helper message whose changes to put back. */
  message: string;
}

// --------------------------------------------------------------- the master agent
//
// One long-lived chat that knows every session Vitrine can reach and manages them (src/server/
// master/, docs/master.md). Its endpoints pass the hosted sessions' checks, as the helper's do.
// While the `master` setting is off they answer 403 and do nothing.
//
//   GET    /api/master                 -> MasterState
//   GET    /api/master/stream          NDJSON, one MasterEvent a line; a `state` first, a `ping`
//                                      every 25 s; no idle timeout
//   POST   /api/master/messages        MasterSend -> MasterState (the answer streams); 409 while
//                                      it answers or while Master acts is off, 429 past the daily
//                                      limit or the owner's usage limit, 503 without a usable claude
//   POST   /api/master/stop            stops the answer -> MasterState
//   POST   /api/master/new             a new, empty conversation -> MasterState
//   GET    /api/master/conversations   -> MasterEarlierList: the earlier conversations, the one left
//                                      last first
//   GET    /api/master/conversations/:id  -> MasterEarlierConversation: one of them, to read
//   POST   /api/master/conversations/:id/continue  it becomes the current one, the current one an
//                                      earlier one -> MasterState; 409 while it answers
//   DELETE /api/master/conversations/:id  Delete now -> MasterEarlierList: gone from the list at
//                                      once, for good after a few seconds
//   POST   /api/master/conversations/:id/keep  Undo of Delete now -> MasterEarlierList; 404 once gone
//   POST   /api/master/cards/:id       MasterPress: the server runs the card's act, no model ->
//                                      MasterState; 409 with why when done, dismissed or stale
//   POST   /api/master/actions/:id/undo  puts a reversible act back -> MasterState; 409 with why
//   POST   /api/master/messages/:id/undo  puts back an answer's change lines (settings, Inbox
//                                      marks, a reminder) -> MasterState; 409 with why
//   POST   /api/master/direct          MasterDirect: the owner's own words typed into a session
//                                      (Send as mine), by the chat's prompt path and refusals
//   POST   /api/master/off             Master acts off: the answer stops, open cards go stale
//   POST   /api/master/on              Master acts back to what it was before Off (When spoken to
//                                      when nothing says)
//   POST   /api/master/check-in        Check in now: one check-in by the same path as a scheduled
//                                      one, with its holds -> MasterState; 409 with why when held.
//                                      Mac-only (src/server/mac-only.ts)

/** An act the master can propose or do on a session. */
export type MasterCardKind =
  | 'start'
  | 'resume'
  | 'wake'
  | 'stop'
  | 'sleep'
  | 'compact'
  | 'archive'
  | 'keep_awake'
  | 'rename'
  /** A message the master types into one or more sessions. */
  | 'send'
  /** An answer to a recorded question, or to Claude Code's question dialog. */
  | 'answer_question'
  /** An answer to a held permission prompt: allow, deny, always. */
  | 'answer_permission'
  /** An answer to a held plan: approve into a mode, or keep planning. */
  | 'answer_plan'
  /** A memory kept at once (done, with Undo), or a rule kept only when the owner presses Keep. */
  | 'remember'
  /** A team made of sessions (docs/teams.md): always a card, with Undo once pressed. */
  | 'team'
  /** A team paused, let go on, stopped or archived (`team.act`): always a card. */
  | 'team_act';

/** open: waits for a press; done; refused: dismissed; stale: the target changed; failed. */
export type MasterCardState = 'open' | 'done' | 'refused' | 'stale' | 'failed';

/** A session a card or a message names: the hosted id, its title then, its project. */
export interface MasterTarget {
  hosted: string;
  title: string;
  project: string | null;
}

/** A card: one act on one session, its exact target and what it will type or set. */
export interface MasterCard {
  id: string;
  kind: MasterCardKind;
  state: MasterCardState;
  /** null for a new session. */
  target: MasterTarget | null;
  /** A new session (start) or one resumed: where, what, which model. */
  start?: {
    project: string | null;
    projectName: string | null;
    folder: string | null;
    where?: StartWhere | null;
    ticket: string | null;
    title: string | null;
    prompt: string | null;
    model: string | null;
    /** resume: the Claude session it continues. */
    resume?: string | null;
    /**
     * start, for a ticket with no prompt: the first message the server makes from the setting
     * `ticketStartPrompt` and the ticket (src/core/ticket-start.ts), shown in place of `prompt`;
     * a press sends these words, whatever the ticket is called by then. Absent from older servers.
     */
    ticketPrompt?: string | null;
    /** What it will run in, asked for by name; absent: the setting startBacking decides. */
    backing?: HostedBacking | null;
  } | null;
  /** rename: the title before and after. */
  rename?: { from: string | null; to: string } | null;
  /** compact: the focus. */
  focus?: string | null;
  /** archive: true archives, false brings back; keep_awake: on or off. */
  on?: boolean | null;
  /** wake: what the next message reads again, when the cache is gone (src/shared/cold-send.ts). */
  cold?: { tokens: number | null } | null;
  /** Why it waits for a press, in words: "named in words, not picked with @", "it is working". */
  why?: string | null;
  /** What happened, or why it went stale or failed. */
  outcome?: string | null;
  decidedAt?: number | null;
  /**
   * press: the owner pressed it; asked-now: the server's rule let it act at once; right-away: the
   * master acted at once under "Act right away" (masterConfirm auto).
   */
  decidedBy?: 'press' | 'asked-now' | 'right-away' | null;
  /**
   * The act's record, with whether it can still be put back. `stale`: why a start's Undo (Stop and
   * archive it) no longer applies, once a press found it so (absent from older servers).
   */
  action?: { id: string; undoable: boolean; undone: boolean; stale?: string | null } | null;
  /** start and resume: the hosted session it started. */
  started?: string | null;
  /** send: the exact text typed, and each target with its tick and what became of it. */
  send?: { text: string; targets: MasterSendTarget[] } | null;
  /** answer_question, answer_permission, answer_plan: what it answers and the master's suggestion. */
  answer?: MasterAnswer | null;
  /** remember: what is kept; id null while a rule waits for Keep; gone once forgotten. */
  memory?: MasterCardMemory | null;
  /** team: what a press makes; `id` once it is made. team_act: whose, and what. Absent from older servers. */
  team?: MasterCardTeam | null;
  /**
   * send: a message waiting for the session's turn to end ("send when idle"), sent then by the
   * server with no model call, until `until`; Cancel dismisses it. Absent from older servers.
   */
  pending?: { until: number } | null;
}

/** What a team_act card does to a team: stop ends the turns that run, archive puts its sessions away. */
export type MasterTeamAct = 'pause' | 'go_on' | 'stop' | 'archive';

/** The team a card proposes: its sessions, and which of them leads. */
export interface MasterCardTeam {
  id: string | null;
  name: string;
  goal: string | null;
  members: MasterTarget[];
  /** The hosted id of its lead; null: none. */
  lead: string | null;
  /** team_act alone: what a press does to these sessions of it. */
  act?: MasterTeamAct;
}

/** The memory a remember card shows. */
export interface MasterCardMemory {
  id: string | null;
  kind: MasterMemoryKind;
  scope: MasterMemoryScope;
  scopeName: string | null;
  text: string;
  gone: boolean;
  /** A rule the master kept, changed or retired: its line says which. Absent for other memories. */
  change?: 'new' | 'changed' | 'retired' | null;
}

/** One target of a send card. */
export interface MasterSendTarget {
  target: MasterTarget;
  /** Sent on the press. A target that cannot take the message is never ticked. */
  ticked: boolean;
  /** Why it cannot take the message (Vitrine does not run it, a cap), in words; null when it can. */
  refused: string | null;
  /** What happened when the card was pressed: "Sent.", "Not ticked.", why it failed. */
  outcome: string | null;
}

/** What an answer card answers, and the answer the master suggests. */
export interface MasterAnswer {
  /** The Claude session asked. */
  sessionId: string;
  /** A recorded question's id (answer_question); null for a held request. */
  question: string | null;
  /** The held request's id (a permission, a plan, a question dialog); null for a recorded question. */
  request: string | null;
  /** What it asks, in a line: the question, the tool and its target, a plan. */
  asks: string;
  /** The answer to a held request, as To do's card gives it. */
  answer: ChatAnswer | null;
  /** The words answering a question. */
  text: string | null;
  /** It changes an answer the session has heard: the answer that stands until then. */
  change?: { before: string | null } | null;
  /** Why the master suggests it. */
  reason: string | null;
}

/** What a session wrote or asked, posted into the chat by a watch, with no model call. */
export interface MasterNote {
  /**
   * reply, question, ended: what a watch posted. waiting, failed, heavy, cache: what an event rule
   * posted while Master acts is "Also on events" (src/server/master/events.ts); its card, if any,
   * is on the same message. told, asked: what a session wrote to the master itself with
   * `vitrine master tell` or `ask` (src/server/master/talk.ts); an ask's answer is the message's
   * text, and a session it proposed a start card on the same message.
   */
  kind:
    | 'reply'
    | 'question'
    | 'ended'
    | 'waiting'
    | 'failed'
    | 'heavy'
    | 'cache'
    | 'told'
    | 'asked';
  target: MasterTarget;
  /** The reply's first 600 characters, the question, why the watch ended, or what a session wrote. */
  text: string;
  at: number;
  /** The card whose send it answers: the page shows it under that card. */
  card?: string | null;
  /** told and asked: which session wrote it, and what became of the answer. */
  talk?: MasterTalk | null;
}

/** What Vitrine keeps with a session's message to the master. */
export interface MasterTalk {
  /** The Claude session that wrote it, found by its process: it alone reads the answer. */
  session: string;
  /** When it went in front of a turn of the master's own chat; absent while it waits for one. */
  heardAt?: number | null;
  /**
   * How the answer reached the session: read by its command, typed into it as a prompt, or kept
   * for `vitrine master answer` alone (it could not be typed). Absent while it has not.
   */
  sent?: 'command' | 'prompt' | 'kept' | null;
}

// A session writes to the master (docs/master.md, "Sessions write to it"), by `vitrine master`:
//
//   POST /api/master-talk/messages            { kind: tell | ask, text } -> MasterTalkMessage
//   POST /api/master-talk/messages/:id/take   { wait?: seconds, at most 8 } -> MasterTalkMessage:
//                                             how it stands, and its answer once there is one
//
// A command on this machine below a Claude Code session only: the server finds the session by the
// process that asks, so it writes as itself and takes its own answers. 403 while the master or the
// setting masterTalk is off, 409 and 429 with the words why for a limit.

/** A session's message to the master, as that session sees it. */
export interface MasterTalkMessage {
  id: string;
  kind: 'tell' | 'ask';
  at: number;
  /** told: a tell, which gets no answer. waiting: being answered. */
  state: 'told' | 'waiting' | 'answered' | 'failed';
  answer: string | null;
  /** Why there is no answer, in words. */
  error: string | null;
  /** Vitrine runs the session, so an answer that comes late is typed into it. */
  typed: boolean;
}

export interface MasterMessage {
  id: string;
  /** owner: the owner's words; master: an answer; event: a note a watch posted. */
  role: 'owner' | 'master' | 'event';
  text: string;
  state: HelperMessageState;
  at: number;
  /** Who started the turn. */
  startedBy: 'owner' | 'event' | 'schedule';
  /** owner: the sessions picked with @, in order. */
  picks: MasterTarget[];
  /** owner: Send as mine, typed into this session with no model call; its outcome. */
  direct?: { target: MasterTarget; sent: boolean; error?: string | null } | null;
  steps: HelperStep[];
  rows: HelperRow[];
  links: HelperRow[];
  cards: MasterCard[];
  /**
   * What it changed through the helper's tools (settings, Inbox marks, a reminder), each line as
   * the helper's box shows it, with Undo; absent from an older server.
   */
  changes?: HelperChange[] | null;
  /** The helper's proposal cards it made (a project section's change), pressed as in the box; absent from an older server. */
  proposals?: HelperCard[] | null;
  note?: MasterNote | null;
  /** A check-in the master wrote at a set time (or for Check in now), not an answer to the owner. */
  checkIn?: { at: number; by: 'schedule' | 'owner' } | null;
  navigate?: string | null;
  error?: string | null;
  model?: string | null;
  costUsd?: number | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  firstWordMs?: number | null;
}

export interface MasterConversation {
  id: string;
  startedAt: number;
  lastAt: number;
  messages: MasterMessage[];
}

/** One earlier conversation of the master, as its list shows it. */
export interface MasterEarlier {
  id: string;
  /** The owner's first words in it, cut; empty when they wrote nothing (check-ins, notes). */
  title: string;
  startedAt: number;
  /** When something was last written in it. */
  lastAt: number;
  messages: number;
  /**
   * When it is deleted unless it is continued: masterKeepDays after its last use, after it was left,
   * or after a server first had this list, whichever is latest.
   */
  deleteAt: number;
}

export interface MasterEarlierList {
  /** masterKeepDays. */
  keepDays: number;
  conversations: MasterEarlier[];
}

/** One earlier conversation to read. */
export interface MasterEarlierConversation extends Omit<MasterEarlier, 'messages'> {
  messages: MasterMessage[];
  /** False when Claude's side of it is gone: continued, the master starts fresh in it. */
  resumes: boolean;
}

export interface MasterState {
  enabled: boolean;
  acts: MasterActs;
  conversation: MasterConversation | null;
  /** The master message being written, or null. */
  answering: string | null;
  model: HelperModel;
  today: { costUsd: number; capUsd: number; messages: number };
  limit: { status: 'warning' | 'reached'; resetsAt: number | null } | null;
  /** Why it cannot answer now (no claude command, too old), in words; null when it can. */
  problem: string | null;
  /** Sessions watched for their reply. */
  watching: { hosted: string; title: string; since: number }[];
  /** Scheduled check-ins: on or off, the next time, the last one's outcome. Absent from older servers. */
  checkIns?: MasterCheckIns | null;
  /** masterConfirm: auto shows "Acting right away" beside the switch. Absent from older servers. */
  confirm?: MasterConfirm | null;
}

/** Why a check-in was held (docs/master.md, "Check-ins"). */
export type MasterCheckInHold =
  | 'master-off'
  | 'acts-off'
  | 'answering'
  | 'budget'
  | 'limit'
  | 'recent';

/** sent: posted; nothing: nothing new, no model call; held; stopped by the switch; failed. */
export type MasterCheckInOutcome = 'sent' | 'nothing' | 'held' | 'stopped' | 'failed';

/** One check-in as decided: by the schedule at a slot, or by the owner's Check in now. */
export interface MasterCheckIn {
  /** The time it was due; for Check in now, when it was pressed. */
  slot: number;
  /** When it was decided. */
  at: number;
  by: 'schedule' | 'owner';
  outcome: MasterCheckInOutcome;
  hold?: MasterCheckInHold | null;
  /** Why it was held, stopped or failed, in words. */
  why?: string | null;
  /** The chat entry it posted. */
  message?: string | null;
}

export interface MasterCheckIns {
  /** The setting masterCheckIns. */
  on: boolean;
  /** masterCheckInTimes, valid ones only, earliest first. */
  times: string[];
  /** The next time one is due while on, else null. */
  nextAt: number | null;
  last: MasterCheckIn | null;
}

export type MasterEvent =
  | { t: 'state'; state: MasterState }
  | { t: 'message'; message: MasterMessage }
  | { t: 'text'; message: string; text: string }
  | { t: 'navigate'; message: string; path: string }
  | { t: 'ping' };

export interface MasterSend {
  text: string;
  /** Hosted session ids picked with @, at most 10. */
  picks?: string[];
}

export interface MasterPress {
  /** Dismiss the card instead of acting. */
  dismiss?: boolean;
  /** send: the hosted ids ticked (at most 10); absent: every target that can take it. */
  ticks?: string[];
  /** answer_question on a recorded question: now (typed in, waking it) or with the next prompt. */
  via?: AnswerVia;
  /** answer_permission, answer_plan, a question dialog: the owner's own choice on To do's card. */
  answer?: ChatAnswer;
}

export interface MasterDirect {
  /** The hosted session's id. */
  session: string;
  text: string;
}

// ---------------------------------------------------------- the master's memory
//
// What the master keeps about the owner (docs/master.md, "Memory"), shown on the Memory page:
//   GET    /api/master/memory                 -> MasterMemoryState
//   PATCH  /api/master/memory/:id             MasterMemoryEdit -> MasterMemoryState (an edit of
//                                             the text or kind keeps the earlier one as a version)
//   DELETE /api/master/memory/:id             -> MasterMemoryState
//   POST   /api/master/memory/forget-project  { project } -> MasterMemoryState
//   POST   /api/master/memory                 MasterMemoryAdd -> MasterMemoryState ("Add an
//                                             instruction": the owner's own rule, everywhere)
//   GET    /api/master/memory/:id/versions    -> { versions: MasterMemoryVersion[] }, newest first
//   POST   /api/master/memory/:id/restore     { version } -> MasterMemoryState (that version's
//                                             text and kind come back; the one before is kept)
// With masterMemory off, edits answer 409 with why; reading and deleting still work.

/** A rule is a standing instruction to the master, kept only when the owner presses Keep. */
export type MasterMemoryKind = 'preference' | 'fact' | 'decision' | 'rule' | 'note';
/** What a memory is about: the install (everything), one project, one session. */
export type MasterMemoryScope = 'install' | 'project' | 'session';
/** chat: kept in a turn; conversation: the closing pass; session: a session's words, a note only; page. */
export type MasterMemorySource = 'chat' | 'conversation' | 'session' | 'page';

export interface MasterMemory {
  id: string;
  kind: MasterMemoryKind;
  scope: MasterMemoryScope;
  /** The project's or session's id; null for the install. */
  scopeId: string | null;
  /** The project's name or the session's title when it was kept. */
  scopeName: string | null;
  text: string;
  source: MasterMemorySource;
  /** The session or conversation it came from. */
  sourceId: string | null;
  sourceTitle: string | null;
  fromMessageId: string | null;
  createdAt: number;
  updatedAt: number;
  /** When recall last returned it. */
  lastUsedAt: number | null;
  uses: number;
  pinned: boolean;
  /** Earlier versions kept by Edit. */
  versions: number;
  /** A rule (one of the master's instructions): retired, kept with its versions and not loaded. */
  retired?: boolean;
  /** A rule: who wrote its current text, the master (in its chat) or the owner (the Memory page). */
  changedBy?: 'master' | 'owner' | null;
}

/** An earlier version of a memory, for its Restore on the Memory page. */
export interface MasterMemoryVersion {
  id: string;
  kind: MasterMemoryKind;
  text: string;
  at: number;
}

export interface MasterMemoryState {
  /** The masterMemory setting. */
  enabled: boolean;
  memories: MasterMemory[];
}

export interface MasterMemoryEdit {
  text?: string;
  kind?: MasterMemoryKind;
  pinned?: boolean;
  /** A rule: retire it (true) or bring it back (false). */
  retired?: boolean;
}

/** "Add an instruction" on the Memory page: the owner's own rule, kept everywhere. */
export interface MasterMemoryAdd {
  text: string;
}

/** An act of the master's in a session's Activity. */
export interface MasterActionRecord {
  id: string;
  at: number;
  tool: string;
  /** press, asked-now, right-away (the master acting right away), owner or undo. */
  approvedBy: string;
  outcome: string;
  /** What it typed or set, clipped. */
  text: string | null;
  undone: boolean;
}

// ------------------------------------------------------------------- the inbox
//
// What happened and is worth knowing (docs/inbox.md): a notification can be read, dismissed and
// forgotten; nothing waits on it (what waits on the owner is To do). Raised by Vitrine itself
// (src/core/inbox.ts), by a session with `vitrine notify`, or from outside through the API. A
// second raise with the same key folds into the first: its count grows, its time moves on and it
// is unread again. Titles and bodies sent by sessions are untrusted text, shown as text only; the
// link of what a notification is about is built by the server from ids it looked up.
//
//   GET  /api/inbox[?session=ID]   -> InboxResponse (not dismissed, newest first)
//        &view=unread|all|dismissed   only those; all: not dismissed, as with no view
//        &q=WORDS                     2 to 100 characters, each word in the title, the body or a
//                                     session's title, any case; with no view, dismissed ones too
//        &before=MS                   those last raised before then: latestAt of the last one listed
//        With any of the three, 100 at a time; `more` says that older ones follow.
//   POST /api/inbox                InboxSend -> InboxSendResponse (from this machine, or with the
//                                  board access token; rate-limited per session)
//   POST /api/inbox/read           { ids, read } -> InboxChangeResponse
//   POST /api/inbox/dismiss        { ids } or { read: true } (every read one) -> InboxChangeResponse
//   POST /api/inbox/restore        InboxRestore -> InboxChangeResponse (Undo: marks put back)

/** info never toasts; a warning toasts once and shows on its session's page. */
export type InboxSeverity = 'info' | 'notice' | 'warning';

/** What a notification may be about. */
export type InboxAboutType =
  | 'session'
  | 'project'
  | 'setting'
  | 'plugin'
  | 'todo'
  | 'page'
  | 'routine';

/** A page a notification may point at by name (src/shared/inbox-kinds.ts has their paths). */
export type InboxPage =
  | 'board'
  | 'unread'
  | 'inbox'
  | 'todo'
  | 'sessions'
  | 'skills'
  | 'plugins'
  | 'projects'
  | 'days'
  | 'usage'
  | 'limits'
  | 'storage'
  | 'trash'
  | 'settings'
  | 'herdr-import'
  | 'daemon-restart'
  | 'remote-access'
  | 'computers'
  | 'agenda'
  | 'routines'
  | 'improvements'
  | 'improvements-new'
  | 'improvements-reviewer'
  | 'master';

/** What a notification is about, as the server found it. */
export interface InboxAbout {
  type: InboxAboutType;
  /** Session, project, record or routine id, setting key, plugin id or page name. */
  id: string;
  /** Its name now (a session's title, a setting's label); untrusted when a session wrote it. */
  label: string;
  /** Where it opens, inside the app; null when it is gone. */
  path: string | null;
}

/** One of the notices a folded one names in its body, with where its own subject opens. */
export interface InboxMember {
  title: string;
  /** Inside the app; null when it is about nothing, or that is gone. */
  path: string | null;
}

/**
 * What the owner may do about a notification without leaving the Inbox. run, resume, accept and
 * decline: a routine, by its id; wake and carryOn: a held entry (`schedules`), by its id; allow: a
 * permission prompt declined while the person was away, by the decline's id; endTeam: a team a session
 * made, by its id (DELETE /api/teams/:id); cancelRestart: the restart of the session daemon that waits
 * (DELETE /api/session-daemon/restart).
 */
export interface InboxAct {
  act:
    | 'run'
    | 'resume'
    | 'accept'
    | 'decline'
    | 'wake'
    | 'carryOn'
    | 'allow'
    | 'endTeam'
    | 'cancelRestart';
  id: string;
}

export interface InboxNotification {
  id: string;
  /** One of INBOX_KINDS; a kind this build does not know shows as a note. */
  kind: string;
  /** One line. */
  title: string;
  body: string | null;
  severity: InboxSeverity;
  about: InboxAbout | null;
  /** The session it is about, directly or through its To do item or proposal: its marks show there. */
  sessionId: string | null;
  /** Who raised it. */
  from: 'vitrine' | 'session' | 'outside';
  /** The session that sent it (`from` session), with its title. */
  fromSession: { id: string; label: string } | null;
  /** How many raises folded into it. */
  count: number;
  createdAt: number;
  /** The latest raise. */
  latestAt: number;
  readAt: number | null;
  /**
   * When it was dismissed; absent while it is not, and from an older server. The same moment as
   * `readAt` when it was unread until then.
   */
  dismissedAt?: number | null;
  /**
   * Of several notices folded into one: those its body names, one per line and in its order (the
   * body's last line may count the rest). Absent on every other, and from an older server.
   */
  members?: InboxMember[];
  /**
   * What can be done about it as things stand now, the main one first; empty once the matter is
   * settled. Absent on a kind that never has any, and from an older server.
   */
  acts?: InboxAct[];
}

export interface InboxResponse {
  notifications: InboxNotification[];
  /** Unread among them. */
  unread: number;
  now: number;
  /** Nothing is kept, dismissed or not: a new install (or a tidy one long after); absent otherwise. */
  nothingYet?: boolean;
  /** The list was cut: older ones follow. Absent when it was not, and from an older server. */
  more?: boolean;
}

/** A new warning, for the toast a page shows once. */
export interface InboxToast {
  id: string;
  kind: string;
  title: string;
  latestAt: number;
  sessionId: string | null;
  path: string | null;
}

export interface InboxSummary {
  unread: number;
  /** Unread warnings raised in the last few minutes, newest first, at most five. */
  recent: InboxToast[];
}

export interface SessionInboxMark {
  unread: number;
  /** One of them is a warning. */
  warning: boolean;
}

/** A notification sent by a session or from outside (POST /api/inbox, `vitrine notify`). */
export interface InboxSend {
  title: string;
  body?: string | null;
  /** note (the default), done or problem. */
  kind?: string;
  /** Default: the kind's. */
  severity?: InboxSeverity;
  /** A raise with a key already sent from the same session folds into that one. */
  key?: string | null;
  /**
   * What it is about: session (the default with a session), project (the session's), none,
   * todo:REF (a1, q1 or a record id), setting:KEY, plugin:NAME@MARKETPLACE or page:NAME.
   */
  about?: string | null;
  /** The session sending it; absent from outside a session. */
  session?: string | null;
}

export interface InboxSendResponse {
  /** added, folded into an earlier one, or not stored because the owner muted its kind. */
  outcome: 'added' | 'folded' | 'muted';
  notification: InboxNotification | null;
}

export interface InboxChangeResponse {
  changed: number;
}

// --------------------------------------------------------------- chat view
//
// A session's conversation as a chat (docs/chat.md): what its transcript holds, read as the page
// asks (src/core/conversation.ts), and what Claude Code's hooks say while it works (src/server/
// chat-live.ts). Read endpoints, behind the Activity panel's checks (Host, Origin, Sec-Fetch-Site):
//   GET /api/sessions/:id/conversation?after=SEQ      newest items, then what changed after SEQ
//   GET /api/sessions/:id/conversation?before=POS     the items before a byte position (older)
//   GET /api/sessions/:id/conversation?call=ID        a subagent's items (its Agent call's id)
//   GET /api/sessions/:id/conversation/find?q=TEXT[&before=POS]   where words are (ConversationFindResponse)
//   GET /api/sessions/:id/conversation/image?at=POS&n=N[&call=ID]   an image a line holds
//   GET /api/sessions/:id/chat/events                 server-sent `live` events (ChatLive)
// Writes, on the terminal bridge (the terminal token, src/server/terminals.ts):
//   POST /api/hosted-sessions/:id/chat/prompt {text, sendId?, now?}  typed into the session as a prompt (ChatPromptRequest)
//   POST /api/hosted-sessions/:id/sdk/control {method, value}  the mode or model of a running session, Agent SDK only (SdkControlRequest)
//   POST /api/hosted-sessions/:id/sdk/send {text, images, sendId?, now?}  a prompt with images, Agent SDK only (SdkSendRequest)
//   DELETE /api/hosted-sessions/:id/chat/queued/:uuid a queued message taken back, Agent SDK only (ChatWithdrawResponse); 409 when Claude read it already
//   POST /api/hosted-sessions/:id/chat/stop           Esc
//   POST /api/hosted-sessions/:id/chat/attachments    a file's bytes (X-Vitrine-Name: its name) -> 201 ChatAttachment; 413 too big, 415 not kept
//   DELETE /api/hosted-sessions/:id/chat/attachments/:name   taken out of the box before sending
// Read like the conversation (the Activity panel's checks):
//   GET /api/chat/attachments/:hostedId/:name         an attached image, for its thumbnail (images only)
//   GET  /api/hosted-sessions/:id/chat/draft          what is typed in its own input box
//   POST /api/hosted-sessions/:id/chat/draft/take     that text, taken out of its box (ChatDraftTakeResponse)
//   GET  /api/hosted-sessions/:id/chat/screen         a screen of Claude Code's own it shows (ChatScreenResponse)
//   (the prompt route answers 409 while such a screen shows: what is typed would go into it)
//   POST /api/hosted-sessions/chat/requests/:request  answer a held request (ChatAnswer)
//   POST /api/hosted-sessions/chat/hooks/install      the chat view's hooks into Claude Code's settings.json (ChatHooksInstallResponse)
// Read like the conversation: GET /api/chat/hooks    whether those hooks reach this server (ChatHooksResponse)
// From Claude Code's hooks only (loopback, the hook secret): POST /api/hooks/:event.

/** How a tool call is drawn. */
export type ChatTool =
  | 'bash'
  | 'edit'
  | 'write'
  | 'read'
  | 'search'
  | 'fetch'
  | 'agent'
  | 'tasks'
  | 'plan'
  | 'question'
  | 'other';

interface ChatItemBase {
  /** Stable across reads: a call's id, else the line's uuid and the block's place in it. */
  id: string;
  /** Byte position of its line in the transcript, and its block within the line: the order. */
  pos: number;
  sub: number;
  at: number | null;
  /**
   * Its line was copied from another session (a branch, a rewind). The command line's branches mark
   * the replies only, so what stands before a marked item was copied too. Absent from older servers.
   */
  copied?: boolean;
}

/** Something the owner sent: typed, queued while Claude worked, or a slash command. */
export interface ChatPromptItem extends ChatItemBase {
  kind: 'prompt';
  text: string;
  /** The slash command's name (without the slash), for a command. */
  command: string | null;
  queued: boolean;
  /** Images the prompt holds (pasted): served by .../conversation/image?at=pos&n=. */
  images: number;
  /**
   * The session that sent it by command (docs/sessions.md, "Sent by command"); absent for the
   * owner's own, the page's, a wake-up's and the master's (but the first of a session the master
   * started at once), and from an older server.
   */
  sentBy?: SessionSender;
  /**
   * Where the owner wrote it from (docs/sent-from.md); absent when nothing says: an older message,
   * one that is not the owner's, and from an older server.
   */
  sentFrom?: SentFrom;
}

/**
 * Where the owner wrote a message from, by what the server can be sure of (src/server/sent-from.ts).
 * desktop: the desktop app; browser: a browser on this computer; here: this computer, no more is
 * known; phone-app: the iPhone app; device: a paired device's browser; computer: a linked computer;
 * terminal: typed in a terminal outside Vitrine, or sent by a command there.
 */
export type SentKind =
  | 'desktop'
  | 'browser'
  | 'here'
  | 'phone-app'
  | 'device'
  | 'computer'
  | 'terminal';
export type SentForm = 'phone' | 'tablet' | 'computer';
export interface SentFrom {
  kind: SentKind;
  /** The paired device's or the linked computer's name then, as the owner named it; never its address. */
  name?: string;
  /** What a paired device is, when its browser says. */
  form?: SentForm;
  /** The page said that its screen was as narrow as a phone's: a hint, apart from the kind. */
  narrow?: boolean;
}

/** The owner's last message, and when (`vitrine presence --json`). */
export interface SentLast extends SentFrom {
  at: number;
}

/** The session that sent a prompt or keys to a hosted session by command. */
export interface SessionSender {
  /** self: the session itself; session: another one. */
  by: 'self' | 'session';
  /** Its page (`/s/<id>`); null when the store holds no such session. */
  sessionId: string | null;
  /** Its title now, or as it was when it sent; null when never known. */
  title: string | null;
}

/**
 * The command: session prompt, session keys, session new (start: without a first prompt), answer
 * --now; session stop, archive, rename, wake and unarchive, which type nothing.
 */
export type SessionSendVia =
  | 'prompt'
  | 'keys'
  | 'new'
  | 'start'
  | 'answer'
  | 'stop'
  | 'archive'
  | 'rename'
  | 'wake'
  | 'unarchive'
  // The owner's Start fresh: `from` is the session it goes on from.
  | 'fresh';

/**
 * A prompt or keys a session sent to a hosted session by command, or that it stopped, archived,
 * renamed, woke or brought it back, in that one's Activity.
 */
export interface SessionSendRecord {
  id: string;
  at: number;
  via: SessionSendVia;
  from: SessionSender;
  /** The names of the keys, an empty one for each typed character; null for a prompt. */
  keys: string[] | null;
}

/** A block of Claude's text, as Markdown. */
export interface ChatTextItem extends ChatItemBase {
  kind: 'text';
  text: string;
  /** The API message id; blocks of one message share it. */
  messageId: string | null;
  /** The text was longer and is cut. */
  cut?: boolean;
}

export interface ChatTodo {
  text: string;
  /** pending, in_progress, completed. */
  status: string;
}

/** A tool call with its result, drawn by kind. Text fields are clipped and redacted. */
export interface ChatCallItem extends ChatItemBase {
  kind: 'call';
  /** The tool's name as Claude Code calls it. */
  name: string;
  tool: ChatTool;
  state: ToolCallState;
  endAt: number | null;
  /** One line: the command, the file, the pattern, the address, the subagent's task. */
  target: string | null;
  /** What Claude said it does (a command's description, a subagent's type). */
  note: string | null;
  /** edit: the change as a unified diff; write: none (body holds the text). */
  diff: string | null;
  added: number | null;
  removed: number | null;
  /** write: the file's text; plan: the plan; agent: the task given; other: the input as JSON. */
  body: string | null;
  /** read: the lines asked for: the first, and how many (null: to the end). */
  lines: { from: number; count: number | null } | null;
  /** tasks: the list as the call set it. */
  todos: ChatTodo[] | null;
  /** question: what was asked, with the answers once given. */
  questions: AskedQuestion[] | null;
  /** The result's text, lines kept, clipped. Null while it runs. */
  output: string | null;
  /** How many lines the whole output had. */
  outputLines: number;
  /** Images the result holds: served by .../conversation/image?at=resultPos&n=&call=id. */
  images: number;
  resultPos: number | null;
  /** agent: the subagent's id (its transcript), once known; and whether it went on in the background. */
  agentId: string | null;
  background: boolean;
  /** Run by a subagent (only in a subagent's items). */
  inAgent?: boolean;
}

/** A quiet line: compaction, /clear, a mode or model change, a stop. */
export interface ChatNoteItem extends ChatItemBase {
  kind: 'note';
  /**
   * context: what a UserPromptSubmit hook added to the prompt before it (Vitrine's answers that
   * waited for this prompt, its reminders, another hook's words), as Claude read it. rewound:
   * messages the owner went back over (Claude Code's /rewind) were here; they are not sent.
   */
  note: 'compact' | 'clear' | 'mode' | 'model' | 'interrupt' | 'context' | 'rewound';
  /**
   * compact: tokens after it; mode: the new mode; model: the new model; context: its text;
   * rewound: how many messages.
   */
  value: string | null;
}

/**
 * Where words were found in a conversation (`GET /api/sessions/:id/conversation/find?q=&before=`):
 * a prompt, Claude's text, a call's line (its command, file or input) or a call's output, with the
 * words around the match. Read back from the end of the transcript, newest first.
 */
export interface ChatFound {
  /** The item: a prompt's or a text's id, or the call's id (also for its output). */
  id: string;
  kind: 'prompt' | 'text' | 'call' | 'output';
  /** Byte position of the line it is in (the order), and its place in that line. */
  pos: number;
  sub: number;
  /** Where that line ends: the items around it are the page before this (`?before=end`). */
  end: number;
  at: number | null;
  /** For a call or its output: the tool's name as Claude Code calls it. */
  name: string | null;
  /** The words around the match, white space folded; the match is `length` characters from `from`. */
  snippet: string;
  from: number;
  length: number;
}

/**
 * A file attached in the chat's prompt box, kept under the data folder in the hosted session's
 * own folder, under a name the server made; the prompt names it as `@path`.
 */
export interface ChatAttachment {
  /** Where it is kept: what follows the @ in the prompt. */
  path: string;
  /** The name the server made (date, time, random letters, the kind's extension). */
  name: string;
  /** The name it had, shown beside it. */
  original: string;
  kind: 'image' | 'pdf' | 'text';
  /** Told by its bytes. */
  type: string;
  bytes: number;
}

export interface ConversationFindResponse {
  sessionId: string;
  query: string;
  found: ChatFound[];
  /** Where to go on reading back (the next ask's `before`); null once the start was read. */
  next: number | null;
  /** Bytes read for this answer. */
  scanned: number;
}

/**
 * A result whose call came before the items read (an older page holds the call): the page puts
 * it on that call. Never drawn by itself.
 */
export interface ChatResultItem extends ChatItemBase {
  kind: 'result';
  callId: string;
  state: ToolCallState;
  endAt: number | null;
  output: string;
  outputLines: number;
  images: number;
  agentId: string | null;
}

export type ChatItem = ChatPromptItem | ChatTextItem | ChatCallItem | ChatNoteItem | ChatResultItem;

export interface ConversationResponse {
  sessionId: string;
  /** The cursor: ask again with after=seq for what changed. */
  seq: number;
  /** The items are all there is from `from` on (a cursor not this reader's, or the first read). */
  reset: boolean;
  /** New or changed items, by pos. */
  items: ChatItem[];
  /** Where the items read start; older ones come with before=from. Null at the transcript's start. */
  from: number | null;
  /** No transcript found for the session. */
  missing: boolean;
}

/** One assistant message as Claude Code draws it (MessageDisplay), line batch by line batch. */
export interface ChatLiveMessage {
  /** Claude Code's message id (not the transcript's). */
  id: string;
  turnId: string | null;
  text: string;
  /** The last batch came. */
  final: boolean;
  at: number;
  /** A batch was missed, or the text was longer and is cut at its start. */
  cut?: boolean;
  /** With cut: the text from this character on came whole (after the last batch missed). */
  tail?: number;
  /** What it was read from; absent: a hook. */
  source?: ChatSource;
  /** sdk: the finished message's uuid, the same as its transcript entry's. */
  uuid?: string | null;
}

/** Where a live event or a held request comes from: Claude Code's hooks, or the Agent SDK. */
export type ChatSource = 'hook' | 'sdk';

/**
 * A permission's "always" choice: one of Claude Code's own suggestions (its permission_suggestions),
 * chosen by index; the page words it from these facts.
 */
export interface ChatSuggestion {
  index: number;
  /** addRules, replaceRules, removeRules, setMode, addDirectories, removeDirectories. */
  type: string;
  /** addRules: allow, deny or ask. */
  behavior: string | null;
  /** The rules as written in settings ("Bash(npm test *)"). */
  rules: string[];
  directories: string[];
  /** setMode: the mode. */
  mode: string | null;
  /** Where it is saved: session, localSettings, projectSettings, userSettings. */
  destination: string | null;
}

/** One field of the form an MCP server asks the owner to fill in (src/shared/elicitation.ts). */
export interface ElicitField {
  /** The property's name in the answer. */
  name: string;
  /** boolean: yes or no; choice: one of `options`. */
  type: 'text' | 'number' | 'boolean' | 'choice';
  label: string;
  description: string | null;
  required: boolean;
  /** number: no decimals. */
  whole: boolean;
  /** The least and the most: of a number, or of a text's characters. */
  min: number | null;
  max: number | null;
  /** text: what the server wants it to be (`email`, `uri`, `date`, `date-time`). */
  format: string | null;
  options: { value: string; label: string }[];
  /** What the server fills in beforehand. */
  initial: string | number | boolean | null;
}

/** What an MCP server asks the owner (an elicitation), on a card of that kind. */
export interface ChatElicitation {
  /** form: something to fill in; url: an address to open, then Done. */
  mode: 'form' | 'url';
  message: string;
  /** url: the address as the server gave it; null when it is no http(s) address. */
  url: string | null;
  /** form: its fields, none when it asks for nothing; null: not drawable, so the answer is JSON. */
  fields: ElicitField[] | null;
  /** The form's schema as JSON, when `fields` is null: what the JSON must look like. */
  schema: string | null;
}

/**
 * A model that refused to answer, on a card of kind `refusal`: Claude Code asks whether another
 * model should answer. Each is null where Claude Code did not say it (src/shared/refusal.ts).
 */
export interface ChatRefusal {
  /** The model that refused, and the one that would answer in its place. */
  model: string | null;
  fallback: string | null;
  /** Claude Code's word for what was refused. */
  category: string | null;
  /** What it advises. */
  guidance: string | null;
  /** Its notice, with `{model}` where the model's name goes, and a page about it. */
  notice: string | null;
  learnMore: string | null;
}

/** One permission a plan asks for: a tool, and what it may do in words ("run the tests"). */
export interface ChatPlanAsk {
  tool: string;
  prompt: string;
}

/** What a shell command asks for beside its text; each absent when it does not. */
export interface ChatShellOptions {
  /** To run outside Claude Code's sandbox (`dangerouslyDisableSandbox`). */
  unsandboxed?: boolean;
  /** To run in the background, while Claude goes on. */
  background?: boolean;
  /** Its time limit, in milliseconds. */
  timeoutMs?: number;
}

/** A PermissionRequest Claude Code's hook holds open until the owner answers (or the call goes on). */
export interface ChatRequest {
  id: string;
  sessionId: string;
  /**
   * permission (a tool), question (AskUserQuestion), plan (ExitPlanMode) or, with source 'sdk',
   * elicitation (an MCP server's question; `tool` is the server's name) or refusal (the model
   * refused to answer; `tool` is the model).
   */
  kind: 'permission' | 'question' | 'plan' | 'elicitation' | 'refusal';
  tool: string;
  /** One line: the command, the file, the address. */
  target: string | null;
  /** Claude's description of a command; the tool's input as JSON for others. */
  detail: string | null;
  /** The change a file edit asks to make; `detail` is then what the diff does not say. */
  edit?: ChatRequestEdit | null;
  /** `target`, `detail`, `edit` or `plan` holds only the start: the rest is read in the session. */
  cut?: boolean;
  /** A shell command's own options, where it sets one that changes what allowing it means. */
  shell?: ChatShellOptions | null;
  suggestions: ChatSuggestion[];
  questions: AskedQuestion[] | null;
  plan: string | null;
  /** The permissions a plan asks for (`allowedPrompts`); Claude Code decides on them. Absent: none. */
  asksFor?: ChatPlanAsk[];
  /** The permission mode when asked. */
  mode: string | null;
  at: number;
  /**
   * When the hook gives up (its timeout). With source 'sdk' nothing does: the latest date there is
   * (NO_EXPIRY), but for an elicitation or a refusal the session daemon does not hold for its card:
   * declined then.
   */
  until: number;
  /** Accepted by itself at `at` unless answered first (the setting), and by which rule. */
  auto?: { at: number; rule: AutoAcceptRule } | null;
  /** Never accepted by itself: what the prompt does that the setting keeps for a person. */
  autoNever?: string | null;
  /** What asks; absent: a hook. */
  source?: ChatSource;
  // With source 'sdk', what the Agent SDK says of the request; absent when it says nothing.
  /** The whole question in words, to show in place of one made from the tool and its input. */
  title?: string | null;
  /** The action in a few words ("Read file"). */
  displayName?: string | null;
  /** A line under the title. */
  description?: string | null;
  /** The path that made Claude Code ask. */
  blockedPath?: string | null;
  /** Why it asks. */
  decisionReason?: string | null;
  /** The card opens on Deny, with no one-key approval. */
  defaultToNo?: boolean;
  /** No "always" choice: `suggestions` is then empty. */
  suppressAlwaysAllowRule?: boolean;
  /** The owner's own ask rule that made it ask. */
  matchedAskRule?: { source: string; toolName: string; ruleContent?: string } | null;
  /** When the request reached the session daemon; the wait before accepting it counts from here. */
  arrivedAt?: number;
  /** elicitation: what the MCP server asks. */
  elicitation?: ChatElicitation | null;
  /** refusal: who refused, and who may answer. */
  refusal?: ChatRefusal | null;
}

/** What Edit, MultiEdit or Write asks to change, redacted. */
export interface ChatRequestEdit {
  /**
   * A unified diff of the one file, the lines that stay among those that change. An edit's lines
   * count from its own first one, not the file's. Empty, with nothing added or removed: the edit's
   * old and new texts are the same.
   */
  diff: string;
  /** Lines of the whole change, also when the diff is cut. */
  added: number;
  removed: number;
  /** It writes the whole file: what stood there before is not known here. */
  whole?: boolean;
  /** Every match in the file is replaced, not one. */
  all?: boolean;
}

/** What became of a held request, shown on its card for a while. */
export interface ChatRequestEnd {
  id: string;
  kind: ChatRequest['kind'];
  tool: string;
  target: string | null;
  /** answered here; went on (answered in the terminal, or the call ended); expired; lost (server restart, hook gone). */
  /** auto: accepted by itself, by the setting (docs/chat.md). */
  how: 'answered' | 'elsewhere' | 'expired' | 'lost' | 'auto';
  /** auto: the kind of prompt the setting accepted. */
  rule?: AutoAcceptRule | null;
  /** What was answered here. */
  answer: ChatAnswer | null;
  at: number;
  source?: ChatSource;
  /** Why it ended with no answer here, in words, to show in place of those for `how`. */
  why?: string | null;
}

/** A tool call of a session run through the Agent SDK, from the moment Claude starts writing it. */
export interface ChatLiveCall {
  /** The tool use's id, the same as in the transcript. */
  id: string;
  tool: string;
  /**
   * writing: its input still comes; running; done and failed: its result came; denied: it was
   * refused (by the owner, or by a rule) and never ran.
   */
  state: 'writing' | 'running' | 'done' | 'failed' | 'denied';
  /** writing: the start of its input as it comes, JSON not yet whole; else null. */
  input: string | null;
  /** One line once the input is whole: the command, the file, the address. */
  target: string | null;
  /** How long it has run, in seconds, as Claude Code last said; null when it said nothing. */
  elapsed: number | null;
  /** The call of the subagent that makes it; null for the session's own. */
  parent: string | null;
  at: number;
}

/** What a session run through the Agent SDK says beside its messages: one line of the chat. */
export interface ChatLiveLine {
  id: string;
  /** error: the turn or a message failed; warning: it goes on; info: it happened. */
  level: 'error' | 'warning' | 'info';
  /**
   * result, message, retry, limit, compact: what said so; command: what a slash command answered
   * by itself, with no turn of Claude's.
   */
  about: 'result' | 'message' | 'retry' | 'limit' | 'compact' | 'command';
  /** Claude Code's own word for it (`error_max_turns`, `rate_limit`); null when it has none. */
  code: string | null;
  text: string;
  /** limit: when the limit resets, in ms; null or absent when not said. */
  resetsAt?: number | null;
  at: number;
}

/** What only a session run through the Agent SDK says of itself. */
export interface ChatLiveSdk {
  /** A turn runs. */
  turn: boolean;
  /** compacting, or requesting (waiting for the model); null when neither. */
  status: 'compacting' | 'requesting' | null;
  /** Claude thinks: since when, and the tokens so far when said. */
  thinking: { since: number; tokens: number | null } | null;
  /** The newest calls, oldest first. */
  calls: ChatLiveCall[];
  /** The newest lines, oldest first. */
  lines: ChatLiveLine[];
  mode: string | null;
  model: string | null;
  /** Its slash commands, without the slash. */
  commands: string[];
  /** Requests waiting on the owner, the one in `request` included. */
  pending: number;
  /** Claude Code's last request was refused for want of a login; absent once it answered since. */
  login?: { at: number };
  /** How many messages sent wait to be read; absent while the daemon has not said. */
  queuedCount?: number;
  /** Those messages, the next one first; absent when the daemon only counts them. */
  queued?: SdkQueued[];
}

/** What a session does now, from its hooks; pushed as `live` events. */
export interface ChatLiveState {
  sessionId: string;
  /**
   * A reply is being drawn (a message whose last batch has not come). Whether a turn runs is
   * Claude's status (HostedSession.status, the board's session).
   */
  working: boolean;
  /** When that message started. */
  since: number | null;
  /** The newest assistant messages drawn, oldest first. */
  messages: ChatLiveMessage[];
  /** The held request waiting on the owner, if any. */
  request: ChatRequest | null;
  /** The last request that ended, for a while. */
  ended: ChatRequestEnd | null;
  /** When a hook last came from the session; null when none came since the server started. */
  heardAt: number | null;
  /** Bumped on each change. */
  version: number;
  /** What it was read from; absent: hooks. */
  source?: ChatSource;
  /** With source 'sdk'; absent otherwise. */
  sdk?: ChatLiveSdk;
}

/**
 * One of the chat view's hooks as Claude Code's settings.json holds it (src/hooks/chat-hooks.ts).
 * here: it posts to this server with this install's secret; missing: not in the file; elsewhere:
 * it posts to another address (another port); secret: it carries a secret this server refuses.
 */
export interface ChatHookState {
  event: string;
  state: 'here' | 'missing' | 'elsewhere' | 'secret';
  /** Where it posts, as written; null when missing. */
  url: string | null;
}

/**
 * GET /api/chat/hooks: whether the chat view's hooks can reach this server, read from Claude
 * Code's settings.json each time, and what the server heard since it started. The page says from
 * this why replies come a block at a time (docs/chat.md, "Whether the hooks work").
 */
export interface ChatHooksResponse {
  hooks: ChatHookState[];
  /** The settings file read. */
  file: string;
  /** Why the file could not be read as settings (not JSON...); null when it could or is absent. */
  unreadable: string | null;
  /** Where the hooks must post; null when this server listens beyond this machine only. */
  base: string | null;
  /** When this server started: what it heard is since then. */
  startedAt: number;
  /** The last hook call it took from any session; null when none came since it started. */
  heardAt: number | null;
  /** The last call from this machine it refused for a missing or wrong secret; null when none. */
  refused: { at: number; why: string } | null;
  /** What installs every Vitrine hook from a terminal on this machine. */
  command: string;
}

/** POST /api/hosted-sessions/chat/hooks/install: the chat view's hooks written; the state after. */
export interface ChatHooksInstallResponse extends ChatHooksResponse {
  changed: boolean;
}

/** POST /api/hosted-sessions/chat/requests/:request */
export type ChatAnswer =
  | { kind: 'allow' }
  /** One of the request's suggestions, by its index. */
  | { kind: 'always'; suggestion: number }
  | { kind: 'deny'; message?: string | null }
  /** Question text -> the answer (labels joined by ", ", or the owner's words). */
  | { kind: 'answers'; answers: Record<string, string> }
  /** Plan: approve into a mode Claude Code offers (acceptEdits, auto, default). */
  | { kind: 'approve'; mode: string }
  /** Plan: keep planning, with what to change. */
  | { kind: 'keep-planning'; message: string }
  /**
   * An MCP server's question: accept (Send with what was filled in, or Done for an address),
   * decline, or cancel (closed without deciding).
   */
  | { kind: 'elicit'; action: 'accept' | 'decline' | 'cancel'; content?: Record<string, unknown> }
  /**
   * The model refused: the fallback model answers; the turn ends and the prompt is changed; or the
   * turn ends with the refusal, as with no answer.
   */
  | { kind: 'refusal'; choice: 'fallback' | 'edit' | 'leave' };

export interface ChatAnswerResponse {
  /** answered: the hook got it; gone: the request ended before the answer. */
  outcome: 'answered' | 'gone';
  ended: ChatRequestEnd | null;
}

export interface ChatPromptResponse {
  session: HostedSession;
  /** With `now`, and from POST .../sdk/send: the message's id, in the transcript too. */
  uuid?: string;
}

/** The body of POST .../chat/prompt. */
export interface ChatPromptRequest {
  text: string;
  /**
   * A one-time id the page makes for each press of Send. A second request with an id the server
   * took for the same session in the last 10 minutes types nothing and is answered as the first
   * was. Absent (an older page): typed every time.
   */
  sendId?: string | null;
  /**
   * Send now: the message interrupts the running turn instead of waiting for its place in it.
   * Only a session through the Agent SDK takes it (409 for one in a terminal). An older server
   * ignores it.
   */
  now?: boolean;
}

/** The body of POST .../sdk/send, answered as POST .../chat/prompt is: the text, then the images. */
export interface SdkSendRequest extends ChatPromptRequest {
  /** Images attached in the box (ChatAttachment.name), in their order; the text may be empty. */
  images: string[];
}

/**
 * The body of POST .../sdk/control: what to change in a running session through the Agent SDK.
 * `value`: a permission mode of src/shared/sdk-control.ts; a model's name, or `default` for Claude
 * Code's own.
 */
export interface SdkControlRequest {
  method: 'setPermissionMode' | 'setModel';
  value: string;
}

export interface SdkControlResponse {
  ok: true;
}

/** DELETE /api/hosted-sessions/:id/chat/queued/:uuid: a queued message taken back. */
export interface ChatWithdrawResponse {
  withdrawn: true;
}

export interface ChatDraftResponse {
  /** Text typed in Claude Code's own input box and not sent; null when empty or unknown. */
  draft: string | null;
}

/** Undo after Dismiss: each notification's read and dismissed marks as they were before. */
export interface InboxRestore {
  marks: { id: string; readAt: number | null; dismissedAt: number | null }[];
}

export interface ChatDraftTakeResponse {
  /** What Claude Code's own input box held; null when it was empty. */
  draft: string | null;
  /** Whether the box is empty now (false: it could not be cleared, and still holds it). */
  cleared: boolean;
}

/**
 * A screen of Claude Code's own in place of its input box (src/core/screen-dialog.ts): a slash
 * command's (/config, /model, /resume, /login...), the question dialog, the folder trust question,
 * a "press Enter to continue" screen. Read from the session's terminal.
 */
export interface ScreenDialog {
  kind: 'question' | 'trust' | 'continue' | 'other';
  /** Its first line as Claude Code writes it: a title, or a row of tabs; null when it has none. */
  title: string | null;
  /** What to call it: the title, or a tabbed panel's first tab ("Settings"); null when unknown. */
  name: string | null;
  /** Its key line, as Claude Code writes it ("↑/↓ to navigate · enter to save · esc to cancel"). */
  keys: string | null;
  /** Esc leaves it without choosing anything (never for the trust question, where it exits). */
  escCloses: boolean;
}

/**
 * GET /api/hosted-sessions/:id/chat/screen: the screen of Claude Code's own a running session
 * shows now, read through the daemon's `read` call; null while its input box shows, or when the
 * session does not run.
 */
export interface ChatScreenResponse {
  dialog: ScreenDialog | null;
  at: number;
}

// ---------------------------------------------- accepting prompts by itself
//
// The server may answer a held PermissionRequest "allow" for the owner after a wait (docs/chat.md):
//   PUT  /api/hosted-sessions/:id/auto-accept {on}             a session's own switch, by its exact
//        id; 409 when turning it on while the setting accepts nothing. The page sends where it was
//        asked for (X-Vitrine-Via: row, bar, palette, key) and X-Vitrine-Automated: 1 when a
//        program drives it; each change is kept with who asked and written to the server's log
//   POST /api/hosted-sessions/chat/requests/:request/keep     not this prompt: it waits for a person

/** Which prompts: none, file edits and writes, those and commands, everything Claude Code asks. */
export type AutoAcceptKinds = 'nothing' | 'edits' | 'edits-commands' | 'everything';
/** Which sessions: those switched on, every session Vitrine runs, or every session. */
export type AutoAcceptScope = 'switched' | 'hosted' | 'all';
/** The kind of a prompt accepted: a file edit or write, a command, anything else. */
export type AutoAcceptRule = 'edits' | 'commands' | 'everything';

export interface AutoAcceptRecord {
  at: number;
  tool: string;
  /** The command, the file, the address; clipped. */
  target: string | null;
  rule: AutoAcceptRule;
}

/** A call of a session's that Vitrine refused by itself. */
export interface RefusalRecord {
  at: number;
  /** never-run: on the owner's never-run list; away: a prompt nobody answered. */
  by: 'never-run' | 'away';
  tool: string;
  /** The command, the file, the address; clipped. */
  target: string | null;
  /** The line of the list it is on; null for a prompt nobody answered. */
  line: string | null;
}

/**
 * POST /api/hosted-sessions/declined/:id/allow: the owner allows a prompt declined while they were
 * away; the session is told. 404 when it is allowed already, 409 when the session cannot be told.
 */
export interface DeclinedAllowResponse {
  allowed: true;
}

/** GET /api/never-run: what the page needs beside the list itself (the setting `neverRun`). */
export interface NeverRunResponse {
  /** Claude Code's settings hold the hook that looks at the list before each command. */
  hooked: boolean;
  /** This computer's home folder, for trying a command. */
  home: string;
}

/** Where in the page a session's switch was asked for: its row's menu, the bar's, the palette, a key. */
export type AutoAcceptVia = 'row' | 'bar' | 'palette' | 'key';

/**
 * A session's "Accept prompts by itself" switched on or off, and who asked (docs/chat.md): a page
 * of this server (where in it, which browser), or a request without one (a script or a command
 * with the terminal token).
 */
export interface AutoAcceptSwitchRecord {
  at: number;
  on: boolean;
  who: 'page' | 'request';
  via: AutoAcceptVia | null;
  /** The browser or program, from its user agent ("Chrome 131", "curl/8.7.1"); ", automated" when the page said a program drove it. */
  client: string | null;
}

export interface HostedAutoAccept {
  /** The session's own switch, "Accept prompts by itself". */
  switch: boolean;
  /** Its prompts are accepted by themselves now (the setting and the switch). */
  on: boolean;
  kinds: AutoAcceptKinds;
  scope: AutoAcceptScope;
  /** Prompts of its Claude session accepted so far. */
  count: number;
}

// ------------------------------------------------------------- reminders and events
//
// What the owner should do at a time (a reminder: it lands in To do until done) and what happens
// at a time or over a span (an event: noted in the Inbox at its start or ahead of it); each
// occurrence fires through the scheduler's entries (docs/scheduling.md, "Reminders and events").
//
//   GET   /api/reminders                   -> RemindersResponse (the agenda: what is coming)
//   POST  /api/reminders        ReminderCreate -> ReminderSaved
//   PATCH /api/reminders/:id    ReminderEdit   -> ReminderSaved
//   POST  /api/reminders/:id/done              -> ReminderSaved
//   POST  /api/reminders/:id/snooze ReminderSnooze -> ReminderSaved
//   POST  /api/reminders/:id/cancel            -> ReminderSaved
// `:id` is a reminder's id (m-3f2a9c1d) or one occurrence's (m-3f2a9c1d:<ms>).

export type ReminderKind = 'reminder' | 'event';

/**
 * Where an occurrence stands: upcoming (its time is ahead), due (a reminder that came and is not
 * done: in To do), snoozed (put off, due again later), started (an event under way or begun today),
 * done, cancelled.
 */
export type ReminderState = 'upcoming' | 'due' | 'snoozed' | 'started' | 'done' | 'cancelled';

/** How it comes again (src/shared/repeat.ts). */
export interface ReminderRepeat {
  unit: 'day' | 'week' | 'month' | 'year';
  n: number;
  /** For week: weekdays, 0 Sunday to 6 Saturday. */
  days?: number[];
}

export interface ReminderLinks {
  /** The Claude session and the hosted session it is about. */
  sessionId: string | null;
  hostedId: string | null;
  /** That session's title now. */
  sessionTitle: string | null;
  projectId: string | null;
  url: string | null;
}

/** One occurrence of a reminder or event, as To do and the agenda show it. */
export interface ReminderEntry {
  /** The occurrence: the reminder's id and its time (m-3f2a9c1d:1765890000000). */
  id: string;
  reminderId: string;
  kind: ReminderKind;
  title: string;
  notes: string | null;
  /** When it happens (a reminder's due time, an event's start). */
  at: number;
  /** An event's end; null for a moment. */
  end: number | null;
  allDay: boolean;
  state: ReminderState;
  /** When it fires next (an event's notice ahead, a snooze's end); null once fired. */
  nextAt: number | null;
  snoozedUntil: number | null;
  /** It came due while the clock had stopped, and why: the Mac asleep or the server down. */
  late: 'asleep' | 'down' | null;
  /** When it came due (fired); null while upcoming. */
  firedAt: number | null;
  repeat: ReminderRepeat | null;
  notifyBeforeMs: number | null;
  links: ReminderLinks;
  /** Who made it, and the session's title when a session did. */
  createdBy: 'owner' | 'session' | 'helper';
  createdByTitle: string | null;
}

export interface RemindersResponse {
  /** Soonest first; reminders due (overdue) come first. */
  items: ReminderEntry[];
  now: number;
}

/**
 * A new reminder or event. The time is `at` (epoch ms) or `when` (the quick entry's grammar,
 * src/shared/repeat.ts); an event's end is `end` or `until`. Links name a hosted session (its
 * Claude session is found), a URL or a project.
 */
export interface ReminderCreate {
  kind?: ReminderKind;
  title: string;
  notes?: string | null;
  at?: number;
  when?: string;
  end?: number | null;
  until?: string;
  allDay?: boolean;
  repeat?: ReminderRepeat | null;
  notifyBeforeMs?: number | null;
  hostedId?: string | null;
  sessionId?: string | null;
  projectId?: string | null;
  url?: string | null;
  via?: 'page' | 'palette' | 'menu' | 'api';
  /** The zone its later times and its day follow (IANA); the Mac's when absent. */
  tz?: string;
}

/** What Edit changes; absent fields stay. A new time moves the occurrence still to come. */
export interface ReminderEdit {
  title?: string;
  notes?: string | null;
  at?: number;
  end?: number | null;
  allDay?: boolean;
  repeat?: ReminderRepeat | null;
  notifyBeforeMs?: number | null;
  url?: string | null;
}

/** Snooze: 10 minutes, an hour, this evening, tomorrow morning, or until a picked time. */
export interface ReminderSnooze {
  choice: '10m' | '1h' | 'evening' | 'morning' | 'pick';
  until?: number;
}

export interface ReminderSaved {
  /** The occurrence as it now stands (the next one, after Done on a repeating reminder). */
  reminder: ReminderEntry | null;
}

// ------------------------------------------------------------------ routines

/** What a routine does at its times (docs/scheduling.md, "Routines"). */
export type RoutineAction = 'start' | 'run';
/** `finished`: past its end date or its last run (`until`, `maxRuns`); a later end takes it up again. */
export type RoutineState = 'proposed' | 'active' | 'paused' | 'finished' | 'dismissed' | 'deleted';
export type RoutineMissed = 'late-once' | 'skip' | 'ask';
/** When a run's end is told in the Inbox. news: when it has something to say, and on failure. */
export type RoutineNotify = 'always' | 'news' | 'failure' | 'never';
/**
 * How a start routine's session asks for permission: `default` is Claude Code's own (no flag).
 * Bypass is never offered for a run nobody watches.
 */
export type RoutinePermissionMode = 'default' | Exclude<StartPermissionMode, 'bypassPermissions'>;
/**
 * A run's outcome: running (started, working or idle before its turn ends), waiting (on the
 * owner: a question, a permission prompt), done, failed, limit (stopped at its time, spend or
 * deadline), skipped (its previous run still worked, or a missed time it skips), refused (a cap
 * or the switch), missed (a time missed while the clock had stopped, left to the owner), nothing
 * (its check, or its session, found nothing to do).
 */
export type RoutineOutcome =
  | 'running'
  | 'waiting'
  | 'done'
  | 'failed'
  | 'limit'
  | 'skipped'
  | 'refused'
  | 'missed'
  | 'nothing';

/**
 * A command that decides whether a session routine's session starts at all, with no model
 * (src/shared/routine-check.ts): exit 0 starts it, under 100 there is nothing to do, 100 or more
 * the check itself failed.
 */
export interface RoutineCheck {
  command: string;
  /** How long it may take, 1 to 300; null or absent: 30. */
  seconds?: number | null;
  /** The one exit that means nothing to do, 1 to 99; null or absent: every one of them. */
  nothingExit?: number | null;
}

/** What a run's check did. */
export interface RoutineRunCheck {
  /** null: stopped at its time limit, ended by a signal, or never started. */
  exit: number | null;
  ms: number;
  /** The last of what it printed (clipped, redacted); null for nothing. */
  output: string | null;
}

/** POST /api/routines/try-check: the check alone, now; nothing starts and nothing is kept. */
export interface RoutineCheckTry {
  check: RoutineCheck;
  cwd: string;
}

export interface RoutineCheckTried extends RoutineRunCheck {
  verdict: 'start' | 'nothing' | 'failed';
  /** For failed: how, in words. */
  why: string | null;
}

/** What a run's own session said came of it (`vitrine routine result`). */
export type RoutineSaid = 'done' | 'failed' | 'nothing';

/** When a routine runs: on demand only, once, or by a repeat at the first time's wall clock. */
export type RoutineWhen =
  | { kind: 'demand' }
  | { kind: 'once'; at: number }
  | { kind: 'repeat'; first: number; repeat: ReminderRepeat; tz?: string | null };

/**
 * POST /api/routines/read-when: a schedule in words the form's parser refused, read by the small
 * model. Understood: the model's line in the parser's grammar and what it reads as; the form reads
 * the phrase again before saving. Not understood: the model's answer was anything else. Unavailable:
 * no call could be made (a limit, the setting at 0, no login, a failure or a timeout).
 */
export type RoutineWhenRead =
  | { phrase: string; when: RoutineWhen }
  | { notUnderstood: true }
  | { unavailable: true };

export interface RoutineView {
  id: string;
  name: string;
  action: RoutineAction;
  prompt: string | null;
  command: string | null;
  cwd: string;
  projectId: string | null;
  model: string | null;
  sessionMode: 'fresh' | 'continued';
  when: RoutineWhen;
  /** The rule in words: "On demand", "Once, Thu 17 Dec 09:00", "Every weekday at 09:00". */
  whenText: string;
  missed: RoutineMissed;
  /** The limits as they apply (the routine's own, never above the settings'). */
  maxWorkMinutes: number;
  maxSpendUsd: number;
  maxRunsPerDay: number;
  /** A run routine's deadline in minutes. */
  timeoutMinutes: number;
  notify: RoutineNotify;
  keepRuns: number;
  state: RoutineState;
  /** Failed or limited runs in a row (three pause it). */
  failures: number;
  pausedAt: number | null;
  /** owner; failures or blocked: it paused itself, after three runs or one that could never work. */
  pausedWhy: string | null;
  createdBy: 'owner' | 'session' | 'helper';
  /** The Claude session that made or proposed it. */
  createdByRef: string | null;
  createdVia: string;
  createdAt: number;
  updatedAt: number;
  acceptedAt: number | null;
  /** When it next runs; null on demand, paused, proposed or done. */
  nextAt: number | null;
  /** That time has come and waits while the plan's share is kept; absent when it does not. */
  held?: PlanHeld;
  /** Its latest run, if any. */
  lastRun: RoutineRunView | null;
  /** Its runs today, against its own cap. */
  runsToday: number;
  /** Absent from older servers. */
  permissionMode?: RoutinePermissionMode;
  /** null: Claude Code's own default. Absent from older servers. */
  effort?: StartEffort | null;
  /** The next times its rule gives, soonest first, at most five (GET /api/routines/:id). */
  nextTimes?: number[];
  /** The time ahead the owner skipped, while it can be put back; null when none is. */
  skippedAt?: number | null;
  /** What decides whether its session starts; null when nothing does. Absent from older servers. */
  check?: RoutineCheck | null;
  /** Its end: nothing runs by itself after `until`, nor after `maxRuns` runs, of which it had `ran`. */
  until?: number | null;
  maxRuns?: number | null;
  ran?: number;
  /** Its runs share a memory, read at /api/sessions/<its id>/long. Absent from older servers. */
  long?: boolean;
  /** When it reached that end, and by which of the two; null while it has not. */
  finishedAt?: number | null;
  finishedWhy?: 'until' | 'runs' | null;
}

export interface RoutineRunView {
  id: string;
  routineId: string;
  trigger: 'schedule' | 'now' | 'retry';
  dueAt: number;
  startedAt: number | null;
  endedAt: number | null;
  outcome: RoutineOutcome;
  /** Why it ended this way, in words (a refusal names the limit and its setting). */
  why: string | null;
  attempt: number;
  late: boolean;
  /** Its hosted session and Claude session, for a start routine. */
  hostedId: string | null;
  sessionId: string | null;
  /** A run routine's exit code and the last lines of its output (clipped, redacted). */
  exitCode: number | null;
  output: string | null;
  /** Spend at list price so far or in all; null when not known (a run routine has none). */
  spendUsd: number | null;
  /** Minutes worked, not counting waiting on the owner. */
  workMinutes: number;
  /**
   * What it found, in one line (`resultLine`, src/core/replies.ts); null when its last reply
   * was not read. Absent from older servers.
   */
  result?: string | null;
  /** Its session is archived (GET /api/routines/:id only). */
  archived?: boolean;
  /** What the routine's check did before it; null without one. Absent from older servers. */
  check?: RoutineRunCheck | null;
  /** What its session said came of it, `why` its words; null when it said nothing. */
  said?: RoutineSaid | null;
}

/** Today's use of the routines' caps, for the head of the Routines page. */
export interface RoutinesToday {
  runs: number;
  runsMax: number;
  /** All scheduled work's spend today at list price (wake-ups and routine runs). */
  spendUsd: number;
  spendMaxUsd: number;
  /** "Let Vitrine wake and start sessions by itself" (schedulerRuns). */
  on: boolean;
}

/** GET /api/routines: every routine but the deleted and dismissed, proposals included. */
export interface RoutinesResponse {
  routines: RoutineView[];
  today: RoutinesToday;
}

/** GET /api/routines/:id: one routine and its runs, newest first (at most 100). */
export interface RoutineResponse {
  routine: RoutineView;
  runs: RoutineRunView[];
}

/** POST /api/routines (the page only): a routine made by the owner. */
export interface RoutineCreate {
  name: string;
  action: RoutineAction;
  prompt?: string | null;
  command?: string | null;
  cwd: string;
  model?: string | null;
  sessionMode?: 'fresh' | 'continued';
  when: RoutineWhen;
  missed?: RoutineMissed;
  maxWorkMinutes?: number | null;
  maxSpendUsd?: number | null;
  maxRunsPerDay?: number | null;
  timeoutMinutes?: number | null;
  notify?: RoutineNotify;
  keepRuns?: number;
  /** For start; null or absent on create: Claude Code's own default. */
  permissionMode?: RoutinePermissionMode | null;
  effort?: StartEffort | null;
  /** For start: decides whether the session starts; null for none. */
  check?: RoutineCheck | null;
  /** Its end, epoch ms and a number of runs; null for none. */
  until?: number | null;
  maxRuns?: number | null;
  /** For start: each run gets what the earlier ones learned and left, and adds to it. */
  long?: boolean;
}

/** PATCH /api/routines/:id (the page only): any of the fields. */
export type RoutineEdit = Partial<RoutineCreate>;

/** What create, edit, pause, resume, accept and dismiss answer. */
export interface RoutineSaved {
  routine: RoutineView;
}

/** POST /api/routines/:id/run: the run started (409 with `error` naming the limit when refused). */
export interface RoutineRunStarted {
  run: RoutineRunView;
}

/**
 * POST /api/routines/:id/accept: a proposal with a check names the check's command line the owner was
 * shown, word for word; without it the answer is 409.
 */
export interface RoutineAccept {
  check?: string;
}

/** A routine's run on the Calendar: past runs with their outcome, later ones from its rule. */
export interface RoutineCalendarItem {
  /** The run's id, or `<routine>:<time>` for one to come. */
  id: string;
  routineId: string;
  name: string;
  action: RoutineAction;
  start: number;
  /** When it ended; null for a moment (one to come, or still running). */
  end: number | null;
  /** null for one to come. */
  outcome: RoutineOutcome | null;
  /** One to come, from the rule. */
  projected: boolean;
  hostedId: string | null;
  sessionId: string | null;
}

/** GET /api/routines/calendar?from&to. */
export interface RoutineCalendarResponse {
  items: RoutineCalendarItem[];
}

/** On a hosted session that is a routine's run (HostedSession.routine). */
export interface HostedRoutineMark {
  routineId: string;
  name: string;
  runId: string;
  outcome: RoutineOutcome;
}

// ------------------------------------------------------------- improvements
//
// What a session suggests future sessions be told: a change to the global or a project's
// instructions, a skill, a setting (docs/improvements.md). Filed by `vitrine suggest` or a
// `vitrine batch` manifest's "suggest"; reviewed and applied in later stages.
//
//   GET  /api/suggestions?state=new,parked  -> SuggestionsResponse (newest first; every state
//                                              when left out)
//   GET  /api/sessions/:id/suggestions      -> SuggestionsResponse (that Claude session's)
//   POST /api/suggestions/:id/withdraw      -> SuggestionSaved (404 unknown, 409 past waiting)
//   DELETE /api/suggestions/:id             -> { ok: true }: the owner's, a withdrawn or rejected
//                                              one (404 unknown, 409 any other state)
//   POST /api/improve/review                -> ImproveRunStarted, 202: one reviewer batch started by
//                                              the owner (on the terminal bridge; 403 with the
//                                              setting improveReviewer off or not from a page, 409
//                                              while a run goes or when nothing waits)
//   GET  /api/improve/status                -> ImproveStatus: the reviewer's switches, what waits,
//                                              the last runs, the week's use against its caps, why
//                                              the last sweep started nothing, the next sweep
//   GET  /api/improve/batches               -> ImproveBatchesResponse: the last runs' batches
//                                              with their changes (on the terminal bridge)
//   POST /api/improve/changes/:id  ImproveDecision -> ImproveDecided: the owner decides one change
//                                              (400 a wrong body, 403 not from a page, 404
//                                              unknown, 409 a move its state does not allow)
//   POST /api/improve/batches/:run/approve-rest -> ImproveApprovedRest: every proposed change of
//                                              the batch approved as drafted (403 not from a
//                                              page, 404 unknown run, 409 while its run goes)
// `:id` is a suggestion's id (sg-3f2a9c1d).

/** What a suggestion would change; the four with a scope take it after a colon (rules:<glob>). */
export const SUGGESTION_TARGETS = [
  'global',
  'project',
  'rules',
  'skill',
  'section',
  'setting',
  'hook',
  'permission',
  'memory',
  'vitrine',
] as const;
export type SuggestionTarget = (typeof SUGGESTION_TARGETS)[number];

/** Where a suggestion came from (`--from`, repeatable). */
export const SUGGESTION_ORIGINS = ['owner', 'failure', 'denial', 'repeat', 'cost'] as const;
export type SuggestionOrigin = (typeof SUGGESTION_ORIGINS)[number];

/**
 * Where a suggestion stands: new (waiting) -> in review -> proposed (a change in a batch) ->
 * approved -> applied; or rejected, parked (rejoins a later group, or expired after 30 days),
 * merged (into another suggestion's change), withdrawn (by its session or the owner).
 */
export const SUGGESTION_STATES = [
  'new',
  'in review',
  'proposed',
  'approved',
  'applied',
  'rejected',
  'parked',
  'expired',
  'merged',
  'withdrawn',
] as const;
export type SuggestionState = (typeof SUGGESTION_STATES)[number];

/** Who filed a suggestion; `audit`: the monthly prompt audit found it. */
export type SuggestionSource = 'session' | 'owner' | 'vitrine' | 'audit';

export interface SuggestionEntry {
  /** sg- and eight hex digits. */
  id: string;
  source?: SuggestionSource | null;
  /** The Claude session that filed it; null for the owner and Vitrine. */
  sessionId?: string | null;
  hostedId?: string | null;
  /** Recorded without asking the session. */
  projectId?: string | null;
  cwd?: string | null;
  branch?: string | null;
  model?: string | null;
  target: SuggestionTarget;
  /** The glob for rules, the skill's name, the section's title, the setting's key. */
  scope?: string | null;
  /** The change, as it should read in the target. */
  text: string;
  /** What went wrong, one line. */
  what: string;
  /** Why another session on other work would hit it too. */
  why?: string | null;
  from?: SuggestionOrigin[] | null;
  /** The failing command. */
  cmd?: string | null;
  /** The existing rule it changes, quoted exactly. */
  replaces?: string | null;
  /** The transcript position: the last owner-typed prompt's uuid and the last failed result's. */
  promptUuid?: string | null;
  failureUuid?: string | null;
  /** Why the text looks suspicious (url, shell pipe, encoded blob, override wording). */
  suspicious?: string[] | null;
  /** The earlier open suggestion from another session with the same target and text. */
  duplicateOf?: string | null;
  /** The prompt audit's own: how many audits found it, and when the last of them did. */
  found?: { times: number; lastAt: number } | null;
  state: SuggestionState;
  stateAt?: number | null;
  /** Who moved it last: session, owner, reviewer or vitrine. */
  stateBy?: string | null;
  createdAt: number;
  updatedAt?: number | null;
  /** The reviewer's verdict (docs/improvements.md, "The reviewer"); absent before a review. */
  verdict?: SuggestionVerdict | null;
  /** Its reason, at most 140 characters. */
  verdictReason?: string | null;
  /** The rejection rule it broke, R1 to R8. */
  verdictRule?: string | null;
  /** The topic key it was judged under; a parked one waits under it. */
  topic?: string | null;
  /** The drafted change, on the suggestion that carries its group's change. */
  draft?: SuggestionDraft | null;
  /** The reviewer run whose batch took it. */
  batchId?: string | null;
  /** The suggestion whose change it was merged into. */
  mergedInto?: string | null;
  /**
   * The owner's decision on a proposed change (docs/improvements.md, "Deciding"): when and by
   * whom (owner); absent before one, and again after an undo.
   */
  decidedAt?: number | null;
  decidedBy?: string | null;
  /**
   * Approved: the text that would be applied, word for word: the drafted text, or the owner's
   * edit of it. Nothing applies it yet.
   */
  approvedText?: string | null;
  /** Approved with the owner's own words instead of the drafted text. */
  edited?: boolean;
  /** Rejected by the owner: the one-line reason and the quick choice, when one was picked. */
  rejectedReason?: string | null;
  rejectedQuick?: SuggestionQuickReject | null;
}

/** The owner's quick reasons for rejecting a change, beside the one-line reason. */
export const SUGGESTION_QUICK_REJECTS = [
  'duplicate',
  'too-specific',
  'wrong-place',
  'disagree',
  'not-now',
] as const;
export type SuggestionQuickReject = (typeof SUGGESTION_QUICK_REJECTS)[number];

/**
 * What the reviewer decides for a suggestion or a group: accept (as proposed), merge (into an
 * existing rule), rewrite (its own version), park (evidence thin, waits under its topic), reject;
 * and, in a prune batch only, keep (the loop-added rule stays as it is until its next review).
 */
export const SUGGESTION_VERDICTS = [
  'accept',
  'merge',
  'rewrite',
  'park',
  'reject',
  'keep',
] as const;
export type SuggestionVerdict = (typeof SUGGESTION_VERDICTS)[number];

/** A change the reviewer drafted: nothing applies it yet. */
export interface SuggestionDraft {
  /**
   * Where it goes, as the reviewer's read_target names it (global, project, local, rules:<file>,
   * skill:<name>, section:<title>), or the suggestion's own target for one only drafted
   * (setting:<key>, hook, permission, memory, vitrine).
   */
  target: string;
  /** The project, for a project's file or section. */
  projectId?: string | null;
  /** The heading it goes under. */
  heading?: string | null;
  /** The lines it replaces, copied exactly; absent for an addition. */
  replaces?: string | null;
  /** The new lines. */
  text: string;
  /** Its estimated tokens per session. */
  tokens: number;
  /**
   * A hash of the target's section under its heading (the whole file without one) when the
   * change was drafted; applying compares it. Absent from a draft recorded before applying shipped.
   */
  sectionHash?: string | null;
}

/** How a reviewer run ended; running while it goes. */
export type ImproveRunOutcome = 'running' | 'done' | 'capped' | 'limited' | 'failed';

/** One run of the improvements' reviewer. */
export interface ImproveRunEntry {
  /** ir- and eight hex digits. */
  id: string;
  /**
   * review, apply (the reviewer's apply mode, for changes whose section moved) or prune (a batch
   * of loop-added rules past their review date).
   */
  mode: 'review' | 'apply' | 'prune';
  /** owner (started by hand) or schedule. */
  trigger: string;
  startedAt: number;
  endedAt?: number | null;
  /** Suggestions its batch took. */
  suggestions: number;
  /** Verdicts it recorded; one may cover a group. */
  verdicts: number;
  model?: string | null;
  turns?: number | null;
  toolCalls: number;
  /** List price. */
  costUsd?: number | null;
  outcome: ImproveRunOutcome;
  /** Why it stopped early, or what failed. */
  error?: string | null;
}

export interface ImproveRunStarted {
  run: ImproveRunEntry;
}

/**
 * Why the hourly sweep started no batch (docs/improvements.md, "When the reviewer runs"): the
 * reviewer is off; a batch is under review; too few wait; the last batch started too recently;
 * the week's batches or dollars are used up; a rate-limit warning in the last 2 hours; today's
 * spend over twice a usual day; outside the hour improveRunAt; or the start itself was refused.
 */
export const IMPROVE_HOLDS = [
  'off',
  'running',
  'few',
  'recent',
  'runs',
  'budget',
  'limit',
  'spend',
  'hour',
  'refused',
] as const;
export type ImproveHold = (typeof IMPROVE_HOLDS)[number];

/** The trigger and caps as set (the Improvements settings). */
export interface ImproveCaps {
  model: string;
  /** A batch once this many wait, */
  batchMin: number;
  /** or once the oldest waited this many days with at least `waitMin` waiting. */
  maxWaitDays: number;
  waitMin: number;
  /** Hours at least between batches started by the sweep. */
  minHours: number;
  runsPerWeek: number;
  /** One batch's dollars and the week's, at list price. */
  runUsd: number;
  budgetWeekUsd: number;
  /** The whole hour batches start in ('06:00'), or null for any hour. */
  runAt: string | null;
  /** Fixed: a batch's turns, tool calls and suggestions at most. */
  turns: number;
  toolCalls: number;
  batchMax: number;
}

/** The reviewer's state for the Improvements page. Fields an older server lacks are optional. */
export interface ImproveStatus {
  /** The settings improvements and improveReviewer; the sweep starts batches only with both on. */
  improvements?: boolean;
  reviewer?: boolean;
  /** The setting improveApply: approved changes may be applied from the page. */
  apply?: boolean;
  /** Suggestions waiting for a batch (state new), and when the oldest was filed. */
  waiting: number;
  oldestWaitingAt?: number | null;
  /** The run going now, if one is. */
  running?: ImproveRunEntry | null;
  /** The last 10 runs, newest first, each with its outcome, why and cost. */
  runs: ImproveRunEntry[];
  /** This week's batches (from Monday 00:00, local; the owner's included) against the caps. */
  week?: { from: number; runs: number; runsCap: number; usd: number; usdCap: number };
  caps?: ImproveCaps;
  /**
   * The last sweep that started nothing: why, in words, and when; null before the first sweep
   * since the server started and once a sweep started a batch.
   */
  hold?: { reason: ImproveHold; why: string; at: number } | null;
  /** When the hourly sweep last asked, and when it asks next; null before the first. */
  lastSweepAt?: number | null;
  nextSweepAt?: number | null;
  /** The monthly prompt audit (docs/improvements.md, "The prompt audit"). */
  audit?: PromptAuditStatus | null;
  now: number;
}

/**
 * How a prompt audit, or its part for one folder, ended: `capped`, stopped at its dollars or turns
 * with what it had found; `limited`, the usage limits; `failed`, with why.
 */
export type PromptAuditOutcome = 'running' | 'done' | 'capped' | 'limited' | 'failed';

/** One prompt audit: the person's own instructions, then up to three projects'. */
export interface PromptAuditRun {
  /** pa- and eight hex digits. */
  id: string;
  /** The calendar month it counts for, 2026-12. */
  month: string;
  trigger: 'owner' | 'schedule';
  startedAt: number;
  endedAt: number | null;
  outcome: PromptAuditOutcome;
  why: string | null;
  /** List price, every folder's together. */
  costUsd: number;
  /** Findings filed as new suggestions, and those an earlier audit had filed. */
  filed: number;
  again: number;
  folders: PromptAuditFolder[];
}

export interface PromptAuditFolder {
  /** The project's name, or null for the person's own instructions. */
  project: string | null;
  /** The folder, the home folder as ~. */
  folder: string;
  outcome: Exclude<PromptAuditOutcome, 'running'>;
  why: string | null;
  findings: number;
  costUsd: number;
}

export interface PromptAuditStatus {
  /** The settings improvements and promptAudit, both on. */
  on: boolean;
  /** The one going on, and the last that ended. */
  running: PromptAuditRun | null;
  last: PromptAuditRun | null;
  /** Why none started by itself when the server last asked, and when; null when one did. */
  hold: { why: string; at: number } | null;
  /** What Audit now may spend at most. */
  usdCap: number;
}

/** POST /api/improve/audit: the audit that started. */
export interface PromptAuditStarted {
  audit: PromptAuditRun;
}

/**
 * What a change card flags (docs/improvements.md, "Deciding"): it replaces existing lines; it
 * drops a guard word (never, must, always, only, limit, confirm, ask first, read only) the lines
 * it replaces hold; a suggestion behind it looked suspicious; Vitrine filed one behind it.
 */
export const IMPROVE_FLAGS = ['replaces', 'weakens', 'suspicious', 'vitrine'] as const;
export type ImproveFlag = (typeof IMPROVE_FLAGS)[number];

/** One change of a batch: the suggestion carrying the drafted change, and what backs it. */
export interface ImproveChange {
  /** Its state says where the owner's decision stands: proposed, approved, rejected, applied. */
  suggestion: SuggestionEntry;
  /** The suggestions the reviewer merged into it; their sessions asked too. */
  merged: SuggestionEntry[];
  flags: ImproveFlag[];
  /** The sessions that asked for it (its own and the merged ones'), each once. */
  sessions: string[];
  /** The transcript line behind it (the owner's prompt or the failure), clipped; while proposed. */
  excerpt?: string | null;
  /**
   * Where applying it would write (docs/improvements.md, "Applying"): a file, a project section,
   * a start card for a repository's file, or nothing (copy the text); absent from an older server.
   */
  applyTo?: ImproveApplyTo | null;
  /** Its latest apply, applied or undone; absent before one. */
  applied?: ImproveApplyEntry | null;
}

/**
 * Where an approved change goes when applied: file (the server writes it, with a backup and
 * Undo), section (a project section's instructions, the same), card (a file tracked in a
 * repository: a session started with the card's prompt applies it through a pull request), copy
 * (not applied here: settings, hooks, permission rules, memory) or refused (why says it).
 */
export type ImproveApplyHow = 'file' | 'section' | 'card' | 'copy' | 'refused';

export interface ImproveApplyTo {
  how: ImproveApplyHow;
  /** The file or section in words, as the confirmation lists it. */
  label: string;
  /** The file's path, the home folder shortened to ~; absent for a section. */
  path?: string | null;
  /** Why it is a card, copy or refused: one plain sentence. */
  why?: string | null;
  /**
   * It deletes or rewrites a line holding never, must, limit, confirm or ask: applied only with the
   * owner's tick ("weakens a rule: I agree").
   */
  tick?: boolean;
}

/** One change applied (improve_applies): where, when, its backup and whether it was undone. */
export interface ImproveApplyEntry {
  /** ia- and eight hex digits. */
  id: string;
  /** The Apply it was part of (ab- and eight hex digits): its backups' folder. */
  batch: string;
  suggestionId: string;
  /** global, local, skill or section. */
  kind: string;
  /** The file or section in words. */
  target: string;
  /** The file written, the home folder shortened to ~; absent for a section. */
  path?: string | null;
  at: number;
  /** The backup's place, inside Vitrine's data folder; null once pruned. */
  backup?: string | null;
  /** The owner ticked "weakens a rule: I agree" for it. */
  agreed?: boolean;
  undoneAt?: number | null;
  /** restored (the backup put back) or removed (only the added lines taken out). */
  undoneHow?: string | null;
}

/** A repository's file: the session that applies it through the repository's pull request. */
export interface ImproveStartCard {
  /** The project, and its checkout on this machine when one is known. */
  projectId?: string | null;
  folder?: string | null;
  /** The file in words (CLAUDE.md in web-shop). */
  label: string;
  /** The new session's first prompt: the exact change and how to apply it. */
  prompt: string;
}

/** What Apply did with one change. */
export interface ImproveApplyResult {
  suggestionId: string;
  /** applied; refused (why says it, nothing written); card (a start card); copy (not applied here). */
  outcome: 'applied' | 'refused' | 'card' | 'copy';
  why?: string | null;
  entry?: ImproveApplyEntry | null;
  card?: ImproveStartCard | null;
}

/**
 * POST /api/improve/apply ({ "ids": [...], "agree": [...] }): each change's result, and the
 * Apply's batch when something was written.
 */
export interface ImproveApplyResponse {
  batch: string | null;
  results: ImproveApplyResult[];
  /**
   * The changes check 2 refused that the reviewer's apply run now looks at (while the reviewer is
   * on): each is applied where it moved, or sent back to the owner. Absent when none.
   */
  refitting?: string[];
}

/**
 * POST /api/improve/apply/:id/undo ({ "confirm"?: base }): the apply undone; or, when the file
 * changed since, the text with only the added lines taken out, to confirm with its base; or, when
 * those lines are gone too, why nothing was written and the backup's text to copy. 404 unknown,
 * 409 undone already.
 */
export interface ImproveUndoResponse {
  entry?: ImproveApplyEntry | null;
  preview?: string | null;
  /** The hash of the text the preview was made from; sent back as confirm. */
  base?: string | null;
  /** Why nothing was written. */
  refused?: string | null;
  /** The backup's text, to copy and put back by hand; null once pruned. */
  backupText?: string | null;
}

/** POST /api/improve/apply/batch/:batch/undo: each apply of the batch, undone or why not. */
export interface ImproveBatchUndoResponse {
  results: { id: string; undone: boolean; why?: string | null }[];
}

/** A reviewer run's batch: its changes and how it judged the rest. */
export interface ImproveBatch {
  run: ImproveRunEntry;
  /** Proposed first, then decided, each oldest first. */
  changes: ImproveChange[];
  /** Changes still waiting for the owner (proposed). */
  waiting: number;
  /** Those waiting by target, in words as SUGGESTION_TARGETS name them (global: 3). */
  byTarget: { target: string; count: number }[];
  /** How many suggestions took each verdict. */
  verdicts: Partial<Record<SuggestionVerdict, number>>;
  /** The batch's suggestions the reviewer rejected or parked, folded under the batch. */
  others: SuggestionEntry[];
}

export interface ImproveBatchesResponse {
  /**
   * The last 10 runs' batches: those with changes waiting first, then newest first; runs that
   * judged nothing are left out.
   */
  batches: ImproveBatch[];
}

/**
 * The owner's decision on one change. approve: as drafted, or with `text`, stored word for word as
 * what would be applied; reject: a one-line `reason` and/or a `quick` choice; later: back to
 * proposed (on a proposed change nothing moves; on one the owner approved or rejected, the
 * decision is undone while nothing is applied).
 */
export interface ImproveDecision {
  decision: 'approve' | 'reject' | 'later';
  text?: string;
  reason?: string;
  quick?: SuggestionQuickReject;
}

export interface ImproveDecided {
  suggestion: SuggestionEntry;
}

export interface ImproveApprovedRest {
  /** How many proposed changes were approved as drafted. */
  approved: number;
}

/** How often a loop-applied rule's problem came back after it was applied (docs/improvements.md). */
export interface ImproveRecurrence {
  /** Suggestions and Vitrine's signals after the apply that match its topic key or signature. */
  count: number;
  first?: number | null;
  last?: number | null;
}

/** What a rule or a file costs: its size, the requests a day that load it and their cache reads. */
export interface ImproveCost {
  chars: number;
  /** Approximate: characters / CHARS_PER_TOKEN (src/shared/improve-budgets.ts). */
  tokens: number;
  /**
   * Requests a day that load its file, from the usage history's last 14 days (a project's file:
   * that project's only); null for a skill, whose body loads only when it is used.
   */
  requestsPerDay?: number | null;
  /** Those requests' cache reads of it, a week, at list price; null when not known. */
  usdPerWeek?: number | null;
}

/** One rule the loop applied and that is still in its file (GET /api/improve/rules). */
export interface ImproveRuleEntry {
  /** Its apply (ia-...) and the suggestion that carried the change. */
  applyId: string;
  suggestionId: string;
  topic?: string | null;
  /** global, local, skill or section, and the file or section in words. */
  kind: string;
  target: string;
  /** The file, the home folder shortened to ~; absent for a section. */
  path?: string | null;
  /** The rule's text as applied, clipped to 300 characters. */
  text: string;
  appliedAt: number;
  /** When it is due for review: 60 days after its apply, or after the prune that last kept it. */
  reviewAt: number;
  recurrence: ImproveRecurrence;
  /** "Covered, not followed" verdicts of later suggestions on its topic. */
  notFollowed: number;
  cost: ImproveCost;
  /** In a prune batch now (its review waits for the owner). */
  pruning?: boolean;
}

/** One instruction file against its size budget. */
export interface ImproveFileBudget {
  /** global, project, local, rules, skill or skillDescription (src/shared/improve-budgets.ts). */
  kind: string;
  label: string;
  path?: string | null;
  chars: number;
  lines: number;
  budgetChars?: number | null;
  budgetLines?: number | null;
  /** The larger of chars and lines against their budget (1 = full). */
  share: number;
  /** At 90% of its budget or more. */
  warn: boolean;
  cost?: ImproveCost | null;
}

/** "Covered, not followed" verdicts, counted per rule the reviewer named (path:line). */
export interface ImproveNotFollowed {
  rule: string;
  count: number;
  first: number;
  last: number;
}

/** GET /api/improve/rules: the loop's rules with recurrence and cost, budgets and the prune schedule. */
export interface ImproveRulesResponse {
  /** Newest first. */
  rules: ImproveRuleEntry[];
  files: ImproveFileBudget[];
  notFollowed: ImproveNotFollowed[];
  prune: {
    /** The setting improvePrune (with improvements on). */
    on: boolean;
    /** When the last prune batch started, and when the next is due (null: due now). */
    lastAt?: number | null;
    nextAt?: number | null;
    /** Rules past their review date and not in a prune batch now. */
    due: number;
    /** Why Prune now would be refused now, in one sentence; null when it would start. */
    blocked?: string | null;
  };
  now: number;
}

/** To do's entry for a batch with changes waiting for the owner. */
export interface TodoImprovements {
  runId: string;
  /** Changes waiting (proposed). */
  waiting: number;
  /** Of them, those to the global instructions. */
  global: number;
  /** When the batch's run started. */
  at: number;
}

export interface SuggestionsResponse {
  suggestions: SuggestionEntry[];
}

export interface SuggestionSaved {
  suggestion: SuggestionEntry;
}

// ------------------------------------------------------------------------------------ vault
// The vault (docs/vault.md): logins and 2FA secrets in one encrypted file, `<data>/vault/vault.json`,
// held open only in the server's memory. Its page's routes are on the terminals bridge, behind its
// checks, and answer only this board's own page on this machine (Sec-Fetch-Site: same-origin, a
// loopback peer, no proxy header); with the `vault` setting off every one answers 403 and the file
// is not touched. A refusal is `{ error, code? }`: 409 not-set-up or set-up, 423 locked, 401
// wrong-password or wrong-recovery-key, 404 not-found, 400 bad-input, 409 in-use, 500 damaged,
// truncated or unknown-version, 423 changed (the file on disk changed under the open vault, which
// locked), 429 too-soon (a try before the wait after wrong ones ended). No answer but reveal holds a password, a note, a custom field's value
// or a 2FA secret, and code holds only the current code.

/**
 * Who did something to the vault: its page, a session (through `vitrine vault`), Vitrine itself, or
 * `vitrine vault` from a shell that is no Claude session (the owner's own terminal).
 */
export type VaultWho = 'page' | 'session' | 'vitrine' | 'shell';

export type VaultTotpAlgorithm = 'SHA1' | 'SHA256' | 'SHA512';

export interface VaultStatus {
  setUp: boolean;
  unlocked: boolean;
  /** What unlocked it: the master password or the recovery key; null while locked. */
  unlockedBy?: 'password' | 'recovery' | null;
  /** When it locks if nothing uses it before then; null while locked. */
  lockAt?: number | null;
  /** The `vaultLockMinutes` setting. */
  lockMinutes?: number | null;
  /** It locked itself because its file changed on disk (a restore, a copy): unlock again. */
  changedOnDisk?: boolean;
  /** After wrong master passwords or recovery keys in a row: no try is taken before this time. */
  retryAt?: number | null;
}

/** A group of entries: Global, which every session may use, or one scoped to a project. */
export interface VaultInfo {
  id: string;
  name: string;
  /** The project whose sessions may use it; null for Global. */
  projectId?: string | null;
  global: boolean;
  /** Ask the owner on a session's first use; stored, not acted on yet. */
  askFirst?: boolean;
  entries?: number | null;
  createdAt?: number | null;
  updatedAt?: number | null;
  /** Vitrine's own vault (also when absent), or a Vaultwarden access listed beside the vaults. */
  store?: VaultStore | null;
}

/** What an entry is: a login (also when absent: older files and requests) or a mailbox. */
export type VaultEntryKind = 'login' | 'mailbox';

/** How Vitrine reaches a mailbox's server: TLS from the first byte (IMAPS), never plain text. */
export type VaultMailboxSecurity = 'tls';

/**
 * A mailbox entry's server, nothing secret (docs/mail.md): the user name and the password (an app
 * password or the account's own) are the entry's own fields.
 */
export interface VaultMailbox {
  address: string;
  /** The IMAP server; '' for a mailbox through Composio. */
  host: string;
  /** Its port; 0 for a mailbox through Composio. */
  port: number;
  security: VaultMailboxSecurity;
  /** How Vitrine reads it: IMAP (also when absent: older entries) or a connected Composio app. */
  transport?: VaultMailboxTransport | null;
  /** Through Composio: the connected app's toolkit and account (docs/mail.md, "Through Composio"). */
  composio?: VaultMailboxComposio | null;
}

/** How Vitrine reads a mailbox: its own IMAP reader, or a Composio app's read-only tools. */
export type VaultMailboxTransport = 'imap' | 'composio';

/** A mailbox through Composio: a mail app (gmail, outlook) and the connected account it reads. */
export interface VaultMailboxComposio {
  toolkit: 'gmail' | 'outlook';
  accountId: string;
}

/**
 * A mailbox to add or change: `address` is required for a new one; host and port come from the
 * address's provider when absent (src/core/mail/providers.ts), and are required for any other.
 */
export interface VaultMailboxInput {
  address?: string;
  host?: string | null;
  port?: number | null;
  security?: VaultMailboxSecurity;
  /** `composio` needs `composio`, and takes no host, port or password. Absent: as it was (imap). */
  transport?: VaultMailboxTransport;
  composio?: VaultMailboxComposio | null;
}

/** An entry without its secrets: what every list and change answers. */
export interface VaultEntrySummary {
  id: string;
  vaultId: string;
  name: string;
  site?: string | null;
  username?: string | null;
  hasPassword?: boolean;
  /** How its codes are made; null when it has no 2FA secret. */
  totp?: { algorithm: VaultTotpAlgorithm; digits: number; period: number } | null;
  hasNotes?: boolean;
  /** The custom fields' names; their values only through reveal. */
  fieldNames?: string[] | null;
  /** page, or the session that added it. */
  createdBy?: string | null;
  createdAt?: number | null;
  updatedAt?: number | null;
  /** Absent or null: a login. */
  kind?: VaultEntryKind | null;
  /** A mailbox entry's server; null for a login. */
  mailbox?: VaultMailbox | null;
  /**
   * Where it is kept: Vitrine's own vault (also when absent) or a Vaultwarden access, whose id is
   * then `vaultId`; such an entry is read-only here (docs/vault.md, "Vaultwarden").
   */
  store?: VaultStore | null;
}

export interface VaultField {
  name: string;
  value: string;
}

/**
 * An entry to add (name required) or a change to one: an absent field stays, null clears it.
 * `totp` is a base32 secret or an `otpauth://totp/...` address; the three after it apply to a bare
 * secret (defaults SHA1, 6 digits, 30 s). `vaultId` moves it (default Global on add).
 */
export interface VaultEntryInput {
  vaultId?: string;
  name?: string;
  site?: string | null;
  username?: string | null;
  password?: string | null;
  totp?: string | null;
  totpAlgorithm?: VaultTotpAlgorithm;
  totpDigits?: number;
  totpPeriod?: number;
  notes?: string | null;
  fields?: VaultField[] | null;
  /** `mailbox` needs `mailbox`; `login` drops it. Absent on add: a login. */
  kind?: VaultEntryKind;
  mailbox?: VaultMailboxInput | null;
}

/**
 * Why a mailbox's Test did not reach it: `auth` the user name or password refused, `connect` the
 * server not reached, `tls` the secure connection refused or its certificate not checking,
 * `timeout` no answer in time, `closed` the connection closed early, `protocol` an answer Vitrine
 * cannot read, `other` anything else.
 */
export type VaultMailboxTestReason =
  | 'auth'
  | 'connect'
  | 'tls'
  | 'timeout'
  | 'closed'
  | 'protocol'
  | 'other'
  /** A mailbox through Composio: Composio off, no key kept, or its app not connected (now). */
  | 'composio';

/**
 * POST /api/vault/mailbox-test: the dialog's typed values (address and password required; host
 * and port from the address's preset when absent), nothing stored and nothing recorded; a provider
 * the presets mark not yet is refused (400). POST /api/vault/entries/:id/test: a mailbox entry's
 * stored sign-in, `host`, `port` and `username` given over it when present (the password always
 * the stored one); recorded as act `mail`, detail `test`. Both are the page's (owner-only) routes.
 */
export interface VaultMailboxTestRequest {
  /** A mailbox through Composio, tested by listing its newest mail; no password then. */
  composio?: VaultMailboxComposio | null;
  address?: string;
  host?: string | null;
  port?: number | null;
  username?: string | null;
  password?: string;
}

/**
 * A mailbox's Test (src/core/mail/check.ts): reached or not, and nothing of any mail but when the
 * newest arrived; never a sender, a subject, a text or a word of the server's.
 */
export interface VaultMailboxTestResponse {
  reached: boolean;
  /** How many folders the account has; null when not reached. */
  folders: number | null;
  /** When the newest mail in INBOX arrived (epoch ms); null when INBOX is empty or not reached. */
  newest: number | null;
  reason: VaultMailboxTestReason | null;
}

export type VaultRevealField = 'password' | 'notes' | 'totp' | 'field';

export type VaultAct =
  | 'setup'
  | 'unlock'
  | 'lock'
  | 'password'
  | 'reveal'
  | 'code'
  | 'add'
  | 'change'
  | 'move'
  | 'delete'
  | 'vault-add'
  | 'vault-change'
  | 'vault-delete'
  /** A session's command listed or searched entries (at most one line a minute per session). */
  | 'listed'
  /** A value handed to a program `vitrine vault run` started; detail names the program. */
  | 'run'
  /** `vitrine access` looked for something: the words and how many things it found; never a value. */
  | 'access'
  /** The page exported entries: detail says the kind (vitrine or csv) and how many; never a value. */
  | 'export'
  /** The page opened an exported vault file to import from: detail says how many entries it held. */
  | 'import'
  /** A new recovery key replaced the old one. */
  | 'recovery-key'
  /**
   * Vitrine's server signed in to a mailbox entry to read its mail: detail says what was read
   * (folders, list, search, read, codes) and for whom; never a subject, an address or a body.
   */
  | 'mail';

/** One line of the record: never a value, only which entry and what was done. */
export interface VaultUse {
  id: string;
  at: number;
  who: VaultWho;
  sessionId?: string | null;
  hostedId?: string | null;
  act: VaultAct;
  /** ok, or refused (a wrong password, a refused use). */
  outcome: 'ok' | 'refused';
  vaultId?: string | null;
  entryId?: string | null;
  /** The entry's name when it was used. */
  entryName?: string | null;
  /** What was used or why: a field's name, a lock's cause (idle, sleep, off, owner). Never a value. */
  detail?: string | null;
}

/** GET /api/vault, POST /api/vault/unlock, /lock and /password: the vault's state, no names. */
export interface VaultStatusResponse {
  status: VaultStatus;
}

/** POST /api/vault/setup { password } (201): set up and unlocked; the recovery key, shown only here. */
export interface VaultSetupResponse {
  status: VaultStatus;
  recoveryKey: string;
}

/** POST /api/vault/unlock: { password } or { recoveryKey }. */
export interface VaultUnlockRequest {
  password?: string;
  recoveryKey?: string;
}

/** POST /api/vault/password: the current password or the recovery key, and the new password. */
export interface VaultPasswordRequest extends VaultUnlockRequest {
  newPassword: string;
}

/** POST /api/vault/recovery { password }: a new recovery key, shown only here; the old one stops working. */
export interface VaultRecoveryRequest {
  password: string;
}

/**
 * One entry with its values, as the page exports or imports it: the vault's name, and the 2FA
 * secret as an otpauth://totp/ address with its parameters.
 */
export interface VaultExportEntry {
  vault: string;
  name: string;
  site?: string | null;
  username?: string | null;
  password?: string | null;
  totp?: string | null;
  notes?: string | null;
  fields?: VaultField[] | null;
  /** Absent: a login. */
  kind?: VaultEntryKind | null;
  mailbox?: VaultMailbox | null;
}

/**
 * POST /api/vault/export: the master password again, and `vitrine` (with `filePassword`, the
 * file's own password) for an encrypted file in the vault's own format, or `csv` for every entry
 * with its values, which the page writes as a CSV. Recorded: the kind and how many, never a value.
 */
export interface VaultExportRequest {
  password: string;
  format: 'vitrine' | 'csv';
  filePassword?: string;
}

/** The export's answer: `file` (format vitrine) or `entries` (format csv), and how many. */
export interface VaultExportResponse {
  count: number;
  file?: string | null;
  entries?: VaultExportEntry[] | null;
}

/** POST /api/vault/import/open { file, password }: an exported vault file's entries, for the preview. */
export interface VaultImportOpenRequest {
  file: string;
  password: string;
}

export interface VaultImportOpenResponse {
  entries: VaultExportEntry[];
}

/**
 * POST /api/vault/entries with `{ entries: VaultEntryInput[], note: 'import' }`: several entries
 * added in one write (at most 500, within the 4 MiB body), all or none (201, VaultEntriesResponse).
 */
export interface VaultEntriesAddRequest {
  entries: VaultEntryInput[];
  note?: 'import' | null;
}

/** GET /api/vault/vaults: every vault, Global first. */
export interface VaultsResponse {
  vaults: VaultInfo[];
}

/**
 * POST /api/vault/vaults { name, projectId, askFirst? } (201), PATCH /api/vault/vaults/:id
 * { name?, askFirst? }: the vault. DELETE /api/vault/vaults/:id answers { ok: true }; Global and a
 * vault with entries are refused.
 */
export interface VaultSaved {
  vault: VaultInfo;
}

/** GET /api/vault/entries?q=&vault=: entries whose name or site holds q, in one vault or all. */
export interface VaultEntriesResponse {
  entries: VaultEntrySummary[];
}

/**
 * GET /api/vault/entries/:id, POST /api/vault/entries (201, a VaultEntryInput), PATCH
 * /api/vault/entries/:id (a VaultEntryInput; vaultId moves it): the entry without its secrets.
 * DELETE /api/vault/entries/:id answers { ok: true }.
 */
export interface VaultEntryResponse {
  entry: VaultEntrySummary;
}

/** POST /api/vault/entries/:id/reveal { field, name? }: one value, recorded; name picks a custom field. */
export interface VaultRevealRequest {
  field: VaultRevealField;
  name?: string;
}

export interface VaultRevealResponse {
  field: VaultRevealField;
  name?: string | null;
  value: string;
}

/**
 * POST /api/vault/entries/:id/code, body optional: `refresh` when the open page asks again as a
 * step ends. Such an ask is recorded but is no use of the vault, so it still locks when idle.
 */
export interface VaultCodeRequest {
  refresh?: boolean;
}

/** POST /api/vault/entries/:id/code: the current 2FA code (RFC 6238), recorded. */
export interface VaultCodeResponse {
  code: string;
  secondsLeft: number;
  period: number;
  digits: number;
}

/** GET /api/vault/uses?entry=&limit=: the record, newest first (default 200, at most 1000). */
export interface VaultUsesResponse {
  uses: VaultUse[];
}

// The routes of `vitrine vault` (docs/vault.md, "For sessions"), under /api/vault/agent on the
// bridge: a loopback peer, the terminal token, no proxy header, never a page. The caller is the
// Claude session found above the connecting process, else the session id the command sends in
// `x-vitrine-session`, else a shell outside any session; a session sees Global and its project's
// vaults, a shell Global alone. Refusals as the page's routes, plus 403 { code: 'off' } with the
// setting off and 409 { code: 'ambiguous', matches } when a name fits several entries.

/** How the caller was found: by its process, by the session id the command sent, or neither. */
export type VaultCallerFoundBy = 'process' | 'sent' | 'shell';

export interface VaultAgentCaller {
  sessionId?: string | null;
  projectId?: string | null;
  foundBy: VaultCallerFoundBy;
}

/** GET /api/vault/agent?q=: the vaults the caller may use and their entries, never a value. */
export interface VaultAgentListResponse {
  caller: VaultAgentCaller;
  /** The caller's vaults, then its Vaultwarden accesses (`store: 'vaultwarden'`). */
  vaults: VaultInfo[];
  entries: VaultEntrySummary[];
  /** An access that could not be read now, said in a line each; its entries are missing. */
  notes?: string[] | null;
}

/** An entry named by its name (any case) or id, and one of its fields. */
export interface VaultAgentUse {
  entry: string;
  /** password, username, notes or a custom field's name. */
  field: string;
}

/** POST /api/vault/agent/code { entry }: the current 2FA code, recorded. */
export interface VaultAgentCodeResponse extends VaultCodeResponse {
  entry: { id: string; name: string };
  /** Entries of the same name the order passed over (docs/vault.md, "When a name is in both"). */
  also?: VaultAlsoMatched[] | null;
}

/** POST /api/vault/agent/get { entry, field }: one value, recorded as a reveal. */
export interface VaultAgentGetResponse {
  entry: { id: string; name: string };
  field: string;
  value: string;
  also?: VaultAlsoMatched[] | null;
}

/** POST /api/vault/agent/run { program, uses }: the values in the order asked, each recorded. */
export interface VaultAgentRunRequest {
  /** The program's name, for the record. */
  program: string;
  uses: VaultAgentUse[];
}

export interface VaultAgentRunResponse {
  values: string[];
  also?: VaultAlsoMatched[] | null;
}

/**
 * POST /api/vault/agent/add (201): a login a session made or was given. `generate` asks the server
 * for a password of that length (true: 24), which is stored and never answered. `vault` is global,
 * project or a vault's name among those the caller may use; by default its project's, else Global.
 */
export interface VaultAgentAddRequest {
  name: string;
  site?: string | null;
  username?: string | null;
  password?: string | null;
  generate?: boolean | number;
  totp?: string | null;
  notes?: string | null;
  vault?: string | null;
}

/** A refusal of a name that fits several entries: their names, vaults and ids, never a value. */
export interface VaultAgentAmbiguous {
  error: string;
  code: 'ambiguous';
  matches: { id: string; name: string; vault: string; store?: VaultStore | null }[];
}

// ------------------------------------------- Vaultwarden accesses (docs/vault.md, "Vaultwarden")
// A Vaultwarden (or Bitwarden) account the owner lets sessions read through the `bw` command,
// for every session or one project's, as a vault. Kept sealed inside the vault's file, usable only
// while the vault is unlocked; Vitrine never writes to Vaultwarden. Its routes are the vault
// page's (owner-only, under /api/vault): GET /api/vault/vaultwarden (VaultwardenResponse), POST
// /api/vault/vaultwarden (VaultwardenAccessInput, 201 VaultwardenAccessResponse), POST
// /api/vault/vaultwarden/:id/test and /sync (VaultwardenTestResponse), DELETE
// /api/vault/vaultwarden/:id ({ ok: true }), GET /api/vault/vaultwarden/entries?access=&q=
// (VaultEntriesResponse: names only, store `vaultwarden`).

/** Where an entry is kept: Vitrine's own vault, or a Vaultwarden access. */
export type VaultStore = 'vitrine' | 'vaultwarden';

/** Another entry of the same name, in another store or scope, that the order passed over. */
export interface VaultAlsoMatched {
  id: string;
  name: string;
  vault: string;
  store: VaultStore;
}

/**
 * Why a Vaultwarden call failed: `missing` no `bw` found, `too-old` a `bw` older than Vitrine
 * takes, `wrong-key` the API key refused, `wrong-password` the master password refused,
 * `unreachable` the server not reached, `two-step` a second step asked (Vitrine logs in with the
 * API key, which needs none), `timeout` no answer in time, `not-found` no such item, `other`
 * anything else (its scrubbed words in `message`).
 */
export type VaultwardenFailure =
  | 'missing'
  | 'too-old'
  | 'wrong-key'
  | 'wrong-password'
  | 'unreachable'
  | 'two-step'
  | 'timeout'
  | 'not-found'
  | 'other';

/** An access as the page sees it: never its API key or master password. */
export interface VaultwardenAccess {
  id: string;
  name: string;
  /** The server's address. */
  url: string;
  /** The project whose sessions may use it; null for every session. */
  projectId?: string | null;
  global: boolean;
  /** A `bw` session is open for it (in the server's memory). */
  open: boolean;
  /** The last sync this server made; null before its first. */
  lastSyncAt?: number | null;
  /** How many items the last listing held, and how many have a one-time code. */
  items?: number | null;
  withCode?: number | null;
  /** The last call's failure, cleared by the next success. */
  failure?: VaultwardenFailure | null;
  message?: string | null;
  createdAt?: number | null;
}

/** POST /api/vault/vaultwarden: a new access. projectId null or absent: every session. */
export interface VaultwardenAccessInput {
  name: string;
  url: string;
  clientId: string;
  clientSecret: string;
  password: string;
  projectId?: string | null;
}

export interface VaultwardenAccessResponse {
  access: VaultwardenAccess;
}

/** The `bw` command Vitrine would run: found or not, its version, and how to install it. */
export interface VaultwardenBw {
  found: boolean;
  path?: string | null;
  version?: string | null;
  tooOld?: boolean;
  /** The oldest version Vitrine takes. */
  minVersion: string;
}

/** GET /api/vault/vaultwarden: the accesses and the `bw` command. */
export interface VaultwardenResponse {
  accesses: VaultwardenAccess[];
  bw: VaultwardenBw;
}

/** Test and Sync now: reached or not, how many items and how many with a one-time code; no value. */
export interface VaultwardenTestResponse {
  ok: boolean;
  items: number | null;
  withCode: number | null;
  failure: VaultwardenFailure | null;
  message: string | null;
  access: VaultwardenAccess;
}

// -------------------------------------------------------------- vitrine access (docs/access.md)

/** Where a thing `vitrine access` found lives. */
export type AccessKind = 'vault' | 'connection' | 'command' | 'tool' | 'skill' | 'mailbox';

/** One thing Vitrine has that fits the words asked: never a value, a token or a code. */
export interface AccessHit {
  kind: AccessKind;
  name: string;
  /** What it is, in a line: a vault entry's site, user name and fields, a command's summary. */
  what: string;
  /** Where it lives: a vault's name, where a login comes from, a skill's source. */
  where: string;
  /** Whether this session (and its project) may use it. */
  usable: boolean;
  /** Why it may or may not, in a few words. */
  reach: string;
  /** The exact commands or steps to use it, the one to try first first. */
  use: string[];
  /** How well it fits the words; higher first. */
  score: number;
  /**
   * It holds at least half the words asked, not every one: shown only when nothing holds them
   * all. Absent from older servers: read as false.
   */
  partial?: boolean;
  /**
   * The kinds of thing it gives, for the check as a session asks the owner
   * (src/core/access-ask.ts): a vault entry a login, a code with a 2FA secret, a token with other
   * fields; a connection a login and a token; a mailbox mail and the codes and links it carries.
   * Absent from older servers: read from its kind.
   */
  gives?: ('login' | 'code' | 'token' | 'mail')[] | null;
  /** Its site (a vault entry's, a connection's host), for the same check. Absent: none. */
  site?: string | null;
  /**
   * A Composio app (docs/composio.md, "Finding an app"): its name, toolkit and mode, for the check
   * as a session asks the owner, which turns an ask naming a usable one back. Absent: not an app.
   */
  app?: { name: string; toolkit: string; mode: 'read' | 'all' } | null;
}

/**
 * Composio's apps as `vitrine access` found them: searched, the `composio` setting off, or no key
 * kept (docs/composio.md).
 */
export type AccessComposioState = 'searched' | 'off' | 'no-key';
export type AccessVaultState = 'searched' | 'off' | 'locked' | 'not-set-up' | 'unreadable';

/**
 * The mailboxes as `vitrine access` found them: searched, the `mailboxes` setting off, or the
 * vault's own state when the vault was not searched (mailboxes live in it).
 */
export type AccessMailState = AccessVaultState | 'mail-off';

/**
 * GET /api/access?q=<words>&commands=<n>&partial=<n>&from=<command|question|action>&named=<n> (on the
 * bridge, a command on this machine only): what the server's sources hold that fits the words
 * (the vault's entries this caller may use, the connections, the skills), with what was searched.
 * `commands` and `partial` are how many of Vitrine's own commands the command found itself,
 * holding every word and part of them, and `named` those an ask names, for the record; `from` says whether a session ran
 * `vitrine access` (the default) or Vitrine looked as the session asked the owner.
 */
export interface AccessResponse {
  caller: { sessionId: string | null; projectId: string | null; foundBy: VaultCallerFoundBy };
  hits: AccessHit[];
  vault: { state: AccessVaultState; message: string | null };
  /** What was searched, in words, so that "nothing" can be trusted. */
  searched: string[];
  /** What was not searched, and why. */
  notSearched: string[];
  /**
   * With `from` set (a session asks the owner): the things in reach whose name or site the words
   * name that the search did not find, for the check in src/core/access-ask.ts; `score` 0,
   * `partial` true. Absent from older servers and for a session's own search.
   */
  named?: AccessHit[];
  /**
   * The mailboxes in the caller's reach (docs/mail.md): searched, or why not. `message` is set
   * when the words ask for mail, a code or a link and none could be searched or none is in reach.
   * Absent from older servers: not searched.
   */
  mail?: { state: AccessMailState; message: string | null };
  /**
   * Composio's apps (docs/composio.md): searched, or why not. `message` is set when they were not
   * searched and the words are about an app (a connected app's name, "app", "composio").
   * Absent from older servers: not said.
   */
  composio?: { state: AccessComposioState; message: string | null };
}

// ------------------------------------------------------------- vitrine mail (docs/mail.md)
// Under /api/mail/agent on the terminals bridge, with the checks of `vitrine vault`'s routes: a
// command on this machine, never a page or a proxy; the caller found by its process, else the
// session id it sends, else a shell. A session reads the mailboxes in the Global vault and its
// project's, a shell Global's alone. Refusals: 403 { code: 'off' } with the vault off, 403
// { code: 'mail-off' } with the `mailboxes` setting off, 423 { code: 'locked' }, 409
// { code: 'not-set-up' }, 404 { code: 'no-mailbox' } with none in reach, MailAgentBoxRefusal
// (400, 404 or 409) for a mailbox to name, 502 or 504 { code: 'unreachable', reason } when the
// mail server cannot be read. Every string from a mail is data: the command prints it between
// the reader's untrusted markers.

/** A mailbox in reach: its entry's name, its address and its vault, never its server or password. */
export interface MailAgentBox {
  id: string;
  name: string;
  address: string;
  vault: string;
  /** How it is read; absent from older servers: imap. */
  transport?: VaultMailboxTransport | null;
}

export interface MailAgentAddress {
  address: string;
  name: string | null;
}

/** One mail in a list: a few header fields, never its body (src/core/mail/imap.ts, MailSummary). */
export interface MailAgentSummary {
  uid: number;
  folder: string;
  /** When the server received it, else its Date header; epoch ms. */
  date: number | null;
  from: MailAgentAddress | null;
  subject: string;
  size: number;
  flags: string[];
}

/** One mail read whole (MailMessage): headers decoded, the text, the HTML as text, attachments' names. */
export interface MailAgentMessage extends MailAgentSummary {
  to: MailAgentAddress[];
  cc: MailAgentAddress[];
  replyTo: MailAgentAddress[];
  messageId: string | null;
  headers: { name: string; value: string }[];
  text: string | null;
  htmlText: string | null;
  attachments: { name: string; type: string; size: number }[];
  notes: string[];
}

export interface MailAgentFolder {
  name: string;
  delimiter: string | null;
  flags: string[];
  /** inbox, junk, sent, trash, drafts, archive, all or flagged; null for any other. */
  specialUse: string | null;
  selectable: boolean;
}

/** GET /api/mail/agent: the mailboxes the caller may read; `hint` says how the owner adds one when none. */
export interface MailAgentBoxesResponse {
  caller: VaultAgentCaller;
  boxes: MailAgentBox[];
  hint?: string | null;
}

/**
 * GET /api/mail/agent/counts, for `vitrine doctor`: how many mailboxes the vault holds, in the
 * Global vault (in reach of every project's sessions) and in projects' vaults. Counts only: never
 * a name, an address or a password. The refusals of the other routes.
 */
export interface MailAgentCountsResponse {
  global: number;
  scoped: number;
}

/**
 * Every POST names its mailbox by the entry's name, its address (any case) or its id; with one
 * mailbox in reach `box` may be left out. `folder` is INBOX when absent.
 */
export interface MailAgentRequest {
  box?: string | null;
  folder?: string | null;
}

/** POST /api/mail/agent/folders { box }. */
export interface MailAgentFoldersResponse {
  box: MailAgentBox;
  folders: MailAgentFolder[];
}

/**
 * POST /api/mail/agent/list { box, folder, since, limit } and /search (the same, with `text`, `from`
 * or both): newest first, at most 200.
 */
export interface MailAgentListRequest extends MailAgentRequest {
  /** Epoch ms: mails the server received from then on. */
  since?: number | null;
  limit?: number | null;
  text?: string | null;
  from?: string | null;
}

export interface MailAgentListResponse {
  box: MailAgentBox;
  folder: string;
  mails: MailAgentSummary[];
}

/** POST /api/mail/agent/read { box, folder, uid }. */
export interface MailAgentReadRequest extends MailAgentRequest {
  uid: number;
}

export interface MailAgentReadResponse {
  box: MailAgentBox;
  mail: MailAgentMessage;
}

/** A mail's class as the extractor reads it (src/core/mail/extract.ts). */
export type MailAgentClass = 'verification' | 'sign-in-link' | 'password-reset' | 'bulk' | 'other';

/** Where a code or link was found: the mail's folder, uid, sender, its registrable domain, its time. */
export interface MailAgentFoundIn {
  folder: string;
  uid: number;
  from: string;
  domain: string | null;
  receivedAt: number | null;
  mailClass: MailAgentClass;
  /** The window's other sender domains, for a retry with `from`. */
  otherSenders: string[];
}

/** src/core/mail/codes.ts's FindAnswer. */
export type MailAgentFindAnswer =
  | ({ found: 'one'; value: string } & MailAgentFoundIn)
  | ({ found: 'ambiguous'; values: string[] } & MailAgentFoundIn)
  | { found: 'none'; looked: number; domains: string[]; unverified: number };

/**
 * POST /api/mail/agent/find { box, want, from, withinMinutes }: the newest code (or link) in the
 * mails of the last minutes (10 by default, 1 to 60) in INBOX and the junk folder.
 */
export interface MailAgentFindRequest extends MailAgentRequest {
  want: 'code' | 'link';
  from?: string | null;
  withinMinutes?: number | null;
}

export interface MailAgentFindResponse {
  box: MailAgentBox;
  answer: MailAgentFindAnswer;
}

/** A mailbox to name: several in reach and none named, or a name that fits none or several. */
export interface MailAgentBoxRefusal {
  error: string;
  code: 'box';
  boxes: MailAgentBox[];
}

// ------------------------------------------------------------- Composio relay
//
// The routes `vitrine mcp` uses to offer a hosted session the tools of the apps in its scope
// (docs/composio.md, "The relay"; src/server/composio-agent-routes.ts): under /api/composio/agent,
// a command on this machine only (the terminal token, a loopback peer, no Origin, no proxy), with
// the caller found as `vitrine vault` finds it. 403 { code: 'off' } while the `composio` setting is
// off, { code: 'refused' } for a page or a proxy; 422 { code: 'no-key' } while no key is kept.
//
//   GET  /api/composio/agent/version   ComposioAgentVersionResponse: changes when the caller's apps do
//   GET  /api/composio/agent/tools     ComposioAgentToolsResponse
//   POST /api/composio/agent/call      ComposioAgentCallRequest → ComposioAgentCallResponse; a
//                                      refusal, a cap or Composio failing: { error, code } in words

/** A relayed tool: `app_read_<SLUG>` (marked read-only by Composio) or `app_write_<SLUG>`. */
export interface ComposioAgentTool {
  name: string;
  /** Composio's tool slug (GMAIL_FETCH_EMAILS). */
  slug: string;
  toolkit: string;
  readOnly: boolean;
  /** Composio's description, cut to a size. */
  description: string;
  /** Composio's input schema; a schema too large is given without its descriptions, else open. */
  inputSchema: Record<string, unknown>;
}

export interface ComposioAgentToolsResponse {
  /** The caller's scope and its configuration; `none` when no app reaches it. */
  version: string;
  tools: ComposioAgentTool[];
  /** Why the list is empty or old, in a sentence; null when it is fresh. */
  problem?: string | null;
}

export interface ComposioAgentVersionResponse {
  version: string;
}

export interface ComposioAgentCallRequest {
  name: string;
  arguments?: Record<string, unknown>;
}

export interface ComposioAgentCallResponse {
  /** The tool's MCP content as Composio answered it (cut to a size). */
  content: unknown[];
  /** The app or Composio said the call failed. */
  isError: boolean;
  /** The toolkit the tool belongs to (for the leading line). */
  toolkit: string;
}

export interface ComposioAgentRefusal {
  error: string;
  code: string;
}

// ------------------------------------------------------------ saved prompts
// The owner's own prompts, kept to put into any session's chat box (docs/chat.md, "Prepared and
// saved prompts"; src/core/saved-prompts.ts). On the terminal bridge, with its checks and the
// terminal token; a paired device may use every one of them (src/server/mac-only.ts):
//   GET    /api/hosted-sessions/chat/saved-prompts?project=<id>  → SavedPromptsResponse
//          (Everywhere's and that project's; without `project`, every one)
//   POST   /api/hosted-sessions/chat/saved-prompts               {name, text, scope} → SavedPromptResponse (201)
//   PATCH  /api/hosted-sessions/chat/saved-prompts/:id           {name?, text?, scope?} → SavedPromptResponse
//   DELETE /api/hosted-sessions/chat/saved-prompts/:id           → { ok: true }
//   POST   /api/hosted-sessions/chat/saved-prompts/:id/used      → SavedPromptResponse (counted once per use)

/** A saved prompt: its name and text (no attachments), where it is offered, how often used. */
export interface SavedPrompt {
  id: string;
  name: string;
  text: string;
  /** `global` (Everywhere: every session) or a project's id (that project's sessions). */
  scope: string;
  /** The project's name when `scope` is a project; null for Everywhere or a project gone. */
  projectName?: string | null;
  createdAt: number;
  updatedAt: number;
  /** How many times it was put into a box. */
  uses: number;
  /** When it was last put into a box (ms); null before the first time. */
  usedAt?: number | null;
}

export interface SavedPromptsResponse {
  prompts: SavedPrompt[];
}

export interface SavedPromptResponse {
  prompt: SavedPrompt;
}

/** A saved prompt made (POST): every field. */
export interface SavedPromptInput {
  name: string;
  text: string;
  scope: string;
}

/** A saved prompt changed (PATCH): any of its fields. */
export type SavedPromptPatch = Partial<SavedPromptInput>;

/** A page of the user guide in a list (docs/guide.md). Its id is its path: `remote/pair-a-device`. */
export interface GuidePageRef {
  id: string;
  title: string;
  summary: string;
}

/** GET /api/guide: every page, by section, in the guide's order. */
export interface GuideResponse {
  sections: { section: string; pages: GuidePageRef[] }[];
}

/** GET /api/guide/search?q=: the pages `vitrine guide` finds for the words, best first. */
export interface GuideSearchResponse {
  /** `heading`: the part of the page that matches best, or null. */
  hits: (GuidePageRef & { heading: string | null })[];
}

/** GET /api/guide/page?id=: one page whole, its text as Markdown; 404 for an id the guide lacks. */
export interface GuidePageResponse extends GuidePageRef {
  section: string;
  body: string;
}

// --------------------------------------------------- what follows the owner
// Read marks and drafts, kept by the server so that they are the same on the Mac and on the phone
// (docs/remote.md, "What follows you"; src/core/read-marks.ts, src/core/kept-drafts.ts). On the
// terminal bridge, with its checks and the terminal token; a paired device may use them all:
//   POST /api/hosted-sessions/read-marks          ReadMarksInput  → ReadMarksResponse
//        (the marks themselves come with GET /api/hosted-sessions, readMarks)
//   GET  /api/hosted-sessions/:id/chat/kept-draft                 → KeptDraftResponse
//   PUT  /api/hosted-sessions/:id/chat/kept-draft KeptDraftInput  → KeptDraftResponse
//        (`:id` is `master` for the Master page's box: MASTER_DRAFT, src/shared/kept-draft.ts)
// GET /api/events tells the other open pages, by events of their own beside `change`, which make no
// page ask its lists again: `read` (ReadMarksEvent) and `draft` (DraftEvent).

/** Up to when the owner looked at what, in ms by the server's clock; a later look wins. */
export interface ReadMarks {
  /** By hosted session id; a session never looked at since marks began has none. */
  sessions: Record<string, number>;
  /** When the marks began: nothing older is news. */
  since: number;
  /** When the home pane was last left or marked seen; null before the first time. */
  home: number | null;
}

/** Marks to keep (POST), by the sender's clock: `now` is what that clock says as it sends them. */
export interface ReadMarksInput {
  now: number;
  sessions?: Record<string, number>;
  home?: number;
  /** When a browser that kept marks of its own began to: sent up once with them. */
  since?: number;
}

/** The marks sent, as the server keeps them now (only the sessions sent, those it knows). */
export interface ReadMarksResponse {
  marks: ReadMarks;
}

/** The data of a `read` event: the marks that moved. */
export interface ReadMarksEvent {
  sessions: Record<string, number>;
  home: number | null;
}

/** A file attached in a chat's box, kept by the server (ChatAttachment) and not sent yet. */
export interface KeptDraftFile {
  path: string;
  name: string;
  original: string;
  bytes: number;
}

/** A prompt written and set aside in the box, to send later. */
export interface KeptPreparedPrompt {
  id: string;
  text: string;
  /** Files attached when it was set aside, still kept by the server. */
  files: KeptDraftFile[];
  /** When it was set aside (ms). */
  at: number;
}

/** What is written in a hosted session's chat, or the Master page's, and not sent, as the server keeps it. */
export interface KeptDraft {
  text: string;
  /** Where the caret was, within the text. */
  caret: number;
  files: KeptDraftFile[];
  /** The prepared prompts, in their order. */
  prepared: KeptPreparedPrompt[];
  /** The sessions picked with @ on the Master page (hosted ids); absent when there are none. */
  picks?: string[];
  /** The version of the text, its files and picks: when they last changed (ms); 0 for a box left empty. */
  textAt: number;
  /** The page that last changed the text (KeptDraftInput.page). */
  page: string;
}

export interface KeptDraftResponse {
  /** Null while nothing is written or set aside. */
  draft: KeptDraft | null;
}

/** What a page saves (PUT): the box (`text`, with its caret, files and picks), the prepared prompts, or both. */
export interface KeptDraftInput {
  /**
   * The page's own id, `<browser>-<page load>`: told back in the `draft` event and with the draft, so
   * that a page tells its own saves from another device's.
   */
  page: string;
  text?: string;
  caret?: number;
  files?: KeptDraftFile[];
  picks?: string[];
  prepared?: KeptPreparedPrompt[];
  /** The prepared prompts this page has had: a kept one it never had was set aside elsewhere, and stays. */
  known?: string[];
}

/** The data of a `draft` event: whose draft changed and by which page; never what it says. */
export interface DraftEvent {
  /** The hosted session, or `master`. */
  id: string;
  page: string;
}

/**
 * GET /api/desktop/status: what the desktop app asks before it opens its window, and again every
 * few seconds for its menu bar item (docs/desktop.md). All but the first two are left out by an
 * older server, and for a caller from outside: they hold what sessions ask.
 */
export interface DesktopStatusResponse {
  /** This Vitrine's version (package.json). */
  version: string;
  /** Whether the session daemon answers. */
  daemon: boolean;
  /** How many things wait on the owner: the number "Needs you" shows (src/shared/needs-you.ts). */
  count?: number;
  /** The sessions asking now, in To do's order: the newest wait first. */
  asking?: DesktopAsking[];
  /** The sessions at work: how many, and the latest active of them (at most 10). */
  working?: { total: number; sessions: DesktopWorking[] };
  /**
   * The sessions Vitrine runs that rest now, by `DesktopSession.id`: one the app saw at work that
   * is named here has finished its turn, and one named nowhere has ended.
   */
  resting?: string[];
  /** The shortcut for the needs-you panel (the setting panelShortcut); null for the app's own. */
  panelShortcut?: string | null;
  /**
   * The shortcut for quick capture, the owner's or the usual one. A server without that page leaves it
   * out: the app then has none.
   */
  captureShortcut?: string;
  /** The setting openAtLogin; an older server leaves it out: change nothing. */
  openAtLogin?: boolean;
  /** What the owner wants of the app's notifications; an older server leaves it out: send none. */
  notify?: DesktopNotify;
  /**
   * The notifications as the server makes them, for an app that said it shows these
   * (`POST /api/desktop/lease`, `notices`). Absent, it works out its own from what is above.
   */
  notices?: DesktopNotices;
  /** How many allowed requests of sessions wait to be done: the app then claims them, one by one. */
  work?: number;
  /**
   * Another word once the menu's saved actions are others (GET /api/desktop/actions), and nothing
   * more: every session can read this. Null for none.
   */
  saved?: string | null;
}

/**
 * What a system notification is about (src/core/notices.ts). `waiting` is a dialog that is neither a
 * question nor a permission; `again` is what nobody answered, told once more; `computer` is what
 * waits on a linked computer. Each but `test` is turned on and off by a group of
 * src/shared/notice-kinds.ts.
 */
export type NoticeKind =
  | 'question'
  | 'permission'
  | 'waiting'
  | 'finished'
  | 'again'
  | 'computer'
  | 'blocked'
  | 'limits'
  | 'routines'
  | 'reminders'
  | 'stopped'
  | 'teams'
  | 'messages'
  | 'vitrine'
  | 'test';

/** A button of a notification, where the way it is shown can have any. */
export interface NoticeAction {
  /** `reply` takes a text; `choice:<n>` is the question's option with that number, from 0. */
  id: 'allow' | 'deny' | 'reply' | `choice:${number}`;
  label: string;
}

/**
 * One system notification as every way shows it: the desktop app, a page in a browser and the
 * server's own. Made in one place (src/core/notices.ts); each way leaves out what it cannot show.
 */
export interface SystemNotice {
  /** One for each thing that happened. */
  id: string;
  kind: NoticeKind;
  /** The session's title as the lists show it; without a session, what happened. */
  title: string;
  /** What kind it is, in a few words, and the project. */
  subtitle: string;
  /** Empty when the owner wants only the title and the kind. */
  body: string;
  /** The session's icon on its colour, a path of this server; null for Vitrine's own. */
  picture: string | null;
  /** Those of one group stack: a session's. */
  group: string;
  /** A newer one with the same word takes the older one's place: the group's, of one kind. */
  replaces: string;
  /** A session stands still until it is answered. */
  urgent: boolean;
  sound: boolean;
  /** Where a click goes, a path of this server. */
  to: string;
  actions: NoticeAction[];
  /**
   * The name of the request and of the words it shows, on one with buttons: a press says it, and
   * answers nothing when something else is asked by then.
   */
  shows?: string;
  at: number;
}

/** The stream's `notice` event (GET /api/events): one that a page may claim and show. */
export interface NoticeOffer {
  id: string;
}

/**
 * The stream's `phone-notice` event (GET /api/events): one that the iPhone app around a paired
 * device's page may show; `over`: what it asked is answered, so the app takes it back.
 */
export interface PhoneNoticeOffer {
  id: string;
  over?: true;
}

/**
 * POST /api/notices/:id/claim: the page that asks shows it; 404 when another way has. The same of
 * GET /api/phone-notices/:id, which takes it from nobody; 404 once it is over.
 */
export interface NoticeClaimResponse {
  notice: SystemNotice;
}

/** POST /api/notices/test: which way showed it, or why none did. */
export interface NoticeTestResponse {
  way: 'app' | 'page' | 'fallback' | 'off' | 'nothing-here';
}

/** What the desktop app shows of them (GET /api/desktop/status, to the app alone). */
export interface DesktopNotices {
  /** Those for the app to show, each once, the oldest first. */
  show: SystemNotice[];
  /**
   * The ids of all that still wait for an answer: one of these kinds that the app shows and that is
   * not here is over. Null while the server does not know yet, just after it started.
   */
  open: string[] | null;
}

/** The settings behind the desktop app's notifications. */
export interface DesktopNotify {
  /** Both switches are on: the system notifications', and the app's sending them. */
  on: boolean;
  /** Allow and Deny may stand on one. */
  answers: boolean;
  /** A notification names the session alone. */
  hide: boolean;
}

/** A session in the desktop app's menu. */
export interface DesktopSession {
  /** The Claude session's id; the hosted session's own while Claude has not started there. */
  id: string;
  /** The hosted session (Sessions page) that runs it; null when Vitrine does not run it. */
  hostedId: string | null;
  project: string | null;
  title: string;
}

/** A session at work. */
export interface DesktopWorking extends DesktopSession {
  /** Since when it works; null when unknown. */
  since?: number | null;
}

/** The held permission request, question or plan of a session that asks. */
export interface DesktopRequest {
  id: string;
  kind: ChatRequest['kind'];
  tool: string;
  /**
   * All that is asked, when a notification may offer Allow and Deny: the whole command,
   * address or file to read, on one line of at most 120 characters. Null: it is answered on its
   * page only (`wholeOf` in src/core/desktop.ts).
   */
  whole: string | null;
}

/**
 * POST /api/desktop/lease, every 30 seconds while the app runs: whether it sends the system
 * notifications. Said true, the session daemon sends none for the next 75 seconds. Said at all, the
 * app counts as open that long, unless it is `closing`. Answers 204.
 */
export interface DesktopLeaseRequest {
  notifying: boolean;
  closing?: boolean;
}

/**
 * POST /api/desktop/answer: the button pressed on a notification. `whole` is what the notification
 * showed; 409 when that is no longer what is asked. Answers ChatAnswerResponse.
 */
export interface DesktopAnswerRequest {
  /** `DesktopRequest.id`. */
  request: string;
  answer: 'allow' | 'deny';
  whole: string;
}

/**
 * GET /api/desktop/sessions/:id/folder, by a hosted session's id or a Claude session's: what the
 * desktop app opens at the person's press. It takes the app's nonce and answers with a proof
 * (src/server/desktop-key.ts), without which the app opens nothing.
 */
export interface DesktopFolderResponse {
  folder: string;
  /** The settings `editorProgram` and `terminalProgram`. */
  editor: string;
  terminal: string;
}

/**
 * GET /api/desktop/login, with a proof as the folder: asked when the status says otherwise than what
 * the app finds, before it writes its entry for the login or takes it away.
 */
export interface DesktopLoginResponse {
  open: boolean;
}

/**
 * GET /api/desktop/actions, with a proof as the folder: the owner's saved actions the menu bar item
 * lists, asked for when the status has another `saved` than before. No session reads it.
 */
export interface DesktopActionsResponse {
  actions: DesktopAction[];
}

export interface DesktopAction {
  id: string;
  name: string;
  /** It has inputs: a page asks for them before it runs. */
  asks: boolean;
  /** Why its last run failed, in one short line; null when it did not. */
  failed: string | null;
}

export interface DesktopAsking extends DesktopSession {
  kind: NeedsKind;
  /** The request Vitrine holds for it; absent when it holds none (asked in a terminal elsewhere). */
  request?: DesktopRequest;
  /** What it asks, in one line of at most 80 characters. */
  text: string;
  /** Since when it waits; null when unknown. */
  since: number | null;
}

// ------------------------------------------------------------ linked computers (docs/computers.md)

/**
 * What a linked computer may do on the one it calls, set there (src/server/computer-may.ts):
 *
 *   look   titles, states and what waits
 *   work   read, prompt, answer, stop and wake its sessions, and use their terminals: close to a shell
 *   host   start sessions and routines there, too
 */
export type ComputerLevel = 'look' | 'work' | 'host';

/** A computer as it tells the computers linked with it about itself. */
export interface Computer {
  /** Its own id, made once (src/core/computer.ts); two computers may share a name. */
  id: string;
  name: string;
  /** The person's own, or a server (MachineKind). */
  kind: MachineKind;
  /** Where the others reach it: its remote access's address; null while that is off. */
  url: string | null;
  /** Its Vitrine's version. */
  vitrine: string;
  /** The version of what is said on the link; its messages only grow. */
  link: 1;
}

/** One request that crossed the link; the reads of one visit are one. */
export interface ComputerAction {
  at: number;
  /** `in`: the other computer asked this one; `out`: this one asked it. */
  direction: 'in' | 'out';
  method: string;
  path: string;
  /** The session it was about, on the computer that was asked. */
  sessionId: string | null;
  /** The answer's status; null when none came. */
  status: number | null;
}

/** An act on a session here that a linked computer asked for: "from <computer>" in its Activity. */
export interface ComputerActRecord {
  id: string;
  at: number;
  /** The computer's name, as it last gave it. */
  computer: string;
  method: string;
  path: string;
  /** The answer's status; null when none was given. */
  status: number | null;
}

// On the link, `Authorization: Vitrine-Computer <the caller's id>.<its key>` (src/server/link/):
//
//   POST /api/link/pair     LinkPairRequest -> LinkPairResponse; the code instead of a key
//   GET  /api/link/board    -> LinkBoard (ETag, gzip); the header X-Vitrine-Level says what the
//                           caller may do there
//   GET  /api/link/mine     -> LinkMine (ETag, gzip): what waits for the person on that computer; at
//                           `look` the numbers alone
//   GET  /api/link/events   server-sent: `change` (LinkChange) when the board should be asked again,
//                           `ping` ({}) every 15 s; 35 s of silence: it cannot be reached. With
//                           `?quiet=1`, for a computer with no page open: `waits` (LinkWaits) alone,
//                           when what waits changed, and `ping` every 30 s
//                           `shared` (LinkShared) on both: that computer has further shared rows, for
//                           one that may work there
//                           `tells` (LinkTells) on both, with each `ping` while it is so: the person is
//                           at that computer and is told there what begins to wait on this one
//   GET  /api/link/presence -> LinkPresence: whether the person is at that computer, one word
//   POST /api/link/shared   LinkSharedRequest -> LinkSharedResponse: the person's arrangements, both
//                           ways in one exchange; from `work` on, on both computers
//   POST /api/link/key      -> LinkKeyResponse: a new key in place of the one it is asked with, which
//                           stands until the new one is used, and ten minutes more; 409 for one
//                           that is not in use, or is less than 5 days
//   POST /api/link/forget   -> { ok: true }: the caller ended the link
//
// A field another version does not know is ignored; none is ever renamed or removed.

export interface LinkPairRequest {
  /** The code the called computer shows. */
  code: string;
  /** The computer that asks. */
  computer: Computer;
  /** The key the called computer may call this one with; null when it cannot be reached. */
  keyForYou: string | null;
}

export interface LinkPairResponse {
  /** The computer that was called. */
  computer: Computer;
  /** The key the caller calls it with from now on; said once. */
  key: string;
  level: ComputerLevel;
  /** It reached the caller at its address with `keyForYou`, and keeps that key. */
  twoWay: boolean;
}

export interface LinkKeyResponse {
  /** The key the caller calls it with from now on; said once. */
  key: string;
}

export interface LinkBoard {
  computer: Computer;
  /** That computer's clock as it answered. */
  now: number;
  /** Whether its session daemon runs. */
  daemon: boolean;
  /** The latest first (src/server/link/board.ts says which). */
  sessions: LinkedSession[];
}

/** A session as a linked computer is told of it: a name, a place, a state and what waits. */
export interface LinkedSession {
  /** Its own on that computer: `h:` and the hosted session's id, or `s:` and the Claude session's. */
  key: string;
  /** The hosted session (Sessions page) that runs it; null when Vitrine does not run it. */
  hostedId: string | null;
  /** The Claude session's id; null while Claude has not started. */
  sessionId: string | null;
  title: string;
  /** The project's name there. */
  project: string | null;
  /** The project's remote, `github.com/owner/repo`: the same on every computer. */
  remote: string | null;
  branch: string | null;
  ticket: string | null;
  /**
   * `running`, `sleeping` or `exited` as Vitrine runs it (HostedState); `elsewhere`: it runs there
   * outside Vitrine; `ended`. A later version may send another word.
   */
  state: string;
  /** Claude's own status (SessionStatus), while known. */
  status: string | null;
  waitingFor: string | null;
  /** Something of it waits for the person: a dialog, a question, an action item, a check. */
  needsYou: boolean;
  statusAt: number | null;
  updatedAt: number;
  /** When its prompt cache expires. */
  cacheUntil: number | null;
  /** It is long-living. Absent: short-living, or an older Vitrine there. */
  long?: true;
  /** Its page on that computer: `/sessions/<id>` or `/s/<id>`. */
  path: string;
}

/** `change` on the link: the sessions concerned, null for anything. */
export interface LinkChange {
  at: number;
  sessions: string[] | null;
}

/** Whether the person is at the computer that is asked, and nothing of when or how it is known. */
export interface LinkPresence {
  word: PresenceWord;
  /**
   * That computer held its own notifications back just now, since the one that asks said that it
   * tells the person (`tells`): what began to wait there is that one's to tell. Left out: it did not.
   */
  quiet?: boolean;
}

/** `tells` on the link: whether the person is told there what begins to wait on this computer. */
export interface LinkTells {
  on: boolean;
}

/** `shared` on the link. */
export interface LinkShared {
  /** The place of the last of that computer's shared rows. */
  to: number;
}

/**
 * One of the person's arrangements, the same on every linked computer (src/core/shared-rows.ts).
 * The later write wins: by `at`, then `n`, then `by`.
 */
export interface SharedRow {
  /** `setting`, `prompt`, `group` or `mark`. */
  kind: string;
  key: string;
  /** Null once it is gone. */
  value: unknown;
  gone?: true;
  at: number;
  n: number;
  /** The computer that wrote it, by its id. */
  by: string;
}

export interface LinkSharedRequest {
  /** How far the caller has the rows of the computer it asks. */
  have: number;
  /** The caller's own past one place and up to another. */
  from: number;
  to: number;
  rows: SharedRow[];
}

export interface LinkSharedResponse {
  /** How far the computer that was asked has the caller's rows, these included. */
  have: number;
  /** How many of them were later than its own. */
  took: number;
  /** Its own past the caller's `have`, up to `to`; `more`: further ones follow. */
  to: number;
  more: boolean;
  rows: SharedRow[];
}

/** `waits` on a quiet line: what waits there is another list than it was; `mine` has it. */
export interface LinkWaits {
  at: number;
}

/** How much waits for the person on a computer: all that one at `look` is told. */
export interface MineCounts {
  /** The number "Needs you" shows there (src/shared/needs-you.ts). */
  needs: number;
  /** Sessions that ask right now: Claude Code's own dialogs. */
  asking: number;
  /** Open questions. */
  questions: number;
  /** Open action items. */
  actions: number;
  /** Reminders that came due and are not done. */
  reminders: number;
  /** Unread in the Inbox. */
  unread: number;
}

/** To do's open view as a linked computer is sent it, as `GET /api/todo` answers there. */
export type MineTodo = Required<
  Pick<TodoResponse, 'items' | 'waiting' | 'waitingGone' | 'dialogs' | 'reminders'>
> &
  Pick<TodoResponse, 'expiryDays' | 'retentionDays'> & {
    /**
     * How often what still waits was told there, by `q:<record>` or `d:<session>`, for what was told
     * more than once (docs/inbox.md, "Told again"). Absent from an older computer.
     */
    told?: Record<string, number>;
  };

/** What waits for the person on the computer that is asked. */
export interface LinkMine {
  computer: Pick<Computer, 'id' | 'name'>;
  /** That computer's clock as it answered. */
  now: number;
  counts: MineCounts;
  /** Null for a computer that may only look. */
  todo: MineTodo | null;
  /** The unread notifications, newest first; null for a computer that may only look. */
  inbox: InboxNotification[] | null;
}

// For this computer's own page (src/server/computer-routes.ts), on the terminal bridge:
//
//   GET  /api/computers              -> ComputersResponse; asked again on `only: ['computers']`
//   GET  /api/computers/mine         -> ComputersMineResponse; asked again on the same
//   POST /api/computers/code         ComputerCodeRequest -> ComputerCodeResponse: a code by which
//                                    another one links
//   POST /api/computers              ComputerLinkRequest -> ComputerLinkResponse
//   POST /api/computers/:id/level    ComputerLevelRequest -> ComputersResponse; a paired device may
//                                    give less, never more
//   POST /api/computers/:id/revoke   -> ComputerRevokeResponse; a paired device may, too

// What a page here asks of a linked computer, by that computer's own route (src/server/link/door.ts):
//
//   GET|POST|PUT|PATCH|DELETE /api/at/<computer's id>/<path there>, as in
//   /api/at/<id>/api/sessions/<session> or /api/at/<id>/files/<key>
//
// The answer is the route's own, its status too, an event stream as it comes; or AtFailure. Each
// write has a one-time id, `X-Vitrine-Once` (8 to 128 of A-Z a-z 0-9 - _): the same request again
// under the same id, within ten minutes, is not done again and gets the first answer.

/**
 * When no route of the other computer answered.
 *
 * unlinked  404  no such linked computer
 * inward    409  this computer has no way to it
 * refused   409  it lets this computer in no more
 * level     409  what this computer may do there does not reach that
 * never     409  no computer has that done on another
 * away      502  it cannot be reached; nothing arrived
 * unknown   502  a write was sent and no answer came: it may have arrived. The same request under
 *                `once` finds out, and does not do it twice
 */
export interface AtFailure {
  /** In words, for the page. */
  error: string;
  at: {
    computer: string;
    why: 'unlinked' | 'inward' | 'refused' | 'level' | 'never' | 'away' | 'unknown';
    /** A write's one-time id, the page's or one made for it; null for a read. */
    once: string | null;
  };
}

/**
 * live        its rows are as it has them now
 * connecting  being asked for the first time since a page was opened
 * away        it cannot be reached: its rows are those of `seenAt`
 * refused     it answers and does not let this computer in: `why`
 * inward      it sees this computer, which cannot reach it: no rows
 */
export type LinkedComputerState = 'live' | 'connecting' | 'away' | 'refused' | 'inward';

// Moving a session to a linked computer (docs/computers.md, "Moving a session").

export interface SessionMoveLine {
  /** A word for the code: what it is about. */
  what: string;
  /** A sentence for the person, to show as it is. */
  text: string;
}

export interface SessionMoveFile {
  path: string;
  bytes: number;
  files: number;
  /** Counting stopped here: it is larger. */
  more?: boolean;
}

/** What a move would do; nothing is done by asking. */
export interface SessionMovePlan {
  computer: { id: string; name: string };
  /** The folder it would have there; null when that computer did not say. */
  folder: string | null;
  /** Any of these, and it cannot be moved. */
  inTheWay: SessionMoveLine[];
  /** What may stop it at the start there; it is then taken back. */
  doubts: SessionMoveLine[];
  goes: SessionMoveLine[];
  stays: SessionMoveLine[];
  lost: SessionMoveLine[];
  /** Files with a box each, off: `.env` and its like. The ticked ones are `take`. */
  offered: SessionMoveFile[];
  /** Routines that go on in this session: they are paused as it leaves. */
  asked: { id: string; name: string }[];
  /** The conversation is large: offer to compact it first. */
  compactFirst: boolean;
  /** What is sent, at most. */
  bytes: number;
}

/** A move under way, or how the last one ended. */
export interface SessionMove {
  id: string;
  sessionId: string;
  /** The other computer. */
  computer: { id: string; name: string };
  direction: 'out' | 'in';
  /**
   * going: on its way; undoing: being taken back; undone: it is here as before; over: it is there;
   * kept: kept here though the other computer did not say whether it had arrived.
   */
  state: 'going' | 'undoing' | 'undone' | 'over' | 'kept';
  /** 1 stop, 2 to 4 pack, 5 send, 6 unpack there, 7 start there, 8 switch, 9 tidy. */
  step: number;
  /** "Moving to office-server: sending 12 MB of 40 MB", for the session's row. */
  words: string;
  /** Why it waits, or why it was taken back; null while there is nothing to say. */
  why: string | null;
  /** trust: Claude Code asks there whether the folder is trusted; the person answers it there. */
  waits: 'trust' | null;
  sent: { done: number; all: number } | null;
  startedAt: number;
  canCancel: boolean;
  /** Offer "Keep it here": the other computer does not say whether it arrived. */
  canKeepHere: boolean;
  /** Files an undo did not delete, because they hold something that is nowhere else. */
  kept: string[];
}

/** The way to a session that has moved to another computer. */
export interface SessionMoved {
  sessionId: string;
  computer: { id: string; name: string };
  movedAt: number;
  /** "Moved to office-server on 3 January". */
  words: string;
  /** Its page there; null when the computers are no longer linked, or this one has no address. */
  url: string | null;
}

/** GET /api/sessions/:id/move */
export interface SessionMoveResponse {
  /** The move under way, else the last one; null when it never moved from here or to here. */
  move: SessionMove | null;
  moved: SessionMoved | null;
  /** With `?to=<computer>`; else null. */
  plan: SessionMovePlan | null;
}

/** POST /api/sessions/:id/move */
export interface SessionMoveRequest {
  /** The linked computer's id. */
  computer: string;
  /** now: when its turn ends; wrap-up: it is asked to finish what it is at first. */
  when?: 'now' | 'wrap-up';
  /** The folder to make there; else the one the plan named. */
  folder?: string;
  /** Files of the plan's `offered` that go along; from this computer's own page alone. */
  take?: string[];
}

/** Why a move did not begin (409): what is in the way, when it is that. */
export interface SessionMoveRefusal {
  error: string;
  plan?: SessionMovePlan;
}

/** What every route of a session that has moved answers here: 410. */
export interface SessionMovedAnswer {
  error: string;
  moved: SessionMoved;
}

export interface LinkedComputer {
  id: string;
  name: string;
  kind: MachineKind;
  /** Its address: a row opens at `url` + `path`, in a new tab. Null when it cannot be reached. */
  url: string | null;
  /** What it may do on this computer. */
  level: ComputerLevel;
  /**
   * What this computer may do there, as that one last said on an open line; null (or absent, an
   * older server) while it has not. Its own page changes it.
   */
  levelThere?: ComputerLevel | null;
  /** It may ask this computer too: it sees the sessions here. */
  callsHere: boolean;
  pairedAt: number;
  /** When it last asked this computer; null when it never did. */
  lastSeenAt: number | null;
  /** Until when it is let in here unless it asks again (30 days); null when it is not. */
  keyUntil: number | null;
  state: LinkedComputerState;
  /** `away`, `refused`, `connecting`: until when its rows were right, null when never; else null. */
  seenAt: number | null;
  /** Why it is refused or cannot be reached, in a sentence, when there is more to say. */
  why: string | null;
  /** Its session daemon runs, as last heard. */
  daemon: boolean;
  /** The latest first; the last ones heard while it is away. */
  sessions: LinkedSession[];
  /** The last 20 requests on the link, newest first; empty for a paired device. */
  actions: ComputerAction[];
}

export interface ComputersResponse {
  /** This computer: its id once it was linked, and its address while another one can reach it. */
  self: { id: string | null; name: string; url: string | null };
  /** The last code made here, never the code itself; null when none. */
  code: RemoteCodeState | null;
  /** The first linked first. */
  computers: LinkedComputer[];
  now: number;
}

/** An entry of a linked computer's lists, with the computer it lives on. */
export type OnComputer<T> = T & {
  /** That computer's id: what is done to the entry goes to `/api/at/<id>/...`. */
  computer: string;
};

/** `MineTodo` as this computer's page gets it: each entry says which computer it is on. */
export interface ComputerTodo {
  items: OnComputer<TodoItem>[];
  waiting: OnComputer<TodoItem>[];
  waitingGone: OnComputer<TodoItem>[];
  dialogs: OnComputer<TodoDialog>[];
  reminders: OnComputer<ReminderEntry>[];
  expiryDays: number;
  retentionDays: number;
}

/** What waits for the person on one linked computer, as last heard. */
export interface ComputerMine {
  id: string;
  name: string;
  kind: MachineKind;
  /** Its address, as in `LinkedComputer`. */
  url: string | null;
  state: LinkedComputerState;
  /** `state` is not `live`: until when this was right, null when never; else null. */
  seenAt: number | null;
  /** Why it is refused or cannot be reached, when there is more to say. */
  why: string | null;
  /** What this computer may do there, while known: an act needs `work`. */
  levelThere: ComputerLevel | null;
  /** That computer's clock less this one's (ms), as it last answered: its times are by its own. */
  ahead: number;
  /** Null: it has not said, or its Vitrine is too old to. */
  counts: MineCounts | null;
  /** Null as well while this computer may only look there. */
  todo: ComputerTodo | null;
  inbox: OnComputer<InboxNotification>[] | null;
}

/** What waits on every linked computer; this one's own is where it always was. */
export interface ComputersMineResponse {
  /** The first linked first. */
  computers: ComputerMine[];
  now: number;
}

/** What the computer that links by the code may do here; none: `look`. */
export interface ComputerCodeRequest {
  level?: ComputerLevel;
}

export interface ComputerLevelRequest {
  level: ComputerLevel;
}

export interface ComputerCodeResponse {
  /** Eight characters without look-alikes; shown as two groups of four. */
  code: string;
  expiresAt: number;
  /** What a computer that links by it may do here. */
  level: ComputerLevel;
  /** The address to type on the other computer. */
  url: string | null;
  now: number;
}

export interface ComputerLinkRequest {
  /** The other computer's address, with or without `https://`. */
  url: string;
  /** The code it shows, in any case, with or without spaces. */
  code: string;
}

/** 400, 429 or 502 with `{ error }`, in words for the page, when linking did not go through. */
export interface ComputerLinkResponse extends ComputersResponse {
  /** The computer linked now. */
  id: string;
  /** It sees the sessions here too; false: it cannot reach this computer. */
  twoWay: boolean;
}

export interface ComputerRevokeResponse extends ComputersResponse {
  /** The other computer knows. False: it could not be told, and is to be ended there too. */
  told: boolean;
}

// ------------------------------------------- what a session asks the desktop app to do

/**
 * The named actions a session may ask for (docs/desktop.md, "What a session may ask for"); `run`: one
 * the owner saved and marked for sessions ("Saved actions"); `propose`: that they save one it wrote,
 * which runs nothing.
 */
export type SystemAction = 'open-url' | 'open-folder' | 'show-file' | 'run' | 'propose';
export type SystemPlace = 'editor' | 'terminal' | 'files';
/** `allowed`: by the owner or a rule; `refused`: by Vitrine, before anyone was asked. */
export type SystemState = 'waiting' | 'allowed' | 'denied' | 'lapsed' | 'refused' | 'cancelled';
/** How far a yes reaches: this once, the session, or every session of its project. */
export type SystemReach = 'once' | 'session' | 'project';
export type SystemOutcome = 'done' | 'failed' | 'not-here';

/** One request of a session. */
export interface SystemRequest {
  id: string;
  /** The Claude session that asked. */
  sessionId: string;
  /** Its project as it asked; null: it cannot be allowed for one. */
  projectId: string | null;
  action: SystemAction;
  /** Null for an address and a saved action. */
  place: SystemPlace | null;
  /**
   * The whole address, or the file's path from the session's folder; '' for the folder itself. For a
   * saved action its name and values as JSON, and for a proposal the whole action
   * (`askedProposal`), both of which `systemTarget` puts in words.
   */
  target: string;
  /** The session's folder; '' for an address and a saved action. */
  folder: string;
  /**
   * What remembering it would fix: an address's host and port, a saved action in its present text,
   * else the place.
   */
  fixed: string;
  /** The session's own line; never Vitrine's word. */
  why: string;
  state: SystemState;
  /** A rule covers it: it waits only because the session had something opened just now. */
  ready: boolean;
  decidedBy: 'owner' | 'rule' | 'vitrine' | null;
  reach: SystemReach | null;
  /** Null until the app said what came of it. */
  outcome: SystemOutcome | null;
  /** Why it was refused or failed. */
  say: string | null;
  createdAt: number;
  decidedAt: number | null;
  endedAt: number | null;
  /** When it lapses if nobody decides. */
  lapsesAt: number;
}

/** A request as the owner's pages list it. */
export interface SystemAsk extends SystemRequest {
  session: DesktopSession;
  /** The saved action asked for is a script that runs shell commands. */
  shell?: boolean;
}

/** GET /api/system/requests: those that wait, oldest first, and the newest that no longer do. */
export interface SystemRequestsResponse {
  waiting: SystemAsk[];
  /** Newest first, at most 100; of one session with `?session=`. */
  record: SystemAsk[];
  /** Whether the desktop app runs now: without it what is allowed waits. */
  appOpen: boolean;
}

/** POST /api/system/requests/:id/answer. */
export interface SystemAnswerRequest {
  allow: boolean;
  /** With `allow`; once when left out. */
  remember?: SystemReach;
}

export interface SystemAnswerResponse {
  request: SystemRequest;
}

/** A line of the allow list. */
export interface SystemRule {
  id: string;
  action: SystemAction;
  fixed: string;
  /** Who it is for: one session, or every session of a project. */
  reach: 'session' | 'project';
  /** The session's title or the project's name; null when Vitrine no longer has it. */
  name: string | null;
  /** The saved action's name, for `run`; null when it is gone. */
  runs?: string | null;
  sessionId: string | null;
  /** The checkout its sessions started in: it holds for no other, of the same project either. */
  root: string;
  createdAt: number;
  usedAt: number | null;
  uses: number;
  /** When it goes by itself if it is not used before. */
  expiresAt: number;
}

/** GET /api/system/rules. */
export interface SystemRulesResponse {
  rules: SystemRule[];
}

/** POST /api/system/agent/request, by `vitrine system`. */
export interface SystemAgentRequest {
  action: SystemAction;
  place?: SystemPlace;
  /** For `run`: the saved action's name; for `propose`: the one it would have. */
  target?: string;
  /** For `propose`: what would run. */
  kind?: SavedKind;
  text?: string;
  args?: SavedArg[];
  /** For `run`: its inputs by name. */
  values?: Record<string, string>;
  why?: string;
}

/** What the agent's routes answer: its own request, and what to know while it waits. */
export interface SystemAgentResponse {
  request: SystemRequest;
  /** "The desktop app is not open." and the like. */
  note?: string | null;
  /** What a saved action answered, whole; kept a few minutes only. */
  output?: string | null;
}

/** All a session is told of a saved action marked for sessions: never its kind or its text. */
export type OfferedAction = Pick<SavedAction, 'name' | 'args'>;

export interface SystemAgentListResponse {
  requests: SystemRequest[];
  /** The saved actions a session may ask for. */
  actions?: OfferedAction[];
}

// ------------------------------------------------------ the owner's saved actions

/** What a saved action is (docs/desktop.md, "Saved actions"; src/core/saved-actions.ts). */
export type SavedKind = 'applescript' | 'jxa' | 'shortcut' | 'dbus' | 'command';
/** `path`: a file or a folder by its whole path; `file-url`: the same, handed on as a file:// address. */
export type SavedArgType = 'text' | 'number' | 'yes-no' | 'path' | 'file-url';
export interface SavedArg {
  name: string;
  type: SavedArgType;
}

/** A saved action as it is written. */
export interface SavedDraft {
  name: string;
  kind: SavedKind;
  /** The owner's own line on what it does. */
  about: string;
  /** The script; the Shortcut's name; or the D-Bus call or the command, one word to a line. */
  text: string;
  /** Its inputs, in the order it gets them. */
  args: SavedArg[];
  /** Sessions may ask for it by its name. */
  sessions: boolean;
  /** One a session may have run without a question also runs while the owner is away. */
  whileAway: boolean;
}

export interface SavedAction extends SavedDraft {
  id: string;
  /** SHA-256 of what runs: what a session was allowed holds for this text alone. */
  hash: string;
  createdAt: number;
  updatedAt: number;
  /** When it last ran and how that ended; null before the first time. */
  lastRun: { at: number; outcome: SystemOutcome; say: string | null } | null;
}

/** GET /api/system/actions. */
export interface SavedActionsResponse {
  /** By name. */
  actions: SavedAction[];
  /** The kinds that run on this computer. */
  kinds: SavedKind[];
  /** Why none can be run now, in one sentence; null when they can. */
  note: string | null;
}

/** POST /api/system/actions and PUT /api/system/actions/:id. */
export interface SavedActionResponse {
  action: SavedAction;
}

/** POST /api/system/actions/:id/run. */
export interface SavedRunRequest {
  values: Record<string, string>;
}

/** POST /api/system/actions/test: a text not saved yet, with made-up values for what is left out. */
export interface SavedTestRequest extends Pick<SavedDraft, 'kind' | 'text' | 'args'> {
  values?: Record<string, string>;
}

/** One run the owner started; the server forgets it after a few minutes. */
export interface SavedRun {
  id: string;
  /** Null until it is over. */
  outcome: SystemOutcome | null;
  /** Why it failed. */
  say: string | null;
  /** What it answered. */
  output: string | null;
}

/** What the two POSTs answer, and GET /api/system/runs/:id. */
export interface SavedRunResponse {
  run: SavedRun;
}

/** A saved action to run, as the desktop app gets it: every value apart from the text. */
export interface SavedWork {
  kind: SavedKind;
  text: string;
  args: { name: string; type: SavedArgType; value: string }[];
  /** A session asked for it, and not the owner. */
  session: boolean;
}

/** What the desktop app does next, in the words of its own enum (desktop/src-tauri/src/system/work.rs). */
export type DesktopWork = { id: string } & (
  | { action: 'open-url'; address: string }
  | ({ action: 'open-folder'; place: SystemPlace } & DesktopFolderResponse)
  | ({ action: 'show-file'; place: 'editor' | 'files'; file: string } & DesktopFolderResponse)
  | ({ action: 'run' } & SavedWork)
);

/**
 * POST /api/desktop/work/claim, with a proof as the folder: the oldest allowed request, which is
 * handed out once and never again; null for none.
 */
export interface DesktopWorkResponse {
  work: DesktopWork | null;
}

/** POST /api/desktop/work/:id/outcome. Answers 204. */
export interface DesktopOutcomeRequest {
  outcome: SystemOutcome;
  say?: string;
  /** What a saved action answered. */
  output?: string;
}

// ------------------------------------------------------------------ long-living sessions
// docs/long-living.md. The routes take a Claude session's id or a hosted record's, under
// /api/sessions/:id/long, and are the owner's: a session has `vitrine charter` and `vitrine lesson`.

/** Whether a session is long-living. `normal` keeps its memory and gives none of it back. */
export type LongMode = 'long' | 'normal';

/**
 * How a long-living session goes on by itself. going: it works, or is about to go on; waiting: it
 * goes on once something is over (a limit, quiet hours) or nothing is left; paused: its owner paused
 * it; stopped: Vitrine stopped it and said why in the Inbox.
 */
export type LongWord = 'going' | 'waiting' | 'paused' | 'stopped';

/** What a long-living session's card and menu say of it. */
export interface LongMark {
  mode: 'long';
  // Optional: older servers do not send them, nor is there one before the clock first looked.
  state?: LongWord | null;
  /** Why it waits or stopped (KeepWhy and StopWhy in src/shared/long-keep.ts). */
  why?: string | null;
  /** The step that comes next, in the session's words. */
  next?: string | null;
}

/**
 * What a long-living session may do with nobody there, each off until the owner ticks it: merge a
 * pull request; deploy or publish a release; force-push; delete a branch, or files outside its
 * folder; write to people.
 */
export type LongMay = 'merge' | 'deploy' | 'force-push' | 'delete' | 'people';

/** open: still to do; doing: started; done and dropped: closed. */
export type LongItemState = 'open' | 'doing' | 'done' | 'dropped';

/** One step a long-living session has left. */
export interface LongItem {
  id: string;
  /** Its short name in the session: n4. */
  ref: string;
  text: string;
  state: LongItemState;
  by: LongAuthor;
  /**
   * What it waits for: a question or action item (q3, a2), or a teammate's task (`team:` and the start
   * of its id); and the time it waits for.
   */
  waits: string | null;
  until: number | null;
  /** What holds it back now: the owner, a teammate's task, a time, or nothing. */
  held: 'owner' | 'team' | 'time' | null;
  proof: string | null;
  why: string | null;
  createdAt: number;
  closedAt: number | null;
}

/** How a long-living session goes on by itself, as its page shows it. */
export interface LongKeeping {
  state: LongWord | null;
  why: string | null;
  since: number | null;
  /** All long-living sessions are paused (the setting longPaused). */
  pausedAll: boolean;
  /** What is left, in order; then the last ones closed, newest first. */
  next: LongItem[];
  closed: LongItem[];
  today: {
    nudges: number;
    nudgesMax: number;
    /** List price of the turns its owner did not start. */
    spentUsd: number;
    dayUsd: number;
  };
  bounds: {
    /** Its own budget a day; null: the setting longDayUsd. */
    dayUsd: number | null;
    may: LongMay[];
    /** The project's own commands that deploy, as they begin: `make deploy`. */
    deploy: string[];
    /** May go on with nobody watching though its permissions ask for nothing. */
    unwatched: boolean;
  };
  /** Its permission mode asks for nothing (Bypass permissions, Don't ask) and `unwatched` is not ticked. */
  needsTick: boolean;
  /** Claude Code calls the guard that holds the ticks; false: `vitrine hooks install` adds it. */
  guarded: boolean;
}

/**
 * A part of the charter: what the session is for, the owner's words (one text a sentence), its
 * bounds, and what to do when nothing is left.
 */
export type LongCharterPart = 'purpose' | 'words' | 'bounds' | 'idle';

/** Who wrote a text or a lesson. */
/** vitrine: counted again by itself, since what a lesson speaks of was recorded again. */
export type LongAuthor = 'owner' | 'session' | 'vitrine';

/** A text of the charter. */
export interface LongText {
  id: string;
  part: LongCharterPart;
  text: string;
  by: LongAuthor;
  /** proposed: the session's, waiting for the owner's Keep or Drop. */
  state: 'kept' | 'proposed';
  /** When the owner said it, for their words. */
  saidAt: number | null;
  at: number;
}

/** candidate: waits for the owner. merged: another lesson says it now. */
export type LongLessonState = 'kept' | 'candidate' | 'dropped' | 'merged';

export interface LongLesson {
  id: string;
  /** Its short name in the session: l4. */
  ref: string;
  state: LongLessonState;
  rule: string;
  happened: string;
  /** When it applies (lessonMoment in src/shared/long.ts); null: always. */
  when: string | null;
  /** What shows that it happened: a record (v3), a commit or a pull request. */
  proof: string[];
  /** How often it was seen. */
  count: number;
  pinned: boolean;
  /** Seen twice or more: loaded before the others. */
  hard: boolean;
  by: LongAuthor;
  /** It comes back to the session; false: listed only (no room, or its moment stopped coming). */
  loaded: boolean;
  /** Its moment stopped coming, so it is no longer loaded. */
  faded: boolean;
  /** Why it was dropped, or the lesson that took its place. */
  why: string | null;
  /** How often what it is about came before it was written and since. Older servers do not send it. */
  helped?: LongHelped;
  /** Its owner filed it among the improvements, for every session. */
  suggested?: boolean;
  /**
   * shared: the project's other long-living sessions get it at their start; proposed: that waits for
   * the owner. Older servers do not send it.
   */
  sharing?: LongSharing;
  /** Why the session, or Vitrine, would share it; while it is proposed. */
  shareWhy?: string | null;
  /** What came back from the sessions that got it, newest first. Older servers do not send it. */
  back?: LongReturn[];
  /** When what it is about was last seen. */
  seenAt: number;
  createdAt: number;
  updatedAt: number;
  versions: number;
}

export type LongSharing = 'none' | 'proposed' | 'shared';

/** What a session that got a shared lesson said of it. */
export interface LongReturn {
  change: 'confirmed' | 'contradicted';
  /** The session's title, or the routine's whose run it was; null: it was removed since. */
  from: string | null;
  /** What it saw, when it says the lesson does not hold there. Untrusted: a session wrote it. */
  why: string | null;
  at: number;
}

/** A lesson of another memory of the project, as the one that gets it sees it. */
export interface LongSharedLesson {
  id: string;
  /** Its short name in every session but its own: p1a2b3c. */
  ref: string;
  rule: string;
  happened: string;
  when: string | null;
  proof: string[];
  count: number;
  createdAt: number;
  /** Whose it is: a session's title, or a routine's name. */
  from: string;
  /** The session's or the routine's id, as the lesson's own routes take it. */
  owner: string | null;
  confirmed: number;
  contradicted: number;
  /** What this one said of it last; one it contradicted no longer comes back to it. */
  said: LongReturn['change'] | null;
  /** It comes back at its start. */
  loaded: boolean;
}

/**
 * Whether a lesson helped (src/core/long/facts.ts): how often what it is about was recorded in the 14
 * days before it was written, and in the last `days` since. early: too young, or its moment has not
 * come, so nothing is known yet.
 */
export interface LongHelped {
  before: number;
  since: number;
  days: number;
  verdict: 'helped' | 'not-yet' | 'early';
}

/** One change of a lesson. */
export interface LongLessonVersion {
  n: number;
  change:
    | 'added'
    | 'edited'
    | 'again'
    | 'pinned'
    | 'unpinned'
    | 'dropped'
    | 'kept'
    | 'merged'
    | 'suggested'
    | 'share-proposed'
    | 'share-declined'
    | 'shared'
    | 'unshared'
    | 'confirmed'
    | 'contradicted'
    | 'undone';
  rule: string;
  happened: string;
  when: string | null;
  count: number;
  by: LongAuthor;
  why: string | null;
  at: number;
}

/** A handoff the session wrote. */
export interface LongState {
  id: string;
  text: string;
  at: number;
}

/** A session's lasting memory, as its page shows it. */
export interface LongMemory {
  id: string;
  mode: LongMode;
  modeAt: number;
  charter: {
    purpose: LongText | null;
    words: LongText[];
    bounds: LongText | null;
    idle: LongText | null;
    /** What the session proposed, oldest first. */
    proposed: LongText[];
    /** How long it is as the session gets it, and the most it may be. */
    chars: number;
    max: number;
  };
  /** Kept and candidate ones in the order they are loaded, then the dropped and merged ones. */
  lessons: LongLesson[];
  playbook: { chars: number; max: number; kept: number; keptMax: number };
  /** Newest first. */
  states: LongState[];
  /** How it goes on by itself. Optional: older servers do not send it. */
  keeping?: LongKeeping;
  /** When it was last asked to look back; null: never. Older servers do not send it. */
  lookedAt?: number | null;
  /** Its last daily digests, newest first. Older servers do not send them. */
  digests?: LongDigest[];
  /** What the project's other long-living sessions shared, in the order it comes back. Older servers do not send it. */
  shared?: LongSharedLesson[];
  /** Whether it belongs to a project a lesson can be shared with. */
  project?: boolean;
  /** Its newest change that no owner made, which Undo takes back. Older servers do not send it. */
  last?: LongLastChange | null;
}

/** A change a session made of its memory, in words for its owner. */
export interface LongLastChange {
  what: 'state' | LongLessonVersion['change'];
  /** The lesson's name and rule; null for a handoff. */
  lesson: { ref: string; rule: string } | null;
  at: number;
}

/** One daily digest of a long-living session: what it covers, and the lessons it named, by id. */
export interface LongDigest {
  /** When it was made, as its notice in the Inbox says. */
  at: number;
  from: number;
  learned: string[];
  /** Seen three times or more: offered for every session. */
  suggest: string[];
}

/** GET /api/sessions/:id/long. `memory`: null for a session that never was long-living. */
export interface LongResponse {
  memory: LongMemory | null;
}

/** One number of a long-living session's score; what each is made from: src/shared/long-score.ts. */
export type LongNumber =
  | 'corrections'
  | 'passed-wrong'
  | 'idle'
  | 'again'
  | 'cost'
  | 'wasted'
  | 'helpers'
  | 'questions';

/** Which way a number went against the week before. */
export type LongDirection = 'better' | 'worse' | 'same';

export interface LongScoreNumber {
  key: LongNumber;
  /** per-10h: how often in ten hours of work; share: 0 to 1; usd: at list price. */
  unit: 'per-10h' | 'share' | 'usd';
  /** This week's and the week's before; null: nothing to count it from. */
  now: number | null;
  before: number | null;
  /** null: too little to tell. */
  direction: LongDirection | null;
  /** Of each day, a count as it is; null: a day without work, or nothing to count it from. */
  days: (number | null)[];
}

/** GET /api/sessions/:id/long/score: `score` is null for a session that never was long-living. */
export interface LongScore {
  /** Up to 14, oldest first, today last. */
  days: { day: string; workMs: number }[];
  /** Both weeks hold enough work to compare them. */
  enough: boolean;
  /** What the cost is counted by. */
  finished: 'merged' | 'steps';
  numbers: LongScoreNumber[];
  /** This week, beside the score. */
  week: {
    workMs: number;
    usd: number;
    nudges: number;
    wakes: number;
    compactions: number;
    checks: number;
  };
}

export interface LongScoreResponse {
  score: LongScore | null;
}

/** POST /api/sessions/:id/long/mode. A paired device may set `normal` only. Answers LongResponse. */
export interface LongModeRequest {
  mode: LongMode;
  /** With `long`: what it is for, when its charter has no purpose yet. */
  purpose?: string;
  /** With `long`: it may go on with nobody watching though its permissions ask for nothing. */
  unwatched?: boolean;
}

/** POST /api/sessions/:id/long/next: a step the owner adds. Answers LongResponse. */
export interface LongNextRequest {
  text: string;
  /** Before all others. */
  top?: boolean;
}

/** POST /api/sessions/:id/long/next/:item, by its id or n4. Answers LongResponse. */
export type LongNextChange =
  | { act: 'done' }
  | { act: 'drop'; why?: string }
  /** To this place among the open ones, from 1. */
  | { act: 'move'; place: number }
  | { act: 'edit'; text: string };

/** POST /api/sessions/:id/long/pause: this session alone. Answers LongResponse. */
export interface LongPauseRequest {
  paused: boolean;
}

/**
 * POST /api/sessions/:id/long/bounds: what is left out stays; `dayUsd` null: the setting again. Only
 * at the computer that runs the session. Answers LongResponse.
 */
export interface LongBoundsRequest {
  dayUsd?: number | null;
  may?: LongMay[];
  deploy?: string[];
  unwatched?: boolean;
}

/**
 * POST /api/sessions/:id/long/charter. set: a new text of a part in place of the one before (for
 * `words`, one more sentence); an empty one takes the part away. keep and drop: a text by its id,
 * a proposal or one of the owner's own words. Answers LongResponse.
 */
export type LongCharterRequest =
  | { act: 'set'; part: LongCharterPart; text: string }
  | { act: 'keep' | 'drop'; id: string };

/** POST /api/sessions/:id/long/lessons: a lesson the owner writes. Answers LongResponse. */
export interface LongLessonRequest {
  rule: string;
  happened?: string;
  when?: string | null;
}

/** POST /api/sessions/:id/long/lessons/:lesson, by its id. Answers LongResponse. */
export type LongLessonChange =
  | ({ act: 'edit' } & LongLessonRequest)
  | { act: 'pin' | 'unpin' | 'keep' }
  /** Files it among the improvements, for every session; 409 when it was, or they are off. */
  | { act: 'suggest' }
  /** The project's other long-living sessions get it; unshare: no longer, or a proposal turned down. */
  | { act: 'share' | 'unshare' }
  /** Of one the session wrote it is Undo: what the owner took back is recorded, and stays out. */
  | { act: 'drop'; why?: string };

/** POST /api/sessions/:id/long/undo: takes back its newest change no owner made (LongMemory.last). */
export interface LongUndoRequest {
  /** When that change was made, as the page shows it; 409 when another came since. */
  at: number;
}

/** GET /api/sessions/:id/long/lessons/:lesson: its versions, newest first. */
export interface LongLessonVersionsResponse {
  versions: LongLessonVersion[];
}

// ---------------------------------------------------------------------------------- worktrees

/**
 * The one word on a worktree (docs/worktrees.md). safe: nothing is lost with it; work: commits or
 * files that are nowhere else; in-use: a session, a dev server or a lock holds it; unknown: it could
 * not be read, or nobody could say whether its commits were merged.
 */
export type WorktreeVerdict = 'safe' | 'work' | 'in-use' | 'unknown';

/** What goes with a worktree when it is removed, each ticked by itself. */
export const WORKTREE_LOSSES = ['commits', 'files', 'ignored'] as const;
export type WorktreeLoss = (typeof WORKTREE_LOSSES)[number];

/** A session that works or worked in a worktree. */
export interface WorktreeSession {
  id: string;
  title: string | null;
  /** resting: asleep, and wakes in this folder. ended: stopped, or not known to run. */
  state: 'running' | 'resting' | 'ended' | 'archived';
  lastAt: number | null;
}

/** A changed or untracked file: git's two letters for it, and its path in the worktree. */
export interface WorktreeFile {
  status: string;
  path: string;
}

export interface WorktreeCommit {
  sha: string;
  subject: string;
}

export interface Worktree {
  path: string;
  name: string;
  /** The project's own checkout, which is never removed. */
  main: boolean;
  /** Null when no branch is checked out. */
  branch: string | null;
  head: string | null;
  /** How many files changed or are untracked; null when git did not say. */
  changed: number | null;
  /** The first of them. */
  files: WorktreeFile[];
  /** Files git ignores that are neither rebuilt by a tool nor the same in the main checkout. */
  ignored: string[];
  /** Commits on neither the project's main branch here nor origin's; null when git did not say. */
  ahead: number | null;
  /** Commits of the main branch it does not have. */
  behind: number | null;
  /** The first of those ahead, newest first. */
  commits: WorktreeCommit[];
  merged: 'yes' | 'no' | 'unknown';
  /** The pull request that merged it, when the forge said so. */
  pull: { number: number; url: string } | null;
  /** Newest work first, those that hold it before the rest; at most a few. */
  sessions: WorktreeSession[];
  sessionCount: number;
  /** When a session last worked in it; null when none is known. */
  usedAt: number | null;
  /** Stashes made on its branch: they stay in the repository. */
  stashes: number;
  /** The one word; null for the main checkout. */
  verdict: WorktreeVerdict | null;
  /** The word's reason, one line. */
  why: string;
  /** Why it cannot be removed from here whatever is ticked; null when it can. */
  held: string | null;
  /** What must be ticked before it is removed; empty for a safe one. */
  losses: WorktreeLoss[];
  /** Stands for what was read: a removal of a worktree that changed since is refused. */
  mark: string;
}

/** A project's checkout with its worktrees. */
export interface WorktreeCheckout {
  project: { id: string; name: string };
  path: string;
  /** What they are compared with (origin/main); null when the project has no main branch known. */
  base: string | null;
  /** The main checkout first, then the others by name. */
  trees: Worktree[];
  /** There are more than are listed. */
  more: number;
  /** Why the list could not be read. */
  problem: string | null;
}

/** A worktree removed in the last hour, which can be made again. */
export interface WorktreeRemoved {
  id: string;
  projectId: string;
  path: string;
  name: string;
  /** Null: it was on no branch, and comes back on its commit. */
  branch: string | null;
  at: number;
  /** Until when it is offered. */
  until: number;
}

/**
 * GET /api/worktrees (?project=ID): the worktrees of each project that has any beside its main
 * checkout. POST /api/worktrees/merged (WorktreesMergedRequest; the owner's) answers the same once
 * the forge was asked which pull requests are merged.
 */
export interface WorktreesResponse {
  checkouts: WorktreeCheckout[];
  removed: WorktreeRemoved[];
  /** With a project: its command for a new worktree, null when none is set. */
  setup?: string | null;
  now: number;
}

export interface WorktreesMergedRequest {
  /** Null, or absent: every project's. */
  project?: string | null;
}

/** GET /api/worktrees/size?project=ID&path=PATH: what a worktree takes, counted when asked. */
export interface WorktreeSize {
  /** Null when it could not be counted in time. */
  bytes: number | null;
  /** The part in folders a tool makes again (node_modules, dist), and their names. */
  builtBytes: number;
  built: string[];
  at: number;
}

/** POST /api/worktrees/remove (the owner's, on this computer). */
export interface WorktreeRemoveRequest {
  project: string;
  path: string;
  /** The `mark` of what was shown. */
  mark: string;
  /** What the owner ticked. */
  giveUp?: WorktreeLoss[];
  /** Its branch too; only when it is merged. */
  deleteBranch?: boolean;
}
export interface WorktreeRemoveResponse {
  /** What was freed; null when it was not counted. */
  freed: number | null;
  branchDeleted: boolean;
  /** What brings it back; null when its branch went too. */
  undo: WorktreeRemoved | null;
}

/** POST /api/worktrees/undo (the owner's, on this computer): makes a removed worktree again. */
export interface WorktreeUndoRequest {
  id: string;
}
export interface WorktreeUndoResponse {
  path: string;
}

/** PUT /api/worktrees/setup (the owner's, on this computer): the command for a new worktree. */
export interface WorktreeSetupRequest {
  project: string;
  command: string | null;
}
export interface WorktreeSetupResponse {
  setup: string | null;
}

/** Another session whose worktree changes the same files. */
export interface WorktreeOverlap {
  session: { id: string; title: string | null };
  /** The first of the files, by name. */
  files: string[];
  count: number;
}

/**
 * GET /api/map: where each session stands on the map (src/shared/map-layout.ts; docs/map.md), as the
 * server placed it. Who they are and how they do is in the sessions' list and the linked computers'.
 */
export interface MapResponse {
  places: MapPlaces;
  /** By hosted session: the hosted session that started it. */
  starters: Record<string, string>;
}

/**
 * PUT /api/map/places: what the owner puts elsewhere on the map. A session (MapPlaces.nodes' key) into
 * another cell of its region, where who stood there takes the one it leaves; a region's top left
 * corner; or all places as they were, for Undo. The answer is the map (MapResponse).
 */
export type MapChange =
  | { node: string; col: number; row: number }
  | { region: string; x: number; y: number }
  | { places: MapPlaces };

/** POST /api/map/tidy: all laid out anew, and how it was before. */
export interface MapTidied {
  before: MapPlaces;
  map: MapResponse;
}

/**
 * GET /api/map/previews?chat=<ids>&screen=<ids>: what the map's nearest sessions show, a line of JSON
 * for each change (docs/map.md). At most 12 hosted sessions in all; the first line of each comes at once.
 */
export type MapPreviewEvent =
  /** Its newest messages, oldest first, cut to what a card holds; `writing`: what Claude writes now. */
  | { t: 'chat'; id: string; items: ChatItem[]; writing: { id: string; text: string } | null }
  /** The last rows of its terminal as plain text; `cols`: how wide the terminal is. */
  | { t: 'screen'; id: string; text: string; cols: number }
  /** Nothing to show: no conversation yet and no terminal running, or no such session. */
  | { t: 'none'; id: string }
  | { t: 'ping' };

/** A line of what a session showed last: what the person wrote, what Claude said, what it did. */
export interface MapStillLine {
  by: 'you' | 'claude' | 'did';
  text: string;
}

/** What a session showed when the server last looked; `v` stands for exactly this. */
export type MapStill =
  /** Its newest messages as plain text, oldest first. */
  | { t: 'chat'; id: string; v: string; lines: MapStillLine[] }
  /** The last rows of its terminal as plain text; `cols`: how wide the terminal is. */
  | { t: 'screen'; id: string; v: string; text: string; cols: number }
  /** Nothing to show: no conversation yet and no terminal running, or no such session. */
  | { t: 'none'; id: string }
  /** What the page has of it, by the `v` it sent. */
  | { t: 'same'; id: string };

/**
 * GET /api/map/stills?chat=<ids>&screen=<ids>: what many sessions showed last, each as its chat or as
 * its terminal, for the tiles of the map that are not followed live (docs/map.md, "All screens"). At
 * most 100 hosted sessions in all; an id may carry the `v` the page has of it: `<id>~<v>`.
 */
export interface MapStillsResponse {
  /** In the order asked. */
  stills: MapStill[];
}

/** GET /api/worktrees/overlaps: by session, who else is changing its files (names, never content). */
export interface WorktreeOverlapsResponse {
  sessions: Record<string, WorktreeOverlap[]>;
  /** When git was last read; null when it never was. */
  at: number | null;
}

// ------------------------------------------------------- what blocks a session (docs/blocked.md)

/** Who or what can lift a blocker. */
export type BlockerNeeds = 'owner' | 'setting' | 'login' | 'other';

/**
 * Who refused: Claude Code's automatic check in auto mode; a permission rule of its settings; the
 * owner, at a prompt; Vitrine, by one of its guards; another hook; or what answered that a login is
 * missing.
 */
export type BlockedBy = 'auto' | 'rule' | 'owner' | 'vitrine' | 'hook' | 'login';

/** One thing a session tried and was refused. */
export interface BlockedEvent {
  id: string;
  sessionId: string;
  hostedId: string | null;
  at: number;
  tool: string;
  /** The command, the file, the address; without secrets, at most 300 characters. */
  target: string | null;
  by: BlockedBy;
  /** Vitrine's guard: never-run, away, slot, long or owner-only. */
  guard: string | null;
  /** The refuser's own words. */
  reason: string | null;
  /** When the same thing went through after all; null while it has not. */
  liftedAt: number | null;
  /** The blocker it became. */
  blockerId: string | null;
}

/** What a session cannot go on without. The same thing hit again is the same blocker. */
export interface Blocker {
  id: string;
  sessionId: string;
  hostedId: string | null;
  /** One line: "merging pull request 99". */
  what: string;
  why: string | null;
  needs: BlockerNeeds;
  /** The exact step that lifts it. */
  step: string | null;
  /**
   * The call that was refused, as the refuser saw it; null when Vitrine saw none. `whole`: it is all
   * that the call would do. Cut, or with something hidden or unseen in it, it is not.
   */
  refused: { text: string; whole: boolean } | null;
  /**
   * Words that lift it, which the owner may send the session as they are: the page shows them before
   * it offers to. They name all of `refused`, so there are none when it is not whole.
   */
  say: string | null;
  /** A command that lifts it, for the owner to copy and run themselves. */
  command: string | null;
  /** The key of the setting that lifts it (the settings registry). */
  setting: string | null;
  /** vitrine: it saw the refusals itself, and clears it when the action goes through. */
  madeBy: 'session' | 'vitrine';
  by: BlockedBy | null;
  guard: string | null;
  count: number;
  since: number;
  lastAt: number;
  clearedAt: number | null;
  clearedBy: 'session' | 'owner' | 'vitrine' | null;
  /** What the owner told the session. */
  answer: string | null;
  /** Where they answered from; absent when nothing says. */
  answerFrom?: SentFrom;
}

/** What a row and a card say of it. */
export interface SessionBlocker extends Blocker {
  /** Others of the session that stand too. */
  more: number;
}

export interface TodoBlocker {
  blocker: Blocker;
  session: TodoSession;
}

/** GET /api/sessions/:id/blocked: its blockers that stand, and what was refused, newest first. */
export interface SessionBlockedResponse {
  blockers: Blocker[];
  events: BlockedEvent[];
  /** All there are of them; `events` holds the newest. */
  total: number;
  now: number;
}

/** A session the list of all sessions names. */
export interface BlockedSession {
  id: string;
  title: string;
  hostedId: string | null;
  /** How many of the refusals are its own. */
  count: number;
}

/** GET /api/blocked?by=&session=&before=: what was refused across sessions, newest first. */
export interface BlockedResponse {
  blockers: Blocker[];
  events: BlockedEvent[];
  sessions: BlockedSession[];
  /** How many there are by each refuser, of the session asked for. */
  by: Partial<Record<BlockedBy, number>>;
  total: number;
  /** Pass it as `before` for older ones; null at the end. */
  next: string | null;
  now: number;
}

/** POST /api/hosted-sessions/blockers/:id/answer { text, sendId }: told to its session as a prompt. */
export interface BlockerAnswerResponse {
  blocker: Blocker;
}
