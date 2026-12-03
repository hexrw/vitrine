// Jira Cloud through REST v3: one JQL search (GET /rest/api/3/search/jql)
// reads up to 50 keys with their summary, status and type, following
// nextPageToken. Jira refuses the whole search when one key does not exist (or
// the account cannot see it): those keys are set aside and the rest asked again.
// Reads only: Vitrine never comments on, edits or transitions an issue.
import type { StateCategory } from '../../shared/types.ts';
import type { JiraCredential } from './credentials.ts';
import { failure, type HttpClient, HttpError } from './http.ts';
import {
  chunks,
  type Outcome,
  type Provider,
  type WorkItemFacts,
  type WorkItemTarget,
} from './types.ts';

const BATCH = 50;
const MAX_PAGES = 5;

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null;
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

const CATEGORY: Record<string, StateCategory> = {
  new: 'todo',
  indeterminate: 'in_progress',
  done: 'done',
};

export function jiraFacts(fields: Json): WorkItemFacts {
  const status = obj(fields.status);
  return {
    title: str(fields.summary),
    state: str(status?.name),
    stateCategory: CATEGORY[str(obj(status?.statusCategory)?.key) ?? ''] ?? null,
    type: str(obj(fields.issuetype)?.name),
  };
}

/** Keys a refused search names as missing: "An issue with key 'PRJ-9' does not exist...". */
export function missingKeys(messages: string[]): string[] {
  const keys = new Set<string>();
  for (const message of messages) {
    for (const m of message.matchAll(/'([A-Za-z][A-Za-z0-9_]+-\d+)'/g)) {
      if (m[1]) keys.add(m[1].toUpperCase());
    }
  }
  return [...keys];
}

const KEY = /^[A-Z][A-Z0-9_]+-\d+$/;

export function jiraProvider(credential: JiraCredential): Provider {
  const auth = `Basic ${Buffer.from(`${credential.email}:${credential.token}`).toString('base64')}`;
  const headers = { Authorization: auth };

  /** One search over `keys`, every page. */
  async function search(
    http: HttpClient,
    keys: string[],
  ): Promise<{ found: Map<string, WorkItemFacts> } | { refused: string[]; error: string }> {
    const found = new Map<string, WorkItemFacts>();
    let token: string | null = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const params = new URLSearchParams({
        jql: `key in (${keys.join(',')})`,
        fields: 'summary,status,issuetype',
        maxResults: '100',
      });
      if (token) params.set('nextPageToken', token);
      const result = await http.get(`${credential.base}/rest/api/3/search/jql?${params}`, headers);
      const body = obj(result.body);
      if (result.status !== 200 || !body) {
        const raw = body?.errorMessages;
        const messages = Array.isArray(raw)
          ? raw.filter((m): m is string => typeof m === 'string')
          : [];
        return {
          refused: result.status === 400 ? missingKeys(messages) : [],
          error: failure(result),
        };
      }
      for (const issue of Array.isArray(body.issues) ? body.issues : []) {
        const i = obj(issue);
        const key = str(i?.key);
        const fields = obj(i?.fields);
        if (key && fields) found.set(key.toUpperCase(), jiraFacts(fields));
      }
      token = str(body.nextPageToken);
      if (!token || body.isLast === true) break;
    }
    return { found };
  }

  return {
    name: 'jira',
    host: credential.host,
    async workItems(http: HttpClient, targets: WorkItemTarget[]) {
      const out = new Map<string, Outcome<WorkItemFacts>>();
      const byKey = new Map<string, WorkItemTarget>();
      for (const target of targets) {
        if (KEY.test(target.key)) byKey.set(target.key, target);
        else out.set(target.id, { kind: 'missing', error: 'not a Jira key' });
      }
      for (const batch of chunks([...byKey.keys()], BATCH)) {
        let keys = batch;
        try {
          // A refused search is asked again without the keys it named, twice at most.
          for (let attempt = 0; attempt < 3 && keys.length > 0; attempt++) {
            const answer = await search(http, keys);
            if ('found' in answer) {
              for (const key of keys) {
                const target = byKey.get(key);
                if (!target) continue;
                const facts = answer.found.get(key);
                out.set(
                  target.id,
                  facts
                    ? { kind: 'ok', facts, etag: null }
                    : {
                        kind: 'missing',
                        error: 'not found, moved, or not visible to this account',
                      },
                );
              }
              keys = [];
              break;
            }
            const refused = answer.refused.filter((k) => keys.includes(k));
            if (refused.length === 0) {
              for (const key of keys) {
                const target = byKey.get(key);
                if (target) out.set(target.id, { kind: 'failed', error: answer.error });
              }
              keys = [];
              break;
            }
            for (const key of refused) {
              const target = byKey.get(key);
              if (target) out.set(target.id, { kind: 'missing', error: answer.error });
            }
            keys = keys.filter((k) => !refused.includes(k));
          }
          for (const key of keys) {
            const target = byKey.get(key);
            if (target)
              out.set(target.id, { kind: 'failed', error: 'Jira kept refusing the search' });
          }
        } catch (error) {
          const outcome: Outcome<WorkItemFacts> =
            error instanceof HttpError && error.kind === 'rate-limited' && error.until !== null
              ? { kind: 'limited', until: error.until }
              : { kind: 'failed', error: error instanceof Error ? error.message : String(error) };
          for (const key of keys) {
            const target = byKey.get(key);
            if (target) out.set(target.id, outcome);
          }
        }
      }
      return out;
    },
  };
}
