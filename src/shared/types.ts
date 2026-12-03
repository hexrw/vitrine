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
  /** Every project, to name and group cards by `projectId`. Always sent; optional for old fixtures. */
  projects?: ProjectRef[];
}

export interface SessionResponse {
  session: Session;
  /** On the page, in the owner's order (not in the trash). */
  items: Item[];
  now: number;
  /** Project, work items, pull requests and work records. Always sent; optional for old fixtures. */
  work?: SessionWork;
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

// ------------------------------------------------------------ owner writes
//
// Every write answers JSON, is refused (403) from another site, and sends a
// `change` event on /api/events. Bad input answers 400 { error }, an unknown
// id 404 { error }.
//
//   PATCH  /api/sessions/:id            SessionPatch                  -> { ok: true }
//   POST   /api/sessions/:id/viewed     (no body)                     -> ViewedResponse
//   PUT    /api/sessions/:id/order      ItemOrder                     -> { ok: true }   409 when stale
//   POST   /api/items/:id/move          ItemMove                      -> { ok: true }
//   DELETE /api/items/:id               moves the item to the trash   -> { ok: boolean }
//   POST   /api/items/:id/restore       back from the trash           -> { ok: true }
//   GET    /api/trash                                                 -> TrashResponse
//   DELETE /api/trash/:id               deletes one trashed item and its files for good
//   DELETE /api/trash                   empties the trash             -> { ok: true, purged }
//   GET    /api/settings                                              -> SettingsResponse
//   PATCH  /api/settings                SettingsPatch                 -> SettingsResponse
//   POST   /api/sessions/:id/records    WorkRecordInput               -> RecordResponse (201)
//   PATCH  /api/records/:id             WorkRecordPatch               -> RecordResponse
//   POST   /api/records/:id/close       RecordClose                   -> RecordResponse

export interface ViewedResponse {
  ok: true;
  viewedAt: number;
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
}

export type SettingsPatch = Partial<AppSettings>;

export interface SettingsResponse {
  settings: AppSettings;
}

// --------------------------------------------------------------- work model
//
// Projects, work items (tickets and issues) and pull requests (GitHub pull
// requests and GitLab merge requests alike) are records of their own, linked
// to sessions and to each other. Ids are strings (UUIDv7: they sort by
// creation time); times are epoch milliseconds. Titles and states will come
// from a provider sync that does not exist yet: until then most are null.
//
//   GET /api/projects                      -> ProjectsResponse
//   GET /api/projects/:id                  -> ProjectResponse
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
}

export interface PullRequestSummary extends PullRequest {
  sessions: number;
  /** The work items it carries. */
  workItems: WorkItemRef[];
  /** The newest activity of any session linked to it. */
  lastActiveAt: number | null;
}

/** Where a link was first found. 'title': a key in a pull request's title. */
export type LinkSource = 'session' | 'item' | 'transcript' | 'title' | 'owner' | 'agent';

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

export interface WorkItemsResponse {
  /** Most recently active first. */
  workItems: WorkItemSummary[];
  now: number;
}

export interface WorkItemResponse {
  workItem: WorkItem;
  sessions: LinkedSessionCard[];
  pullRequests: PullRequest[];
  now: number;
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

// ------------------------------------------------------------- work records
//
// What a session records about its work, so much is known without reading its
// transcript: its goal, acceptance criteria, decisions, verifications, changes
// made outside version control, questions for the owner, and what the human
// did or decided (recorded by the agent, done by the human). Each record has
// a kind, a state in that kind's words, a one-line `text`, and fields of its
// own. Records change over time; `closedAt` is set while the state is one of
// the kind's closing states (RECORD_STATES). Claude Code's own task list,
// status and messages are not kept here.

export const RECORD_KINDS = [
  'goal',
  'criterion',
  'decision',
  'verification',
  'untracked',
  'question',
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
  question: { open: ['open'], closed: ['answered', 'dropped'] },
  human: { open: [], closed: ['done', 'retracted'] },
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

/** Who wrote a record: the owner (through the UI), the session's agent, or a classifier. */
export type RecordAuthor = 'owner' | 'agent' | 'classifier';

/** browser: in a real browser; test: an automated test; command: ran something and read its output; code: read the code only. */
export type VerificationMethod = 'browser' | 'test' | 'command' | 'code' | 'other';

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
}

export interface GoalRecord extends RecordBase {
  kind: 'goal';
  state: GoalState;
}

export interface CriterionRecord extends RecordBase {
  kind: 'criterion';
  state: CriterionState;
}

export interface DecisionRecord extends RecordBase {
  kind: 'decision';
  state: DecisionState;
  why: string | null;
  rejected: RejectedOption[];
}

export interface VerificationRecord extends RecordBase {
  kind: 'verification';
  state: VerificationState;
  method: VerificationMethod;
  /** What was seen, in a sentence or two. */
  notes: string | null;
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
  answer: string | null;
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
}

export type WorkRecord =
  | GoalRecord
  | CriterionRecord
  | DecisionRecord
  | VerificationRecord
  | UntrackedChangeRecord
  | QuestionRecord
  | HumanActionRecord;

interface InputBase {
  text: string;
  /** Item ids of the same session. */
  evidence?: number[];
}

/** POST /api/sessions/:id/records. Omitted fields take the kind's defaults. */
export type WorkRecordInput =
  | (InputBase & { kind: 'goal'; state?: GoalState })
  | (InputBase & { kind: 'criterion'; state?: CriterionState })
  | (InputBase & {
      kind: 'decision';
      state?: DecisionState;
      why?: string | null;
      rejected?: RejectedOption[];
    })
  | (InputBase & {
      kind: 'verification';
      state: VerificationState;
      method: VerificationMethod;
      notes?: string | null;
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
    })
  | (InputBase & {
      kind: 'human';
      state?: HumanState;
      category: HumanActionCategory;
      asked: boolean;
      relatesTo?: string | null;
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
  method?: VerificationMethod;
  notes?: string | null;
  target?: UntrackedTarget;
  where?: string;
  undo?: string | null;
  defaultAction?: string | null;
  answer?: string | null;
  category?: HumanActionCategory;
  asked?: boolean;
  relatesTo?: string | null;
}

/** POST /api/records/:id/close: one of the kind's closing states, and a question's answer. */
export interface RecordClose {
  state: string;
  answer?: string;
}

export interface RecordResponse {
  record: WorkRecord;
}
