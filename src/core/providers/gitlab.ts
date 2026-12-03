// GitLab (gitlab.com and self-hosted, nested groups included) through REST v4.
// A merge request costs one call, plus its approvals while it is open, plus the
// issues it closes when it changed since the last read. Projects are addressed
// by their URL-encoded full path (group%2Fsub%2Frepo).
import type { CiState, ReviewState } from '../../shared/types.ts';
import type { GitLabCredential } from './credentials.ts';
import { failure, type HttpClient, HttpError, type HttpResult } from './http.ts';
import type {
  Outcome,
  Provider,
  PullRequestFacts,
  PullRequestTarget,
  WorkItemFacts,
  WorkItemTarget,
} from './types.ts';

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null;
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

const PIPELINE: Record<string, CiState> = {
  created: 'pending',
  waiting_for_resource: 'pending',
  preparing: 'pending',
  pending: 'pending',
  scheduled: 'pending',
  manual: 'pending',
  running: 'running',
  success: 'passed',
  failed: 'failed',
  canceled: 'canceled',
  canceling: 'canceled',
};

/** The project part of a REST path: group/sub/repo, URL-encoded as one segment. */
export const projectPath = (repoPath: string) => encodeURIComponent(repoPath);

export function mergeRequestFacts(
  mr: Json,
  approvals: Json | null,
  closes: string[] | null,
): PullRequestFacts {
  const raw = str(mr.state);
  const draft = mr.draft === true || mr.work_in_progress === true;
  const state =
    raw === 'merged'
      ? 'merged'
      : raw === 'closed' || raw === 'locked'
        ? 'closed'
        : draft
          ? 'draft'
          : 'open';
  const pipeline = obj(mr.head_pipeline) ?? obj(mr.pipeline);
  let reviewState: ReviewState | null = null;
  if (mr.detailed_merge_status === 'requested_changes') reviewState = 'changes_requested';
  else if (approvals) {
    const left = typeof approvals.approvals_left === 'number' ? approvals.approvals_left : 0;
    const by = Array.isArray(approvals.approved_by) ? approvals.approved_by.length : 0;
    if (approvals.approved === true && by > 0 && left === 0) reviewState = 'approved';
    else if (left > 0) reviewState = 'review_required';
  }
  return {
    title: str(mr.title),
    state,
    ciState: PIPELINE[str(pipeline?.status) ?? ''] ?? null,
    reviewState,
    sourceBranch: str(mr.source_branch),
    targetBranch: str(mr.target_branch),
    closes,
  };
}

export function gitlabIssueFacts(issue: Json): WorkItemFacts {
  const raw = str(issue.state);
  const type = str(issue.issue_type) ?? str(issue.type);
  return {
    title: str(issue.title),
    state: raw,
    stateCategory: raw === 'closed' ? 'done' : raw === 'opened' ? 'todo' : null,
    type: type ? type.charAt(0).toUpperCase() + type.slice(1).toLowerCase() : null,
  };
}

/** One failed answer as an outcome: 404 is missing (or invisible to the token), the rest failed. */
function answerOutcome<T>(result: HttpResult): Outcome<T> {
  const error = failure(result);
  return result.status === 404 ? { kind: 'missing', error } : { kind: 'failed', error };
}

function thrownOutcome<T>(error: unknown): Outcome<T> {
  if (error instanceof HttpError && error.kind === 'rate-limited' && error.until !== null) {
    return { kind: 'limited', until: error.until };
  }
  return { kind: 'failed', error: error instanceof Error ? error.message : String(error) };
}

/** Every page of a list, following X-Next-Page; at most `maxPages`. */
async function allPages(
  http: HttpClient,
  url: string,
  headers: Record<string, string>,
  maxPages = 5,
): Promise<unknown[] | HttpResult> {
  const items: unknown[] = [];
  let page = '1';
  for (let n = 0; n < maxPages && page; n++) {
    const sep = url.includes('?') ? '&' : '?';
    const result = await http.get(`${url}${sep}per_page=100&page=${page}`, headers);
    if (result.status !== 200 || !Array.isArray(result.body)) return result;
    items.push(...result.body);
    page = result.headers.get('x-next-page') ?? '';
  }
  return items;
}

export function gitlabProvider(host: string, credential: GitLabCredential): Provider {
  const headers = { 'PRIVATE-TOKEN': credential.token };
  const base = credential.api;
  return {
    name: 'gitlab',
    host,
    async pullRequests(http: HttpClient, targets: PullRequestTarget[]) {
      const out = new Map<string, Outcome<PullRequestFacts>>();
      for (const target of targets) {
        const mrUrl = `${base}/projects/${projectPath(target.repoPath)}/merge_requests/${target.number}`;
        try {
          const result = await http.get(mrUrl, headers);
          const mr = obj(result.body);
          if (result.status !== 200 || !mr) {
            out.set(target.id, answerOutcome(result));
            continue;
          }
          // GitLab sends no ETag here; its update time says whether anything changed.
          const marker = `updated:${str(mr.updated_at) ?? ''}`;
          const finished = mr.state === 'merged' || mr.state === 'closed';
          let approvals: Json | null = null;
          if (!finished) {
            const a = await http.get(`${mrUrl}/approvals`, headers);
            approvals = a.status === 200 ? obj(a.body) : null;
          }
          let closes: string[] | null = null;
          if (marker !== target.etag) {
            const list = await allPages(http, `${mrUrl}/closes_issues`, headers);
            if (Array.isArray(list)) {
              closes = list
                .map((issue) => str(obj(issue)?.web_url))
                .filter((u): u is string => u !== null);
            }
          }
          out.set(target.id, {
            kind: 'ok',
            facts: mergeRequestFacts(mr, approvals, closes),
            etag: marker,
          });
        } catch (error) {
          out.set(target.id, thrownOutcome(error));
        }
      }
      return out;
    },
    async workItems(http: HttpClient, targets: WorkItemTarget[]) {
      const out = new Map<string, Outcome<WorkItemFacts>>();
      for (const target of targets) {
        if (!target.scope || target.number === null) {
          out.set(target.id, { kind: 'missing', error: 'no project path or number' });
          continue;
        }
        try {
          const url = `${base}/projects/${projectPath(target.scope)}/issues/${target.number}`;
          const result = await http.get(url, headers, target.etag);
          if (result.notModified) {
            out.set(target.id, { kind: 'unchanged' });
            continue;
          }
          const issue = obj(result.body);
          out.set(
            target.id,
            result.status === 200 && issue
              ? { kind: 'ok', facts: gitlabIssueFacts(issue), etag: result.etag }
              : answerOutcome(result),
          );
        } catch (error) {
          out.set(target.id, thrownOutcome(error));
        }
      }
      return out;
    },
  };
}
