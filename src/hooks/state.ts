// What the hooks remember per session, as small files under
// <VITRINE_HOME>/hooks/<session-id>/, so a hook needs no database for it:
//
//   n-<hash>.json   a target changed outside version control that was noticed
//                   (and reminded about) once: { target, where, what, at }
//   classify        the classifier was started for the session: { at, attempt },
//                   or 'typed already'; classify-2, classify-3 for later runs
//   classified.json what the newest run answered: { type, verdict, attempt, ms,
//                   costUsd, error }
//   announced       the session was told what run 1 chose; announced-2... for later runs
//   told-improve, improve-correction-1/-2, improve-failure, fail-<hash>
//                   the improvements' nudges (src/hooks/improve.ts)
//   overlap-<hash>  the session was told that another one changes this file (src/hooks/overlap.ts)
//
// Creating a file with the 'wx' flag is what makes "once" hold when hooks run
// in parallel: only one of them gets to create it.
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { homeDir } from '../core/paths.ts';

export const hooksDir = () => join(homeDir(), 'hooks');

const usable = (sid: string) => /^[\w.-]+$/.test(sid) && !/^\.+$/.test(sid);

function sessionDir(sid: string): string {
  if (!usable(sid)) throw new Error(`not a usable session id: ${JSON.stringify(sid)}`);
  return join(hooksDir(), sid);
}

/** Creates the file unless it exists. True when this call created it. */
export function claim(sid: string, name: string, content = ''): boolean {
  const dir = sessionDir(sid);
  mkdirSync(dir, { recursive: true });
  try {
    writeFileSync(join(dir, name), content, { flag: 'wx' });
    return true;
  } catch {
    return false;
  }
}

/** Where a session's state of that name is kept; null for an id that names no folder. */
export const stateFile = (sid: string, name: string): string | null =>
  usable(sid) ? join(sessionDir(sid), name) : null;

export function readState(sid: string, name: string): string | null {
  if (!usable(sid)) return null;
  try {
    return readFileSync(join(sessionDir(sid), name), 'utf8');
  } catch {
    return null;
  }
}

export function writeState(sid: string, name: string, content: string): void {
  const dir = sessionDir(sid);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), content);
}

/**
 * Adds one line to the file and returns how many lines it holds now. Appends are atomic, so hooks
 * running in parallel each count their own line.
 */
export function appendState(sid: string, name: string, line: string): number {
  const dir = sessionDir(sid);
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, name), `${line.replace(/\n/g, ' ')}\n`);
  return readFileSync(join(dir, name), 'utf8').split('\n').filter(Boolean).length;
}

export interface Noticed {
  target: string;
  where: string;
  what: string;
  at: number;
}

const noticeFile = (target: string) =>
  `n-${createHash('sha256').update(target).digest('hex').slice(0, 16)}.json`;

/** Records a noticed target. True the first time this session notices it. */
export function claimNotice(sid: string, notice: Omit<Noticed, 'at'>): boolean {
  return claim(sid, noticeFile(notice.target), JSON.stringify({ ...notice, at: Date.now() }));
}

/** Every target noticed in a session, oldest first. */
export function readNoticed(sid: string): Noticed[] {
  if (!usable(sid)) return [];
  let names: string[];
  try {
    names = readdirSync(sessionDir(sid)).filter((n) => n.startsWith('n-'));
  } catch {
    return [];
  }
  const out: Noticed[] = [];
  for (const name of names) {
    try {
      const v: unknown = JSON.parse(readFileSync(join(sessionDir(sid), name), 'utf8'));
      if (!v || typeof v !== 'object') continue;
      const r = v as Record<string, unknown>;
      if (typeof r.target !== 'string' || typeof r.where !== 'string') continue;
      out.push({
        target: r.target,
        where: r.where,
        what: typeof r.what === 'string' ? r.what : r.target,
        at: typeof r.at === 'number' ? r.at : 0,
      });
    } catch {
      // a half-written file is read again next time
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

const DAY_MS = 86_400_000;

/** Removes the state of sessions not touched for `days` days. */
export function pruneStates(days = 30, now = Date.now()): number {
  let names: string[];
  try {
    names = readdirSync(hooksDir());
  } catch {
    return 0;
  }
  let removed = 0;
  for (const name of names) {
    const dir = join(hooksDir(), name);
    try {
      if (now - statSync(dir).mtimeMs < days * DAY_MS) continue;
      rmSync(dir, { recursive: true, force: true });
      removed++;
    } catch {
      // gone already
    }
  }
  return removed;
}
