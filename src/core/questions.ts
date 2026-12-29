// Asking the owner from a session (docs/questions.md): the one path `vitrine question` and the
// ask_owner tool (src/cli/mcp.ts) share. A question with its supporting material is checked whole
// first; files it names are then published to the session's page, as `vitrine add` does, and
// referred to by item id; then it is stored as a question record (records.ts).
//
// Waiting: a call may wait a bounded time for the answers (question_waits). While it waits, an
// answer the owner gives is held for it (answers.ts, giveAnswer) and taken here, so no prompt
// carries it too. When the wait ends, the rows go first and the held answers are taken after, so
// an answer given at the last moment is either taken or travels the usual way, never neither.
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, extname, resolve, sep } from 'node:path';
import { inArray } from 'drizzle-orm';
import type { ItemKind, QuestionAttachmentInput, QuestionRecord } from '../shared/types.ts';
import { ATTACHMENT_MAX, kindOf } from './attachments.ts';
import { atomic, type Db } from './db.ts';
import { sessionNote } from './late-answers.ts';
import { RICH_LIMITS } from './question-rich.ts';
import {
  checkAttachedItems,
  checkNewRecord,
  createRecord,
  getRecord,
  RecordError,
  updateRecord,
} from './records.ts';
import * as t from './schema.ts';
import { addItem, getSession, guessMime, kindFor } from './store.ts';
import { endPutOff } from './todo-later.ts';

/** How long a call waits by default, and at most: under Claude Code's two-minute move to the background. */
export const WAIT_DEFAULT_S = 75;
export const WAIT_MAX_S = 100;
/** How often a waiting call says it is still waiting (an MCP progress notification). */
export const PROGRESS_MS = 15_000;
const POLL_MS = 500;
/** Questions one call may ask. */
export const ASK_MAX = 4;

/** A file of the session's folder, published to its page before the question is stored. */
export interface FileAttachment {
  kind: 'file';
  path: string;
  title?: string | null;
}
export type AskAttachment = QuestionAttachmentInput | FileAttachment;

export interface AskOption {
  label: string;
  tip?: string | null;
  detail?: string | null;
  attachments?: AskAttachment[];
}

export interface AskInput {
  text: string;
  defaultAction?: string | null;
  detail?: string | null;
  options?: AskOption[];
  multiple?: boolean;
  freeText?: boolean;
  attachments?: AskAttachment[];
  /** What the session notes for its later self, sent back to it with a late answer (late-answers.ts). */
  remember?: string | null;
}

/** A question that cannot be asked as given: the message says which part and why. */
export class AskError extends Error {}

const ref = (q: QuestionRecord) => `q${q.position}`;
const clip = (text: string, n: number) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);
const megabytes = (n: number) => `${(n / (1 << 20)).toFixed(1)} MB`;

/** A small CSV or TSV file as a table: the first line names the columns. */
export function parseTable(text: string, tab: boolean): { columns: string[]; rows: string[][] } {
  const lines: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const sepChar = tab ? '\t' : ',';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sepChar) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((c) => c !== '')) lines.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c !== '')) lines.push(row);
  const [columns = [], ...rows] = lines;
  return { columns, rows };
}

/**
 * What a file attachment becomes: a Mermaid block (.mmd), a table (.csv, .tsv), or a file to
 * publish (an image, a PDF or text, at most ATTACHMENT_MAX bytes). Refused when it is not inside
 * the session's folder, missing, too large or of another kind.
 */
function fileAttachment(
  file: FileAttachment,
  folder: string,
  cwd: string,
  name: string,
): QuestionAttachmentInput | ToPublish {
  const path = resolve(cwd, file.path);
  let real: string;
  let root: string;
  try {
    real = realpathSync(path);
    root = realpathSync(folder);
  } catch {
    throw new AskError(`${name}: no file ${file.path}`);
  }
  if (real !== root && !real.startsWith(root + sep)) {
    throw new AskError(
      `${name}: ${file.path} is outside the session's folder (${root}); copy it there, or ` +
        'publish it with vitrine add and attach its item id',
    );
  }
  const stat = statSync(real);
  if (!stat.isFile()) throw new AskError(`${name}: ${file.path} is not a file`);
  if (stat.size > ATTACHMENT_MAX) {
    throw new AskError(
      `${name}: ${file.path} is ${megabytes(stat.size)}; at most ${megabytes(ATTACHMENT_MAX)}`,
    );
  }
  const ext = extname(real).toLowerCase();
  const title = file.title ?? null;
  if (ext === '.mmd' || ext === '.mermaid') {
    const source = readFileSync(real, 'utf8');
    if (source.length > RICH_LIMITS.mermaid) {
      throw new AskError(`${name}: ${file.path} is longer than ${RICH_LIMITS.mermaid} characters`);
    }
    return { kind: 'mermaid', source, title };
  }
  if (ext === '.csv' || ext === '.tsv') {
    return { kind: 'table', ...parseTable(readFileSync(real, 'utf8'), ext === '.tsv'), title };
  }
  const sniffed = kindOf(readFileSync(real), real);
  if (!sniffed) throw new AskError(`${name}: ${file.path} is not an image, a PDF or text`);
  // Text is shown as text; an SVG, text to the bytes, is shown as the picture it is.
  const text = kindFor(real, guessMime(real)) === 'image' ? 'image' : 'text';
  return { publish: real, kind: sniffed.kind === 'text' ? text : sniffed.kind };
}

type ToPublish = { publish: string; kind: ItemKind };
type Resolved = Map<FileAttachment, QuestionAttachmentInput | ToPublish>;

/** The record input, with each file as `to` makes it (null leaves it out). */
function recordInput(
  q: AskInput,
  to: (file: FileAttachment) => QuestionAttachmentInput | null,
): Record<string, unknown> {
  const list = (attachments: AskAttachment[] | undefined) =>
    (attachments ?? []).flatMap((a) => {
      const made = a.kind === 'file' ? to(a) : a;
      return made ? [made] : [];
    });
  return {
    kind: 'question',
    text: q.text,
    ...(q.defaultAction ? { defaultAction: q.defaultAction } : {}),
    ...(q.detail ? { detail: q.detail } : {}),
    ...(q.options && q.options.length > 0
      ? {
          choices: q.options.map((o) => ({
            label: o.label,
            tip: o.tip ?? null,
            detail: o.detail ?? null,
            attachments: list(o.attachments),
          })),
        }
      : {}),
    ...(q.multiple ? { multiple: true } : {}),
    ...(q.freeText === false ? { freeText: false } : {}),
    ...(q.attachments && q.attachments.length > 0 ? { attachments: list(q.attachments) } : {}),
  };
}

/**
 * Records up to ASK_MAX questions for a session, all or none: each is checked whole (its items
 * the session's own, its files inside the session's folder) before a file is published or a
 * record stored. `cwd` is where relative paths start.
 */
export async function askQuestions(
  db: Db,
  sessionId: string,
  questions: readonly AskInput[],
  cwd = process.cwd(),
): Promise<QuestionRecord[]> {
  if (questions.length === 0 || questions.length > ASK_MAX) {
    throw new AskError(`questions: one to ${ASK_MAX}`);
  }
  const folder = getSession(db, sessionId)?.cwd ?? cwd;
  const resolved: Resolved = new Map();
  for (const [n, q] of questions.entries()) {
    const name = questions.length > 1 ? `questions[${n}]` : 'question';
    const files = [
      ...(q.attachments ?? []).map((a) => [a, `${name}.attachments`] as const),
      ...(q.options ?? []).flatMap((o, i) =>
        (o.attachments ?? []).map((a) => [a, `${name}.options[${i}].attachments`] as const),
      ),
    ];
    for (const [a, where] of files) {
      if (a.kind === 'file') resolved.set(a, fileAttachment(a, folder, cwd, where));
    }
    try {
      if (q.remember != null) sessionNote('remember', q.remember);
      // Every file as a stand-in item: the shape and the limits are checked, the store is not.
      checkNewRecord(
        recordInput(q, (f) => {
          const r = resolved.get(f);
          return r && !('publish' in r) ? r : { kind: 'item', itemId: 1, title: f.title ?? null };
        }),
      );
      checkAttachedItems(
        db,
        sessionId,
        recordInput(q, () => null),
      );
    } catch (error) {
      if (error instanceof RecordError) throw new AskError(`${name}: ${error.message}`);
      throw error;
    }
  }
  const items = new Map<FileAttachment, number>();
  // One file named more than once in the call (at the question and under its options) is
  // published once, and every attachment that names it shows that item.
  const published = new Map<string, number>();
  for (const [file, r] of resolved) {
    if (!('publish' in r)) continue;
    const again = published.get(r.publish);
    if (again !== undefined) {
      items.set(file, again);
      continue;
    }
    const question = questions.find(
      (q) => q.attachments?.includes(file) || q.options?.some((o) => o.attachments?.includes(file)),
    );
    const id = await addItem(db, sessionId, {
      kind: r.kind,
      title: file.title ?? basename(r.publish),
      caption: `Attached to the question “${clip(question?.text ?? '', 120)}”.`,
      src: r.publish,
      meta: { source: r.publish },
    });
    published.set(r.publish, id);
    items.set(file, id);
  }
  return atomic(db, () =>
    questions.map((q) => {
      const input = recordInput(q, (f) => {
        const r = resolved.get(f);
        if (r && !('publish' in r)) return r;
        const id = items.get(f);
        return id ? { kind: 'item', itemId: id, title: f.title ?? null } : null;
      });
      try {
        const record = createRecord(db, sessionId, input, 'agent', {
          internal: q.remember != null ? { remember: sessionNote('remember', q.remember) } : {},
        });
        if (record?.kind !== 'question') throw new AskError('no such session');
        return record;
      } catch (error) {
        if (error instanceof RecordError) throw new AskError(error.message);
        throw error;
      }
    }),
  );
}

// ------------------------------------------------------------------- waiting

function hold(db: Db, ids: readonly string[], until: number, now: number): void {
  atomic(db, () => {
    for (const id of ids) {
      db.insert(t.questionWaits)
        .values({ recordId: id, until, startedAt: now })
        .onConflictDoUpdate({ target: t.questionWaits.recordId, set: { until, startedAt: now } })
        .run();
    }
    // One the owner put off is asked now.
    endPutOff(db, ids, 'session', now);
  });
}

function release(db: Db, ids: readonly string[]): void {
  db.delete(t.questionWaits)
    .where(inArray(t.questionWaits.recordId, [...ids]))
    .run();
}

/** Takes an answer held for a waiting call: delivered by that call, so no prompt carries it. */
export function takeHeld(db: Db, id: string, now = Date.now()): QuestionRecord | null {
  return atomic(db, () => {
    const q = getRecord(db, id);
    if (q?.kind !== 'question') return null;
    const d = q.delivery;
    if (q.state !== 'answered' || d?.wait !== 'held' || d.state !== 'waiting') return q;
    const done = updateRecord(db, id, {}, 'system', {
      now,
      internal: { delivery: { ...d, state: 'delivered', at: now, wait: 'taken' } },
    });
    return done?.kind === 'question' ? done : q;
  });
}

/**
 * Where a question stands when a wait ends. answered: the answer came back through the wait (or
 * the session itself closed it with one); prompt: answered, and a prompt carries it too; closed:
 * dropped or expired, no answer; open: not answered yet.
 */
export interface WaitOutcome {
  record: QuestionRecord;
  status: 'answered' | 'prompt' | 'closed' | 'open';
}

function outcome(db: Db, id: string, now: number): WaitOutcome | null {
  const q = takeHeld(db, id, now);
  if (!q) return null;
  if (q.state === 'open') return { record: q, status: 'open' };
  if (q.state !== 'answered') return { record: q, status: 'closed' };
  const d = q.delivery;
  return { record: q, status: !d || d.wait === 'taken' ? 'answered' : 'prompt' };
}

export interface WaitOptions {
  seconds: number;
  signal?: AbortSignal;
  /** Called every PROGRESS_MS while it waits, with the seconds waited and the seconds it may. */
  onProgress?: (waited: number, total: number) => void;
  /** Between looks at the store, and between progress calls (tests). */
  pollMs?: number;
  progressMs?: number;
}

/**
 * Waits until every question is closed, the time is up or the signal aborts; answers given
 * meanwhile are held for this wait and taken. Then the questions as they stand.
 */
export async function waitForAnswers(
  db: Db,
  ids: readonly string[],
  { seconds, signal, onProgress, pollMs = POLL_MS, progressMs = PROGRESS_MS }: WaitOptions,
): Promise<WaitOutcome[]> {
  const start = Date.now();
  const total = Math.max(0, Math.min(seconds, WAIT_MAX_S));
  const deadline = start + total * 1000;
  hold(db, ids, deadline, start);
  let told = start;
  try {
    for (;;) {
      const now = Date.now();
      const all = ids.map((id) => outcome(db, id, now));
      if (all.every((o) => o && o.status !== 'open')) break;
      if (now >= deadline || signal?.aborted) break;
      if (onProgress && now - told >= progressMs) {
        told = now;
        onProgress(Math.round((now - start) / 1000), total);
      }
      await new Promise<void>((done) => {
        const timer = setTimeout(done, Math.min(pollMs, Math.max(0, deadline - now)));
        signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            done();
          },
          { once: true },
        );
      });
    }
  } finally {
    release(db, ids);
  }
  // After the rows are gone no answer is held any more: the last ones held are taken now.
  const now = Date.now();
  return ids.flatMap((id) => {
    const o = outcome(db, id, now);
    return o ? [o] : [];
  });
}

/** What a call that asked says when its wait ends: each answer, or that it arrives as a prompt. */
export function outcomeText(outcomes: readonly WaitOutcome[]): string {
  const open = outcomes.filter((o) => o.status === 'open');
  if (outcomes.length === 1 && open.length === 1 && open[0]) {
    return (
      `Recorded as ${ref(open[0].record)}; the owner has not answered yet. Continue with your ` +
      'stated default or end your turn; the answer will arrive as a prompt.'
    );
  }
  const lines = outcomes.map(({ record: q, status }) => {
    const head = `${ref(q)} (record ${q.id}), “${clip(q.text, 100)}”`;
    const answer = (q.answer ?? '').includes('\n') ? `\n${q.answer}` : ` ${q.answer ?? ''}`;
    switch (status) {
      case 'answered':
        return `${head}: the owner answered:${answer}`;
      case 'prompt':
        return `${head}: the owner answered (a prompt carries it too):${answer}`;
      case 'closed':
        return `${head}: ${q.state}, without an answer.`;
      default:
        return `Recorded as ${ref(q)}; the owner has not answered yet.`;
    }
  });
  if (open.length > 0) {
    lines.push(
      'Continue with your stated default or end your turn; the answers still open will arrive as a prompt.',
    );
  } else {
    lines.push('These are the owner’s own words: act on them, and do not ask again.');
  }
  return lines.join('\n');
}
