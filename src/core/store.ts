// Vitrine store: one SQLite file plus a plain folder of files.
//
//   vitrine.db                  sessions, items, objects (the index of files/)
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
import { and, asc, count, desc, eq, isNotNull, isNull, max, or } from 'drizzle-orm';
import {
  ITEM_KINDS,
  type Item,
  type ItemKind,
  type ItemMeta,
  type ItemPatch,
  type Session,
  type SessionCard,
  type SessionStatus,
} from '../shared/types.ts';
import { activityBriefs } from './activity.ts';
import type { Db } from './db.ts';
import { imageSize, imageThumbnail, videoDuration, videoPoster } from './media.ts';
import { filesDir, HOST } from './paths.ts';
import * as t from './schema.ts';

type SessionRow = typeof t.sessions.$inferSelect;
type ItemRow = typeof t.items.$inferSelect;

export const nowMs = () => Date.now();

// ------------------------------------------------------------------ sessions

export function deriveProject(cwd: string | null | undefined): string | null {
  if (!cwd) return null;
  let path = cwd.replace(/\/+$/, '');
  path = /^(.*?)\/\.claude\/worktrees\/[^/]+/.exec(path)?.[1] ?? path;
  path = /^(.*?)\/(?:worktrees|\.worktrees)\/[^/]+$/.exec(path)?.[1] ?? path;
  return basename(path) || path || null;
}

export function deriveTicket(
  name: string | null | undefined,
  cwd: string | null | undefined,
): string | null {
  const fromName = /\b([A-Z][A-Z0-9]{1,9}-\d+)\b/.exec(name ?? '');
  if (fromName?.[1]) return fromName[1];
  const fromCwd = /\/worktrees\/([A-Za-z]{2,10}-\d+)/.exec(cwd ?? '');
  return fromCwd?.[1] ? fromCwd[1].toUpperCase() : null;
}

const STATUSES: readonly SessionStatus[] = ['busy', 'waiting', 'idle', 'ended'];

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
  };
}

export function getSession(db: Db, sessionId: string): Session | null {
  const row = db.select().from(t.sessions).where(eq(t.sessions.id, sessionId)).get();
  return row ? toSession(row) : null;
}

/** Makes sure a row exists for a session that is posting to the store. */
export function ensureSession(
  db: Db,
  sessionId: string,
  { cwd = null, name = null }: { cwd?: string | null; name?: string | null } = {},
): void {
  const row = db.select().from(t.sessions).where(eq(t.sessions.id, sessionId)).get();
  const ts = nowMs();
  if (!row) {
    db.insert(t.sessions)
      .values({
        id: sessionId,
        name,
        cwd,
        project: deriveProject(cwd),
        ticket: deriveTicket(name, cwd),
        status: 'idle',
        host: HOST,
        startedAt: ts,
        updatedAt: ts,
      })
      .run();
    return;
  }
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

/** Returns false when there is no such session. */
export function setSession(db: Db, sessionId: string, fields: SessionFields): boolean {
  const set: Partial<SessionRow> = {};
  for (const key of ['name', 'ticket', 'prUrl', 'summary', 'branch', 'project'] as const) {
    const value = fields[key];
    if (value !== undefined) set[key] = blankToNull(value);
  }
  if (fields.archived !== undefined) set.archived = fields.archived ? 1 : 0;
  if (Object.keys(set).length === 0) return getSession(db, sessionId) !== null;
  const updated = db
    .update(t.sessions)
    .set(set)
    .where(eq(t.sessions.id, sessionId))
    .returning({ id: t.sessions.id })
    .all();
  return updated.length > 0;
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

function withTempDir<T>(fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'vitrine-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Adds an item, copying its files in. Returns the new item's id. */
export function addItem(db: Db, sessionId: string, input: NewItem): number {
  if (!ITEM_KINDS.includes(input.kind))
    throw new Error(`unknown kind ${JSON.stringify(input.kind)}`);
  const media = Boolean(input.src) && (input.kind === 'video' || input.kind === 'image');
  return media
    ? withTempDir((tmp) => insertItem(db, sessionId, input, tmp))
    : insertItem(db, sessionId, input, null);
}

function insertItem(db: Db, sessionId: string, input: NewItem, tmp: string | null): number {
  const { kind, src } = input;
  const meta: ItemMeta = { ...(input.meta ?? {}) };
  // Slow media work happens before the write transaction opens.
  let poster = input.poster ?? null;
  let thumb: string | null = null;
  let size: { width: number; height: number } | null = null;
  if (tmp && src && kind === 'video') {
    if (input.poster === undefined) poster = videoPoster(src, join(tmp, 'poster.jpg'));
    if (meta.duration === undefined) meta.duration = videoDuration(src);
  }
  if (tmp && src && kind === 'image') {
    size = imageSize(src);
    thumb = imageThumbnail(src, join(tmp, 'thumb.jpg'));
  }
  return db.sqlite.transaction(() => {
    const objectKey = src ? putObject(db, sessionId, src, input.title) : null;
    let posterKey: string | null = null;
    if (poster) {
      posterKey = objectKey
        ? putCompanion(db, objectKey, poster, 'poster')
        : putObject(db, sessionId, poster, `${input.title || 'poster'}-poster`);
    }
    const thumbKey = thumb && objectKey ? putCompanion(db, objectKey, thumb, 'thumb') : null;
    const ts = nowMs();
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
        createdAt: ts,
      })
      .returning({ id: t.items.id })
      .get();
    db.update(t.sessions).set({ updatedAt: ts }).where(eq(t.sessions.id, sessionId)).run();
    return row.id;
  })();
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

/** Removes an item and every file it owns. Returns false when there is no such item. */
export function deleteItem(db: Db, itemId: number): boolean {
  const row = db.select().from(t.items).where(eq(t.items.id, itemId)).get();
  if (!row) return false;
  db.sqlite.transaction(() => {
    for (const key of [row.objectKey, row.posterKey, row.thumbKey]) {
      if (key) removeObject(db, key);
    }
    db.delete(t.items).where(eq(t.items.id, itemId)).run();
  })();
  return true;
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
  };
}

/** A session's items, oldest first. */
export function sessionItems(db: Db, sessionId: string): Item[] {
  return db
    .select({ item: t.items, size: t.objects.size })
    .from(t.items)
    .leftJoin(t.objects, eq(t.objects.key, t.items.objectKey))
    .where(eq(t.items.sessionId, sessionId))
    .orderBy(asc(t.items.createdAt), asc(t.items.id))
    .all()
    .map(({ item, size }) => toItem(item, size));
}

const COVERS = 4;

/** Every session with its item counts and cover images, most recently active first. */
export function listSessions(db: Db): SessionCard[] {
  const stats = new Map<string, { counts: SessionCard['counts']; lastItemAt: number }>();
  const grouped = db
    .select({
      sessionId: t.items.sessionId,
      kind: t.items.kind,
      n: count(),
      last: max(t.items.createdAt),
    })
    .from(t.items)
    .groupBy(t.items.sessionId, t.items.kind)
    .all();
  for (const row of grouped) {
    const entry = stats.get(row.sessionId) ?? { counts: {}, lastItemAt: 0 };
    entry.counts[toKind(row.kind)] = (entry.counts[toKind(row.kind)] ?? 0) + row.n;
    entry.lastItemAt = Math.max(entry.lastItemAt, row.last ?? 0);
    stats.set(row.sessionId, entry);
  }

  const covers = new Map<string, string[]>();
  const pictures = db
    .select({
      sessionId: t.items.sessionId,
      kind: t.items.kind,
      objectKey: t.items.objectKey,
      posterKey: t.items.posterKey,
      thumbKey: t.items.thumbKey,
    })
    .from(t.items)
    .where(
      or(
        and(eq(t.items.kind, 'image'), isNotNull(t.items.objectKey)),
        and(eq(t.items.kind, 'video'), isNotNull(t.items.posterKey)),
      ),
    )
    .orderBy(desc(t.items.createdAt), desc(t.items.id))
    .all();
  for (const row of pictures) {
    const list = covers.get(row.sessionId) ?? [];
    const key = row.kind === 'image' ? (row.thumbKey ?? row.objectKey) : row.posterKey;
    if (key && list.length < COVERS) list.push(key);
    covers.set(row.sessionId, list);
  }

  const briefs = activityBriefs(db);
  const activity = (card: SessionCard) => Math.max(card.updatedAt ?? 0, card.lastItemAt);
  return db
    .select()
    .from(t.sessions)
    .all()
    .map((row) => ({
      ...toSession(row),
      counts: stats.get(row.id)?.counts ?? {},
      lastItemAt: stats.get(row.id)?.lastItemAt ?? 0,
      covers: covers.get(row.id) ?? [],
      activity: briefs.get(row.id) ?? null,
    }))
    .sort((a, b) => activity(b) - activity(a));
}

// ------------------------------------------------------------------ backfill

export interface ReindexResult {
  /** Image items looked at. */
  scanned: number;
  thumbnails: number;
  dimensions: number;
}

/** Gives image items stored before thumbnails existed their thumbnail and size. */
export function reindex(db: Db, log?: (line: string) => void): ReindexResult {
  const result: ReindexResult = { scanned: 0, thumbnails: 0, dimensions: 0 };
  const rows = db
    .select()
    .from(t.items)
    .where(
      and(
        eq(t.items.kind, 'image'),
        isNotNull(t.items.objectKey),
        or(isNull(t.items.thumbKey), isNull(t.items.width)),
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
      const size = imageSize(path);
      if (size) {
        set.width = size.width;
        set.height = size.height;
        result.dimensions++;
      }
    }
    if (row.thumbKey === null) {
      const objectKey = row.objectKey;
      withTempDir((tmp) => {
        const thumb = imageThumbnail(path, join(tmp, 'thumb.jpg'));
        if (!thumb) return;
        set.thumbKey = putCompanion(db, objectKey, thumb, 'thumb');
        result.thumbnails++;
      });
    }
    if (Object.keys(set).length > 0) {
      db.update(t.items).set(set).where(eq(t.items.id, row.id)).run();
      log?.(`#${row.id} ${set.thumbKey ? 'thumbnail' : 'size'} ${row.title ?? row.objectKey}`);
    }
  }
  return result;
}
