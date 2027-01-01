// What a linked computer says of its sessions, as this one takes it (docs/computers.md, "Text from
// another computer"): the other one may be the one that was broken into. Every row is read field by
// field, its words on one line, clipped and without control characters; what this build does not
// know is left out, and a path is one of the two a session's page can have. The last rows heard are
// kept in `<data>/links/<id>.json` (0600), a cache: what is shown dimmed while the computer is away.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isComputerId, plainText, readComputer } from '../../core/computer.ts';
import { homeDir } from '../../core/paths.ts';
import type { Computer, LinkedSession, LinkMine } from '../../shared/types.ts';
import { readMine } from './heard-mine.ts';

/** More rows than a computer sends (ROWS_MAX, board.ts) are not read. */
const ROWS_READ = 1000;
const KEY = /^[hs]:[\w.-]{1,128}$/;
const PATH = /^\/(sessions|s)\/[\w.-]{1,128}$/;
const ID = /^[\w.-]{1,128}$/;

const words = (value: unknown, max: number): string | null => plainText(value, max) || null;
const time = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
const id = (value: unknown): string | null =>
  typeof value === 'string' && ID.test(value) ? value : null;

/** One row, or null when it is none that can be shown and opened. */
export function readRow(value: unknown): LinkedSession | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.key !== 'string' || !KEY.test(v.key)) return null;
  if (typeof v.path !== 'string' || !PATH.test(v.path)) return null;
  return {
    key: v.key,
    hostedId: id(v.hostedId),
    sessionId: id(v.sessionId),
    title: words(v.title, 200) ?? v.key.slice(2, 10),
    project: words(v.project, 120),
    remote: words(v.remote, 200),
    branch: words(v.branch, 200),
    ticket: words(v.ticket, 60),
    state: words(v.state, 20) ?? 'ended',
    status: words(v.status, 20),
    waitingFor: words(v.waitingFor, 200),
    needsYou: v.needsYou === true,
    statusAt: time(v.statusAt),
    updatedAt: time(v.updatedAt) ?? 0,
    cacheUntil: time(v.cacheUntil),
    ...(v.long === true ? { long: true as const } : {}),
    path: v.path,
  };
}

export interface HeardBoard {
  computer: Computer;
  daemon: boolean;
  sessions: LinkedSession[];
}

/** A board as it came, checked; null when it is none. */
export function readBoard(value: unknown): HeardBoard | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  const computer = readComputer(v.computer);
  if (computer === null || !Array.isArray(v.sessions)) return null;
  const seen = new Set<string>();
  const sessions: LinkedSession[] = [];
  for (const given of v.sessions.slice(0, ROWS_READ)) {
    const row = readRow(given);
    if (row === null || seen.has(row.key)) continue;
    seen.add(row.key);
    sessions.push(row);
  }
  return { computer, daemon: v.daemon === true, sessions };
}

// ------------------------------------------------------------------ the last rows heard

export interface Kept {
  /** When they were last known to be right (this computer's clock); 0: only `mine` was heard. */
  at: number;
  daemon: boolean;
  sessions: LinkedSession[];
  /** What waits there, when it said. */
  mine: HeardMine | null;
}

export interface HeardMine {
  /** When it was last known to be right (this computer's clock). */
  at: number;
  /** The other computer's clock less this one's, as it answered. */
  ahead: number;
  said: LinkMine;
}

function keptMine(value: unknown): HeardMine | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  const at = time(v.at);
  const said = readMine(v.said);
  if (at === null || said === null) return null;
  return { at, ahead: typeof v.ahead === 'number' ? v.ahead : 0, said };
}

export const linksFolder = (home = homeDir()): string => join(home, 'links');
const keptFile = (computer: string, home?: string): string | null =>
  isComputerId(computer) ? join(linksFolder(home), `${computer}.json`) : null;

export function readKept(computer: string, home?: string): Kept | null {
  const path = keptFile(computer, home);
  if (path === null) return null;
  try {
    const v = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    const at = time(v.at);
    if (at === null || !Array.isArray(v.sessions)) return null;
    const sessions = v.sessions.map(readRow).filter((row) => row !== null);
    return { at, daemon: v.daemon === true, sessions, mine: keptMine(v.mine) };
  } catch {
    return null;
  }
}

export function writeKept(computer: string, kept: Kept, home?: string): void {
  const path = keptFile(computer, home);
  if (path === null) return;
  mkdirSync(linksFolder(home), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(kept), { mode: 0o600 });
  renameSync(temporary, path);
}

/** The link is over: what was heard goes with it. */
export function dropKept(computer: string, home?: string): void {
  const path = keptFile(computer, home);
  if (path !== null) rmSync(path, { force: true });
}
