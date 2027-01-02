// Vitrine store: one SQLite file plus a plain folder of files.
//
//   vitrine.db                  sessions, items, objects (the index of files/),
//                               the work model (work.ts, records.ts, settings.ts)
//   files/<session-id>/<name>   the stored files themselves
import { createHash } from 'node:crypto';
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readSync,
  realpathSync,
  rmSync,
  statSync,
  unlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, extname, join, resolve, sep } from 'node:path';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  max,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import {
  type ArchivedWhy,
  ITEM_KINDS,
  type Item,
  type ItemKind,
  type ItemMeta,
  type ItemMove,
  type ItemPatch,
  type Session,
  type SessionCard,
  type SessionStatus,
  type TaskTypeSetter,
  type TrashedItem,
} from '../shared/types.ts';
import { activityBriefs } from './activity.ts';
import { waitingCounts } from './answers.ts';
import { archivedFrom } from './archived-from.ts';
import { FRESH_WINDOW_MS, sessionCaches } from './cache.ts';
import { checkBriefs } from './checks.ts';
import { atomic, type Db } from './db.ts';
import { decisionCounts, needsBriefs } from './decisions.ts';
import { deriveProject, deriveTicket } from './derive.ts';
import { givenTitleOf, givenTitles } from './given-titles.ts';
import { iconField } from './icon-store.ts';
import { sessionInboxMarks } from './inbox.ts';
import { imageSize, imageThumbnail, videoDuration, videoPoster } from './media.ts';
import { notShown } from './moves.ts';
import { filesDir, HOST } from './paths.ts';
import { taskProgress } from './plan.ts';
import { openCounts, openQuestionCounts } from './records.ts';
import { sessionRefs } from './refs.ts';
import { liftRemovedSession, liftRemovedTicket } from './removed.ts';
import * as t from './schema.ts';
import { getSettings } from './settings.ts';
import { heavyMarks } from './spend.ts';
import { systemAskCounts } from './system-requests.ts';
import { giveStartTickets } from './tickets/start-ticket.ts';
import { part } from './timed.ts';
import { linkUrl, syncSession } from './work.ts';

export { deriveProject, deriveTicket };

type SessionRow = typeof t.sessions.$inferSelect;
type ItemRow = typeof t.items.$inferSelect;

export const nowMs = () => Date.now();

/** The earliest of some moments, those not known left out; null when none is known. */
export function earliest(...times: (number | null | undefined)[]): number | null {
  let first: number | null = null;
  for (const at of times) {
    if (typeof at === 'number' && at > 0 && (first === null || at < first)) first = at;
  }
  return first;
}

/** The first moment of a session's transcripts, once they have been read. */
export function transcriptStart(db: Db, sessionId: string): number | null {
  return (
    db
      .select({ at: t.activity.startedAt })
      .from(t.activity)
      .where(eq(t.activity.sessionId, sessionId))
      .get()?.at ?? null
  );
}

// ------------------------------------------------------------------ sessions

const STATUSES: readonly SessionStatus[] = ['busy', 'waiting', 'idle', 'ended'];
const SETTERS: readonly TaskTypeSetter[] = ['classifier', 'agent', 'owner'];

/** Why a session was archived (ArchivedWhy); one archived before the reason was kept was the owner's. */
const ARCHIVED_WHY: readonly ArchivedWhy[] = ['owner', 'untouched', 'gone', 'self', 'routine'];

/** The board's row as archivedFrom reads it. */
const boardArchive = (row: SessionRow) => ({
  sessionId: row.id,
  archivedAt: row.archived ? row.archivedAt : null,
  archivedWhy: row.archivedWhy,
});

export function toSession(row: SessionRow): Session {
  const status = STATUSES.find((s) => s === row.status) ?? 'idle';
  return {
    id: row.id,
    name: row.name,
    cwd: row.cwd,
    project: row.project,
    ticket: row.ticket,
    status,
    waitingFor: row.waitingFor,
    host: row.host,
    branch: row.branch,
    prUrl: row.prUrl,
    summary: row.summary,
    startedAt: row.startedAt,
    updatedAt: row.updatedAt,
    endedAt: row.endedAt,
    archived: Boolean(row.archived),
    archivedAt: row.archived ? row.archivedAt : null,
    archivedWhy: row.archived ? (ARCHIVED_WHY.find((w) => w === row.archivedWhy) ?? 'owner') : null,
    projectId: row.projectId,
    pinned: row.pinnedAt !== null,
    pinnedAt: row.pinnedAt,
    viewedAt: row.viewedAt,
    coverItemId: row.coverItemId,
    taskType: row.taskType,
    taskTypeBy: SETTERS.find((s) => s === row.taskTypeBy) ?? null,
    taskTypeAt: row.taskTypeAt,
    statusAt: row.statusAt,
    processStartedAt: row.processStartedAt,
    // Only when chosen: answers and tests that know no icon stay as they were.
    ...iconField(row.icon),
  };
}

export function getSession(db: Db, sessionId: string): Session | null {
  const row = db.select().from(t.sessions).where(eq(t.sessions.id, sessionId)).get();
  if (!row) return null;
  const by = row.archived ? archivedFrom(db, [boardArchive(row)]).get(0) : undefined;
  return {
    ...toSession(row),
    givenTitle: givenTitleOf(db, sessionId),
    ...(by ? { archivedFrom: by } : {}),
  };
}

/** Makes sure a row exists for a session that is posting to the store. */
export function ensureSession(
  db: Db,
  sessionId: string,
  { cwd = null, name = null }: { cwd?: string | null; name?: string | null } = {},
): void {
  atomic(db, () => {
    const row = db.select().from(t.sessions).where(eq(t.sessions.id, sessionId)).get();
    const ts = nowMs();
    if (!row) {
      // A session posting to the store runs: removed for good, it was resumed and comes back.
      liftRemovedSession(db, sessionId, cwd);
      db.insert(t.sessions)
        .values({
          id: sessionId,
          name,
          cwd,
          project: deriveProject(cwd),
          ticket: deriveTicket(name, cwd),
          status: 'idle',
          host: HOST,
          startedAt: earliest(ts, transcriptStart(db, sessionId)),
          updatedAt: ts,
        })
        .run();
    } else {
      db.update(t.sessions)
        .set({
          updatedAt: ts,
          cwd: row.cwd ?? cwd,
          project: row.project ?? deriveProject(cwd),
          name: row.name ?? name,
        })
        .where(eq(t.sessions.id, sessionId))
        .run();
    }
    syncSession(db, sessionId);
    giveStartTickets(db, ts);
  });
}

/** Fields a person or the CLI may set. Undefined leaves a field alone; null or '' clears it. */
export interface SessionFields {
  name?: string | null;
  ticket?: string | null;
  prUrl?: string | null;
  summary?: string | null;
  branch?: string | null;
  project?: string | null;
  archived?: boolean;
}

const blankToNull = (value: string | null): string | null =>
  value === null || value.trim() === '' ? null : value;

/**
 * Returns false when there is no such session. A new ticket, pull request or
 * project also becomes the session's own work item, pull request or project.
 */
export function setSession(db: Db, sessionId: string, fields: SessionFields): boolean {
  const set: Partial<SessionRow> = {};
  for (const key of ['name', 'ticket', 'prUrl', 'summary', 'branch', 'project'] as const) {
    const value = fields[key];
    if (value !== undefined) set[key] = blankToNull(value);
  }
  if (fields.archived !== undefined) {
    set.archived = fields.archived ? 1 : 0;
    // When and why (src/core/lifecycle.ts): the owner, by hand.
    set.archivedAt = fields.archived ? Date.now() : null;
    set.archivedWhy = fields.archived ? 'owner' : null;
  }
  if (Object.keys(set).length === 0) return getSession(db, sessionId) !== null;
  return atomic(db, () => {
    const updated = db
      .update(t.sessions)
      .set(set)
      .where(eq(t.sessions.id, sessionId))
      .returning({ id: t.sessions.id })
      .all();
    if (updated.length === 0) return false;
    // A ticket set on purpose brings back a work item removed for good under it.
    if (set.ticket) liftRemovedTicket(db, set.ticket);
    if (set.ticket !== undefined || set.prUrl !== undefined || set.project !== undefined) {
      syncSession(db, sessionId, set.project !== undefined ? { projectName: set.project } : {});
    }
    return true;
  });
}

/** Pins or unpins a session. Returns false when there is no such session. */
export function setPinned(db: Db, sessionId: string, pinned: boolean): boolean {
  return (
    db
      .update(t.sessions)
      .set({ pinnedAt: pinned ? nowMs() : null })
      .where(eq(t.sessions.id, sessionId))
      .returning({ id: t.sessions.id })
      .all().length > 0
  );
}

/** Records that the owner looked at the session now. Returns the time, or null when there is no such session. */
export function markViewed(db: Db, sessionId: string, at = nowMs()): number | null {
  const updated = db
    .update(t.sessions)
    .set({ viewedAt: at })
    .where(eq(t.sessions.id, sessionId))
    .returning({ id: t.sessions.id })
    .all();
  return updated.length > 0 ? at : null;
}

/** The picture an item shows on a card: an image's thumbnail (or itself), a video's poster. */
const pictureOf = (row: Pick<ItemRow, 'kind' | 'objectKey' | 'posterKey' | 'thumbKey'>) =>
  row.kind === 'image'
    ? (row.thumbKey ?? row.objectKey)
    : row.kind === 'video'
      ? row.posterKey
      : null;

/**
 * Chooses the card's picture: an image, or a video with a poster, of this
 * session that is not in the trash. Null goes back to the automatic covers.
 */
export function setCover(
  db: Db,
  sessionId: string,
  itemId: number | null,
): 'ok' | 'no-session' | 'not-a-picture' {
  return atomic(db, () => {
    if (!getSession(db, sessionId)) return 'no-session';
    if (itemId !== null) {
      const item = db.select().from(t.items).where(eq(t.items.id, itemId)).get();
      if (!item || item.sessionId !== sessionId || item.trashedAt !== null || !pictureOf(item)) {
        return 'not-a-picture';
      }
    }
    db.update(t.sessions).set({ coverItemId: itemId }).where(eq(t.sessions.id, sessionId)).run();
    return 'ok';
  });
}

const RANK: Record<TaskTypeSetter, number> = { classifier: 0, agent: 1, owner: 2 };

/**
 * Sets what kind of work the session is (null: leave it alone). A classifier
 * never overrides the agent or the owner, the agent never the owner. Returns
 * 'kept' when an earlier choice outranks this one.
 */
export function setTaskType(
  db: Db,
  sessionId: string,
  taskType: string | null,
  by: TaskTypeSetter,
): 'set' | 'kept' | 'no-session' {
  if (taskType !== null && !/^[a-z][a-z0-9-]{0,31}$/.test(taskType)) {
    throw new Error('task type: a short lowercase word, such as feature or bugfix');
  }
  return atomic(db, () => {
    const row = db.select().from(t.sessions).where(eq(t.sessions.id, sessionId)).get();
    if (!row) return 'no-session';
    const current = SETTERS.find((s) => s === row.taskTypeBy);
    if (current && RANK[current] > RANK[by]) return 'kept';
    db.update(t.sessions)
      .set({ taskType, taskTypeBy: by, taskTypeAt: nowMs() })
      .where(eq(t.sessions.id, sessionId))
      .run();
    return 'set';
  });
}

// --------------------------------------------------------------------- files

// biome-ignore format: a table
const TEXT_EXT = new Set([
  '.log', '.txt', '.md', '.json', '.jsonl', '.yml', '.yaml', '.csv', '.tsv', '.diff',
  '.patch', '.sql', '.xml', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.py', '.sh', '.env',
  '.toml', '.ini', '.har', '.vue', '.css', '.scss', '.go', '.rs', '.rb', '.php',
]);

// What Python's mimetypes answers for these extensions, plus the overrides the
// Python version applied. One deliberate change: .ts is TypeScript here, not
// an MPEG transport stream, so it is stored as text rather than as a video.
// biome-ignore format: a table
const MIME: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.bmp': 'image/bmp',
  '.tif': 'image/tiff', '.tiff': 'image/tiff', '.avif': 'image/avif', '.heic': 'image/heic',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.m4v': 'video/x-m4v',
  '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo', '.mpg': 'video/mpeg',
  '.mpeg': 'video/mpeg', '.ogv': 'video/ogg',
  '.mp3': 'audio/mpeg', '.wav': 'audio/x-wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4a-latm',
  '.flac': 'audio/x-flac',
  '.pdf': 'application/pdf', '.html': 'text/html', '.htm': 'text/html', '.css': 'text/css',
  '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json',
  '.map': 'application/json', '.webmanifest': 'application/manifest+json',
  '.xml': 'application/xml', '.txt': 'text/plain', '.csv': 'text/csv',
  '.tsv': 'text/tab-separated-values', '.yml': 'application/yaml', '.yaml': 'application/yaml',
  '.zip': 'application/zip', '.tar': 'application/x-tar', '.wasm': 'application/wasm',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.sh': 'application/x-sh', '.py': 'text/x-python', '.php': 'application/x-httpd-php',
  '.sql': 'application/x-sql', '.rtf': 'application/rtf', '.eml': 'message/rfc822',
  '.ics': 'text/calendar',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  // Served as plain text so a browser shows them instead of downloading.
  '.log': 'text/plain', '.jsonl': 'text/plain', '.diff': 'text/plain', '.patch': 'text/plain',
  '.mmd': 'text/plain', '.md': 'text/plain', '.har': 'text/plain', '.ts': 'text/plain',
};

export function guessMime(path: string): string {
  return MIME[extname(path).toLowerCase()] ?? 'application/octet-stream';
}

export function kindFor(path: string, mime: string): ItemKind {
  const ext = extname(path).toLowerCase();
  if (ext === '.mmd' || ext === '.mermaid') return 'diagram';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('image/')) return 'image';
  if (mime === 'application/pdf') return 'pdf';
  if (ext === '.html' || ext === '.htm') return 'html';
  if (TEXT_EXT.has(ext) || mime.startsWith('text/')) return 'text';
  return 'file';
}

export function slugify(text: string | null | undefined, fallback = 'item'): string {
  const slug = (text ?? '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 48)
    .replace(/-+$/, '');
  return slug || fallback;
}

/** Absolute path for an object key, or null when the key would leave files/. */
export function objectPath(key: string): string | null {
  if (!key || key.includes('\0')) return null;
  try {
    const base = existsSync(filesDir()) ? realpathSync(filesDir()) : resolve(filesDir());
    const path = resolve(base, key);
    if (!path.startsWith(base + sep)) return null;
    if (existsSync(path) && !realpathSync(path).startsWith(base + sep)) return null;
    return path;
  } catch {
    return null;
  }
}

function sessionFolder(sessionId: string): string {
  if (!/^[\w.-]+$/.test(sessionId) || /^\.+$/.test(sessionId)) {
    throw new Error(`not a usable session id: ${JSON.stringify(sessionId)}`);
  }
  const folder = join(filesDir(), sessionId);
  mkdirSync(folder, { recursive: true });
  return folder;
}

function stamp(date = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}-` +
    `${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`
  );
}

function sha256(path: string): string {
  const hash = createHash('sha256');
  const buffer = Buffer.alloc(1 << 20);
  const fd = openSync(path, 'r');
  try {
    for (let n = readSync(fd, buffer); n > 0; n = readSync(fd, buffer)) {
      hash.update(buffer.subarray(0, n));
    }
  } finally {
    closeSync(fd);
  }
  return hash.digest('hex');
}

/** Copies src to files/<key> and records it in the objects index. */
function storeAs(db: Db, key: string, src: string): string {
  const dest = join(filesDir(), key);
  copyFileSync(src, dest);
  const row = {
    key,
    sha256: sha256(dest),
    size: statSync(dest).size,
    mime: guessMime(dest),
    createdAt: nowMs(),
  };
  db.insert(t.objects).values(row).onConflictDoUpdate({ target: t.objects.key, set: row }).run();
  return key;
}

/** Copies a file into files/<session>/ and indexes it. Returns the object key. */
export function putObject(
  db: Db,
  sessionId: string,
  src: string,
  nameHint?: string | null,
): string {
  const folder = sessionFolder(sessionId);
  const ext = extname(src).toLowerCase();
  const base = slugify(nameHint || basename(src, extname(src)));
  const prefix = stamp();
  let name = `${prefix}-${base}${ext}`;
  for (let n = 2; existsSync(join(folder, name)); n++) name = `${prefix}-${base}-${n}${ext}`;
  return storeAs(db, `${sessionId}/${name}`, src);
}

/**
 * Stores a file made from an object (poster, thumbnail) next to it, named
 * after it: <object name>-<suffix><ext>.
 */
function putCompanion(db: Db, objectKey: string, src: string, suffix: string): string {
  const ext = extname(src).toLowerCase() || '.jpg';
  const stem = objectKey.slice(0, objectKey.length - extname(objectKey).length);
  let key = `${stem}-${suffix}${ext}`;
  for (let n = 2; existsSync(join(filesDir(), key)); n++) key = `${stem}-${n}-${suffix}${ext}`;
  return storeAs(db, key, src);
}

function removeObject(db: Db, key: string): void {
  const path = objectPath(key);
  if (path && existsSync(path) && statSync(path).isFile()) unlinkSync(path);
  db.delete(t.objects).where(eq(t.objects.key, key)).run();
}

// --------------------------------------------------------------------- items

export interface NewItem {
  kind: ItemKind;
  title?: string | null;
  caption?: string | null;
  section?: string | null;
  /** A file to copy into the store. */
  src?: string | null;
  /**
   * A poster image for a video. Left undefined, one is made from the video's
   * last second when ffmpeg is present; null means no poster.
   */
  poster?: string | null;
  url?: string | null;
  body?: string | null;
  /** For a video, duration is measured when not given. */
  meta?: ItemMeta | null;
}

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'vitrine-'));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Adds an item, copying its files in. Resolves to the new item's id. A video or image is measured
 * first (ffmpeg and ffprobe, each an awaited child with a deadline). An unknown kind throws at
 * once.
 */
export function addItem(db: Db, sessionId: string, input: NewItem): Promise<number> {
  if (!ITEM_KINDS.includes(input.kind))
    throw new Error(`unknown kind ${JSON.stringify(input.kind)}`);
  const media = Boolean(input.src) && (input.kind === 'video' || input.kind === 'image');
  return media
    ? withTempDir((tmp) => insertItem(db, sessionId, input, tmp))
    : insertItem(db, sessionId, input, null);
}

async function insertItem(
  db: Db,
  sessionId: string,
  input: NewItem,
  tmp: string | null,
): Promise<number> {
  const { kind, src } = input;
  const meta: ItemMeta = { ...(input.meta ?? {}) };
  // Slow media work happens before the write transaction opens.
  let poster = input.poster ?? null;
  let thumb: string | null = null;
  let size: { width: number; height: number } | null = null;
  let thumbSize: { width: number; height: number } | null = null;
  if (tmp && src && kind === 'video') {
    if (input.poster === undefined) poster = await videoPoster(src, join(tmp, 'poster.jpg'));
    if (meta.duration === undefined) meta.duration = await videoDuration(src);
  }
  if (tmp && src && kind === 'image') {
    size = await imageSize(src);
    thumb = await imageThumbnail(src, join(tmp, 'thumb.jpg'));
    thumbSize = thumb ? await imageSize(thumb) : null;
  }
  return atomic(db, () => {
    const objectKey = src ? putObject(db, sessionId, src, input.title) : null;
    let posterKey: string | null = null;
    if (poster) {
      posterKey = objectKey
        ? putCompanion(db, objectKey, poster, 'poster')
        : putObject(db, sessionId, poster, `${input.title || 'poster'}-poster`);
    }
    const thumbKey = thumb && objectKey ? putCompanion(db, objectKey, thumb, 'thumb') : null;
    const ts = nowMs();
    const last = db
      .select({ n: max(t.items.position) })
      .from(t.items)
      .where(eq(t.items.sessionId, sessionId))
      .get();
    const row = db
      .insert(t.items)
      .values({
        sessionId,
        kind,
        title: input.title ?? null,
        caption: input.caption ?? null,
        section: blankToNull(input.section ?? null),
        objectKey,
        posterKey,
        thumbKey,
        url: input.url ?? null,
        body: input.body ?? null,
        meta: Object.keys(meta).length > 0 ? JSON.stringify(meta) : null,
        width: size?.width ?? null,
        height: size?.height ?? null,
        thumbWidth: thumbKey ? (thumbSize?.width ?? null) : null,
        thumbHeight: thumbKey ? (thumbSize?.height ?? null) : null,
        createdAt: ts,
        position: (last?.n ?? 0) + 1,
      })
      .returning({ id: t.items.id })
      .get();
    db.update(t.sessions).set({ updatedAt: ts }).where(eq(t.sessions.id, sessionId)).run();
    // A link to a pull request or an issue links the session to it; the item
    // is kept even if that fails (the link alone is rolled back).
    if (input.url) {
      try {
        linkUrl(db, sessionId, input.url, 'item');
      } catch (error) {
        console.error(error);
      }
    }
    return row.id;
  });
}

/** The session an item belongs to, trashed or not; null when there is no such item. */
export function itemSessionId(db: Db, itemId: number): string | null {
  return (
    db.select({ id: t.items.sessionId }).from(t.items).where(eq(t.items.id, itemId)).get()?.id ??
    null
  );
}

/** Changes an item's title, caption or section. Returns false when there is no such item. */
export function patchItem(db: Db, itemId: number, patch: ItemPatch): boolean {
  const set: Partial<ItemRow> = {};
  if (patch.title !== undefined) set.title = blankToNull(patch.title);
  if (patch.caption !== undefined) set.caption = blankToNull(patch.caption);
  if (patch.section !== undefined) set.section = blankToNull(patch.section);
  const where = eq(t.items.id, itemId);
  if (Object.keys(set).length === 0) {
    return db.select({ id: t.items.id }).from(t.items).where(where).get() !== undefined;
  }
  return db.update(t.items).set(set).where(where).returning({ id: t.items.id }).all().length > 0;
}

/**
 * Removes an item and every file it owns, for good. Returns false when there
 * is no such item. People remove items with trashItem; this is the purge.
 */
export function deleteItem(db: Db, itemId: number): boolean {
  const row = db.select().from(t.items).where(eq(t.items.id, itemId)).get();
  if (!row) return false;
  atomic(db, () => {
    db.delete(t.items).where(eq(t.items.id, itemId)).run();
    for (const key of [row.objectKey, row.posterKey, row.thumbKey]) {
      if (key) removeObject(db, key);
    }
  });
  return true;
}

// --------------------------------------------------------------------- trash

/**
 * Moves an item to the trash: it leaves the page and the board, its files
 * stay until the trash is purged. Returns false when there is no such item on
 * a page (missing, or already in the trash).
 */
export function trashItem(db: Db, itemId: number): boolean {
  return (
    db
      .update(t.items)
      .set({ trashedAt: nowMs() })
      .where(and(eq(t.items.id, itemId), isNull(t.items.trashedAt)))
      .returning({ id: t.items.id })
      .all().length > 0
  );
}

/** Puts a trashed item back where it was. Returns false when it is not in the trash. */
export function restoreItem(db: Db, itemId: number): boolean {
  return (
    db
      .update(t.items)
      .set({ trashedAt: null })
      .where(and(eq(t.items.id, itemId), isNotNull(t.items.trashedAt)))
      .returning({ id: t.items.id })
      .all().length > 0
  );
}

/** Deletes one trashed item and its files for good. False when it is not in the trash. */
export function purgeItem(db: Db, itemId: number): boolean {
  const row = db
    .select({ id: t.items.id })
    .from(t.items)
    .where(and(eq(t.items.id, itemId), isNotNull(t.items.trashedAt)))
    .get();
  return row ? deleteItem(db, row.id) : false;
}

/**
 * Deletes trashed items and their files for good: all of them, or those
 * trashed before `before`. Returns how many went.
 */
export function purgeTrash(db: Db, { before }: { before?: number } = {}): number {
  const rows = db
    .select({ id: t.items.id })
    .from(t.items)
    .where(
      before === undefined
        ? isNotNull(t.items.trashedAt)
        : and(isNotNull(t.items.trashedAt), lt(t.items.trashedAt, before)),
    )
    .all();
  for (const row of rows) deleteItem(db, row.id);
  return rows.length;
}

const DAY_MS = 86_400_000;

/** Deletes what has been in the trash longer than the owner's retention setting. */
export function purgeExpiredTrash(db: Db, now = nowMs()): number {
  const days = getSettings(db).trashRetentionDays;
  return purgeTrash(db, { before: now - days * DAY_MS });
}

/** What is in the trash, most recently trashed first. */
export function trashedItems(db: Db): TrashedItem[] {
  const days = getSettings(db).trashRetentionDays;
  return db
    .select({ item: t.items, size: t.objects.size, sessionName: t.sessions.name })
    .from(t.items)
    .leftJoin(t.objects, eq(t.objects.key, t.items.objectKey))
    .leftJoin(t.sessions, eq(t.sessions.id, t.items.sessionId))
    .where(isNotNull(t.items.trashedAt))
    .orderBy(desc(t.items.trashedAt), desc(t.items.id))
    .all()
    .map(({ item, size, sessionName }) => {
      const trashedAt = item.trashedAt ?? 0;
      return {
        ...toItem(item, size),
        trashedAt,
        purgeAt: trashedAt + days * DAY_MS,
        sessionName,
      };
    });
}

// --------------------------------------------------------------------- order

/** The session's items on its page, in order. */
function pageOrder(db: Db, sessionId: string) {
  return db
    .select({ id: t.items.id, section: t.items.section })
    .from(t.items)
    .where(and(eq(t.items.sessionId, sessionId), isNull(t.items.trashedAt)))
    .orderBy(asc(t.items.position), asc(t.items.createdAt), asc(t.items.id))
    .all();
}

function renumber(db: Db, ids: number[]): void {
  ids.forEach((id, i) => {
    db.update(t.items)
      .set({ position: i + 1 })
      .where(eq(t.items.id, id))
      .run();
  });
}

/**
 * Puts a session's items in the given order. `itemIds` must name every item
 * on the page once: 'stale' when it does not (the page changed meanwhile).
 */
export function reorderItems(
  db: Db,
  sessionId: string,
  itemIds: number[],
): 'ok' | 'no-session' | 'stale' {
  return atomic(db, () => {
    if (!getSession(db, sessionId)) return 'no-session';
    const current = pageOrder(db, sessionId).map((r) => r.id);
    const given = new Set(itemIds);
    if (given.size !== itemIds.length || given.size !== current.length) return 'stale';
    if (current.some((id) => !given.has(id))) return 'stale';
    renumber(db, itemIds);
    return 'ok';
  });
}

/**
 * Moves an item to another section and/or another place: just before
 * `beforeId`, or at the end of its (new) section. Returns 'no-item' when the
 * item is not on a page, 'bad-before' when `beforeId` is not another item on
 * the same page.
 */
export function moveItem(db: Db, itemId: number, move: ItemMove): 'ok' | 'no-item' | 'bad-before' {
  return atomic(db, () => {
    const item = db
      .select()
      .from(t.items)
      .where(and(eq(t.items.id, itemId), isNull(t.items.trashedAt)))
      .get();
    if (!item) return 'no-item';
    const section = move.section === undefined ? item.section : blankToNull(move.section);
    const others = pageOrder(db, item.sessionId).filter((r) => r.id !== itemId);
    let at = others.length;
    if (move.beforeId !== undefined && move.beforeId !== null) {
      at = others.findIndex((r) => r.id === move.beforeId);
      if (at < 0) return 'bad-before';
    } else {
      const last = others.map((r) => r.section).lastIndexOf(section);
      if (last >= 0) at = last + 1;
    }
    const ids = others.map((r) => r.id);
    ids.splice(at, 0, itemId);
    if (section !== item.section) {
      db.update(t.items).set({ section }).where(eq(t.items.id, itemId)).run();
    }
    renumber(db, ids);
    return 'ok';
  });
}

function parseMeta(text: string | null): ItemMeta {
  if (!text) return {};
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as ItemMeta) : {};
  } catch {
    return {};
  }
}

const toKind = (kind: string): ItemKind => ITEM_KINDS.find((k) => k === kind) ?? 'file';

function toItem(row: ItemRow, size: number | null): Item {
  return {
    id: row.id,
    sessionId: row.sessionId,
    kind: toKind(row.kind),
    title: row.title,
    caption: row.caption,
    section: row.section,
    objectKey: row.objectKey,
    posterKey: row.posterKey,
    thumbKey: row.thumbKey,
    url: row.url,
    body: row.body,
    meta: parseMeta(row.meta),
    size,
    width: row.width,
    height: row.height,
    createdAt: row.createdAt ?? 0,
    thumbWidth: row.thumbKey ? row.thumbWidth : null,
    thumbHeight: row.thumbKey ? row.thumbHeight : null,
  };
}

/** Items by id, those in the trash left out (a question's attachments). */
export function itemsByIds(db: Db, ids: readonly number[]): Map<number, Item> {
  if (ids.length === 0) return new Map();
  return new Map(
    db
      .select({ item: t.items, size: t.objects.size })
      .from(t.items)
      .leftJoin(t.objects, eq(t.objects.key, t.items.objectKey))
      .where(and(inArray(t.items.id, [...new Set(ids)]), isNull(t.items.trashedAt)))
      .all()
      .map(({ item, size }) => [item.id, toItem(item, size)] as const),
  );
}

/** A session's items on its page (not in the trash), in the owner's order: oldest first until moved. */
export function sessionItems(db: Db, sessionId: string): Item[] {
  return db
    .select({ item: t.items, size: t.objects.size })
    .from(t.items)
    .leftJoin(t.objects, eq(t.objects.key, t.items.objectKey))
    .where(and(eq(t.items.sessionId, sessionId), isNull(t.items.trashedAt)))
    .orderBy(asc(t.items.position), asc(t.items.createdAt), asc(t.items.id))
    .all()
    .map(({ item, size }) => toItem(item, size));
}

const COVERS = 4;

/**
 * Board cards: every session (or those named) with its item counts, covers,
 * links and what is new, most recently active first. Trashed items count for
 * nothing.
 */
export function listSessions(db: Db, { ids }: { ids?: string[] } = {}): SessionCard[] {
  if (ids && ids.length === 0) return [];
  const onPage = isNull(t.items.trashedAt);
  const forIds = ids ? inArray(t.items.sessionId, ids) : undefined;
  const stats = new Map<
    string,
    { counts: SessionCard['counts']; lastItemAt: number; fresh: number }
  >();
  // Counted, and those added since the owner last looked, in one read of the items.
  const grouped = part('item counts', () =>
    db
      .select({
        sessionId: t.items.sessionId,
        kind: t.items.kind,
        n: count(),
        last: max(t.items.createdAt),
        fresh: sql<number>`sum(case when ${t.sessions.viewedAt} is null or ${t.items.createdAt} > ${t.sessions.viewedAt} then 1 else 0 end)`,
      })
      .from(t.items)
      .innerJoin(t.sessions, eq(t.sessions.id, t.items.sessionId))
      .where(and(onPage, forIds))
      .groupBy(t.items.sessionId, t.items.kind)
      // The order a card's counts are written in.
      .orderBy(asc(t.items.sessionId), asc(t.items.kind))
      .all(),
  );
  for (const row of grouped) {
    const entry = stats.get(row.sessionId) ?? { counts: {}, lastItemAt: 0, fresh: 0 };
    entry.counts[toKind(row.kind)] = (entry.counts[toKind(row.kind)] ?? 0) + row.n;
    entry.lastItemAt = Math.max(entry.lastItemAt, row.last ?? 0);
    entry.fresh += row.fresh;
    stats.set(row.sessionId, entry);
  }

  const covers = new Map<string, string[]>();
  const pictures = part('covers', () =>
    db
      .select({
        sessionId: t.items.sessionId,
        kind: t.items.kind,
        objectKey: t.items.objectKey,
        posterKey: t.items.posterKey,
        thumbKey: t.items.thumbKey,
      })
      .from(t.items)
      .where(
        and(
          // First, what a row says before its body: a long document's is read only to look past it.
          or(
            and(eq(t.items.kind, 'image'), isNotNull(t.items.objectKey)),
            and(eq(t.items.kind, 'video'), isNotNull(t.items.posterKey)),
          ),
          onPage,
          forIds,
        ),
      )
      .orderBy(desc(t.items.createdAt), desc(t.items.id))
      .all(),
  );
  for (const row of pictures) {
    const list = covers.get(row.sessionId) ?? [];
    const key = pictureOf(row);
    if (key && list.length < COVERS) list.push(key);
    covers.set(row.sessionId, list);
  }

  // The owner's chosen covers, while the item is on the page.
  const chosen = part(
    'chosen covers',
    () =>
      new Map(
        db
          .select({ sessionId: t.items.sessionId, item: t.items })
          .from(t.sessions)
          .innerJoin(t.items, eq(t.items.id, t.sessions.coverItemId))
          .where(and(onPage, ids ? inArray(t.sessions.id, ids) : undefined))
          .all()
          .map((r) => [r.sessionId, pictureOf(r.item)]),
      ),
  );

  const briefs = part('activity', () => activityBriefs(db, ids));
  const refs = part('tickets and pull requests', () => sessionRefs(db, ids ?? null, true));
  const { questions, actions, answers } = part('open records', () => ({
    questions: openQuestionCounts(db, ids),
    actions: openCounts(db, 'action', ids),
    answers: waitingCounts(db, ids),
  }));
  const checks = part('checks', () => checkBriefs(db, ids ?? null));
  const systemAsks = part('system asks', () => systemAskCounts(db));
  const progress = part('tasks', () => taskProgress(db, ids));
  const decided = part('decisions', () => decisionCounts(db, ids));
  const activity = (card: SessionCard) => Math.max(card.updatedAt ?? 0, card.lastItemAt);
  // One that has moved to another computer is on that one's board. Named, it is still read.
  const elsewhere: ReadonlySet<string> = ids ? new Set() : notShown(db);
  const rows = part('session rows', () =>
    db
      .select()
      .from(t.sessions)
      .where(ids ? inArray(t.sessions.id, ids) : undefined)
      .all()
      .filter((row) => !elsewhere.has(row.id)),
  );
  const needs = part('what waits', () =>
    needsBriefs(
      db,
      rows.filter((r) => r.status === 'waiting'),
    ),
  );
  const inbox = part('inbox marks', () => sessionInboxMarks(db, ids));
  const heavy = part('heavy marks', () => heavyMarks(db, ids ?? null));
  // Caches: brought up to date from the transcript for sessions that run or ran lately.
  const since = Date.now() - FRESH_WINDOW_MS;
  const caches = part('caches', () =>
    sessionCaches(
      db,
      ids ?? null,
      rows.filter((r) => r.status !== 'ended' || (r.updatedAt ?? 0) > since).map((r) => r.id),
    ),
  );
  const given = part('given titles', () => givenTitles(db, ids));
  // The long-living ones, said of their cards (docs/long-living.md).
  const living = part('long-living', () => longSessions(db));
  const archivers = part('who archived', () => archivedFrom(db, rows.map(boardArchive)));
  return part('cards', () =>
    rows
      .map((row, at): SessionCard => {
        const archiver = archivers.get(at);
        const brief = briefs.get(row.id) ?? null;
        const items = stats.get(row.id);
        const newItems = items?.fresh ?? 0;
        return {
          ...toSession(row),
          givenTitle: given.get(row.id) ?? null,
          ...(archiver ? { archivedFrom: archiver } : {}),
          counts: items?.counts ?? {},
          lastItemAt: items?.lastItemAt ?? 0,
          covers: covers.get(row.id) ?? [],
          activity: brief,
          coverKey: chosen.get(row.id) ?? null,
          newItems,
          unread: newItems > 0 || (brief?.lastMessageAt ?? 0) > (row.viewedAt ?? 0),
          workItems: refs.get(row.id)?.workItems ?? [],
          pullRequests: refs.get(row.id)?.pullRequests ?? [],
          openQuestions: questions.get(row.id) ?? 0,
          openActions: actions.get(row.id) ?? 0,
          systemAsks: systemAsks.get(row.id) ?? 0,
          answersWaiting: answers.get(row.id) ?? 0,
          progress: progress.get(row.id) ?? null,
          needs: needs.get(row.id) ?? null,
          decisions: decided.get(row.id) ?? { count: 0, lastAt: null },
          checks: checks.get(row.id) ?? null,
          cache: caches.get(row.id) ?? null,
          inbox: inbox.get(row.id) ?? null,
          heavy: heavy.get(row.id) ?? null,
          ...(living.has(row.id) ? { long: true as const } : {}),
        };
      })
      .sort((a, b) => activity(b) - activity(a)),
  );
}

/** The Claude sessions that are long-living now. */
function longSessions(db: Db): Set<string> {
  const rows = db
    .select({ id: t.longMemories.sessionId })
    .from(t.longMemories)
    .where(and(eq(t.longMemories.mode, 'long'), isNotNull(t.longMemories.sessionId)))
    .all();
  return new Set(rows.flatMap((r) => r.id ?? []));
}

/**
 * The files listSessions reads beside the store: the transcripts of the sessions that run or ran
 * lately, whose unread end may hold a newer cache mark.
 */
export function listSessionsFiles(db: Db, now = Date.now()): string[] {
  return db
    .select({ path: t.transcripts.path })
    .from(t.transcripts)
    .innerJoin(t.sessions, eq(t.sessions.id, t.transcripts.sessionId))
    .where(
      and(
        isNull(t.transcripts.agentId),
        or(
          isNull(t.sessions.status),
          ne(t.sessions.status, 'ended'),
          gt(t.sessions.updatedAt, now - FRESH_WINDOW_MS),
        ),
      ),
    )
    .all()
    .map((r) => r.path);
}

// ------------------------------------------------------------------ backfill

export interface ReindexResult {
  /** Image items looked at. */
  scanned: number;
  thumbnails: number;
  dimensions: number;
}

/** Gives image items stored before thumbnails existed their thumbnail and size. */
export async function reindex(db: Db, log?: (line: string) => void): Promise<ReindexResult> {
  const result: ReindexResult = { scanned: 0, thumbnails: 0, dimensions: 0 };
  const rows = db
    .select()
    .from(t.items)
    .where(
      and(
        eq(t.items.kind, 'image'),
        isNotNull(t.items.objectKey),
        or(isNull(t.items.thumbKey), isNull(t.items.width), isNull(t.items.thumbWidth)),
      ),
    )
    .orderBy(asc(t.items.id))
    .all();
  for (const row of rows) {
    const path = row.objectKey ? objectPath(row.objectKey) : null;
    if (!row.objectKey || !path || !existsSync(path)) continue;
    result.scanned++;
    const set: Partial<ItemRow> = {};
    if (row.width === null) {
      const size = await imageSize(path);
      if (size) {
        set.width = size.width;
        set.height = size.height;
        result.dimensions++;
      }
    }
    if (row.thumbKey === null) {
      const objectKey = row.objectKey;
      await withTempDir(async (tmp) => {
        const thumb = await imageThumbnail(path, join(tmp, 'thumb.jpg'));
        if (!thumb) return;
        const measured = await imageSize(thumb);
        set.thumbKey = putCompanion(db, objectKey, thumb, 'thumb');
        set.thumbWidth = measured?.width ?? null;
        set.thumbHeight = measured?.height ?? null;
        result.thumbnails++;
      });
    } else if (row.thumbWidth === null) {
      const thumbPath = objectPath(row.thumbKey);
      const measured = thumbPath && existsSync(thumbPath) ? await imageSize(thumbPath) : null;
      if (measured) {
        set.thumbWidth = measured.width;
        set.thumbHeight = measured.height;
      }
    }
    if (Object.keys(set).length > 0) {
      db.update(t.items).set(set).where(eq(t.items.id, row.id)).run();
      log?.(`#${row.id} ${set.thumbKey ? 'thumbnail' : 'size'} ${row.title ?? row.objectKey}`);
    }
  }
  return result;
}
