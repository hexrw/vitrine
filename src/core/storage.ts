// Disk use: what the database and the files folder take, by session, project
// and kind, the largest items, the trash, and what a cleanup would free; and
// the retention setting for old videos, which moves them to the trash (the
// hourly purge in serve.ts), never deleting anything itself.
import { type Dirent, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { and, count, eq, isNull, lt } from 'drizzle-orm';
import {
  ITEM_KINDS,
  type ItemKind,
  type StorageGroup,
  type StorageItem,
  type StorageResponse,
} from '../shared/types.ts';
import { databaseFiles } from './data-sqlite.ts';
import type { Db } from './db.ts';
import { filesDir } from './paths.ts';
import * as t from './schema.ts';
import { getSettings } from './settings.ts';
import { trashItem } from './store.ts';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** Every file under a folder: its path relative to it (with /) and its size. */
export function walkFiles(root: string): Map<string, number> {
  const found = new Map<string, number>();
  const walk = (dir: string) => {
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) {
        try {
          found.set(relative(root, path).split(sep).join('/'), statSync(path).size);
        } catch {
          // gone meanwhile
        }
      }
    }
  };
  walk(root);
  return found;
}

const toKind = (kind: string): ItemKind => ITEM_KINDS.find((k) => k === kind) ?? 'file';

/** Videos the retention setting sends to the trash now: old enough, not trashed, not of a pinned session. */
function expiredVideos(db: Db, now: number): { id: number }[] {
  const days = getSettings(db).videoRetentionDays ?? null;
  if (days === null) return [];
  return db
    .select({ id: t.items.id })
    .from(t.items)
    .innerJoin(t.sessions, eq(t.sessions.id, t.items.sessionId))
    .where(
      and(
        eq(t.items.kind, 'video'),
        isNull(t.items.trashedAt),
        isNull(t.sessions.pinnedAt),
        lt(t.items.createdAt, now - days * DAY_MS),
      ),
    )
    .all();
}

/** Moves videos older than the retention setting to the trash; how many went. Off by default. */
export function applyVideoRetention(db: Db, now = Date.now()): number {
  let moved = 0;
  for (const { id } of expiredVideos(db, now)) if (trashItem(db, id)) moved++;
  return moved;
}

export function storageReport(db: Db, now = Date.now()): StorageResponse {
  const settings = getSettings(db);
  const files = walkFiles(filesDir());
  const sizes = new Map(
    db
      .select({ key: t.objects.key, size: t.objects.size })
      .from(t.objects)
      .all()
      .map((o) => [o.key, o.size ?? 0]),
  );
  const rows = db
    .select({
      item: {
        id: t.items.id,
        sessionId: t.items.sessionId,
        kind: t.items.kind,
        title: t.items.title,
        objectKey: t.items.objectKey,
        posterKey: t.items.posterKey,
        thumbKey: t.items.thumbKey,
        createdAt: t.items.createdAt,
        trashedAt: t.items.trashedAt,
      },
      sessionName: t.sessions.name,
      projectId: t.sessions.projectId,
      projectName: t.projects.name,
    })
    .from(t.items)
    .innerJoin(t.sessions, eq(t.sessions.id, t.items.sessionId))
    .leftJoin(t.projects, eq(t.projects.id, t.sessions.projectId))
    .all();
  const used = new Set<string>();
  const bytesOf = (keys: (string | null)[]) => {
    let total = 0;
    for (const key of keys) {
      if (!key) continue;
      used.add(key);
      total += files.get(key) ?? sizes.get(key) ?? 0;
    }
    return total;
  };
  const groups = {
    session: new Map<string, StorageGroup>(),
    project: new Map<string, StorageGroup>(),
    kind: new Map<string, StorageGroup>(),
  };
  const add = (
    map: Map<string, StorageGroup>,
    key: string,
    label: string | null,
    bytes: number,
  ) => {
    const g = map.get(key) ?? { key, label, bytes: 0, items: 0 };
    g.bytes += bytes;
    g.items++;
    map.set(key, g);
  };
  const days = settings.trashRetentionDays;
  const trash = { items: 0, bytes: 0, expiringItems: 0, expiringBytes: 0 };
  const items: StorageItem[] = [];
  const bytesById = new Map<number, number>();
  for (const { item, sessionName, projectId, projectName } of rows) {
    const bytes = bytesOf([item.objectKey, item.posterKey, item.thumbKey]);
    bytesById.set(item.id, bytes);
    items.push({
      itemId: item.id,
      sessionId: item.sessionId,
      sessionName,
      kind: toKind(item.kind),
      title: item.title,
      bytes,
      createdAt: item.createdAt ?? 0,
      trashed: item.trashedAt !== null,
    });
    if (item.trashedAt !== null) {
      trash.items++;
      trash.bytes += bytes;
      if (item.trashedAt + days * DAY_MS <= now + HOUR_MS) {
        trash.expiringItems++;
        trash.expiringBytes += bytes;
      }
      continue;
    }
    add(groups.session, item.sessionId, sessionName, bytes);
    add(groups.project, projectId ?? 'none', projectName, bytes);
    add(groups.kind, item.kind, null, bytes);
  }
  let orphanFiles = 0;
  let orphanBytes = 0;
  let filesBytes = 0;
  for (const [key, size] of files) {
    filesBytes += size;
    if (!used.has(key)) {
      orphanFiles++;
      orphanBytes += size;
    }
  }
  const expired = expiredVideos(db, now);
  const byBytes = (a: { bytes: number }, b: { bytes: number }) => b.bytes - a.bytes;
  const database = databaseFiles(db.sqlite.filename);
  return {
    databaseBytes: database.total,
    databaseFiles: { main: database.main, wal: database.wal, shm: database.shm },
    filesBytes,
    orphanFiles,
    orphanBytes,
    bySession: [...groups.session.values()].sort(byBytes).slice(0, 50),
    byProject: [...groups.project.values()].sort(byBytes),
    byKind: [...groups.kind.values()].sort(byBytes),
    largest: items.sort(byBytes).slice(0, 20),
    trash,
    cleanup: {
      trashBytes: trash.bytes,
      videoRetentionDays: settings.videoRetentionDays ?? null,
      videos: expired.length,
      videoBytes: expired.reduce((sum, v) => sum + (bytesById.get(v.id) ?? 0), 0),
    },
    archivedSessions:
      db.select({ n: count() }).from(t.sessions).where(eq(t.sessions.archived, 1)).get()?.n ?? 0,
    now,
  };
}
