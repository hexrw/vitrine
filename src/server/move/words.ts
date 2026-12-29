// What the two computers say to each other about a move (docs/computers.md, "Moving a session"), and
// the one reader of it: what comes over the link was written by another computer, so every field is
// checked before it is used, and a sentence of its is cut to a length and shown as text.
import { isAbsolute } from 'node:path';
import { plainText } from '../../core/computer.ts';
import { isLevel } from '../../core/computers.ts';
import { insidePath, type Part } from '../../core/move/parts.ts';
import type { TargetFacts } from '../../core/move/plan.ts';
import { readStartOptions } from '../../shared/start-options.ts';

/** Every request of a move, on the computer it goes to. */
export const LINK_MOVES = '/api/link/moves';

/** What one move may bring in all, and one piece of a part. */
export const MOVE_MAX = 10_000_000_000;
export const PIECE_MAX = 4 << 20;
/** The pack's list is read whole. */
export const LIST_MAX = 32 << 20;
/** Kept free besides what arrives and is unpacked. */
export const SPARE_BYTES = 500_000_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isMoveId = (value: unknown): value is string =>
  typeof value === 'string' && UUID.test(value);
const SESSION = /^[\w-][\w.-]{0,199}$/;
export const isSession = (value: unknown): value is string =>
  typeof value === 'string' && SESSION.test(value);

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : {};
const text = (value: unknown, max = 4096): string | null =>
  typeof value === 'string' && value !== '' && value.length <= max && !value.includes('\0')
    ? value
    : null;
const whole = (value: unknown, max = Number.MAX_SAFE_INTEGER): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max
    ? value
    : null;
const path = (value: unknown): string | null => {
  const given = text(value);
  return given !== null && isAbsolute(given) ? given : null;
};
const said = (value: unknown, max = 400): string | null => {
  const plain = plainText(value, max);
  return plain === '' ? null : plain;
};
const oneOf = <T extends string>(value: unknown, all: readonly T[]): T | null =>
  all.find((one) => one === value) ?? null;

// ------------------------------------------------------------------ step 0: asked, and answered

/** What the other computer has to know to say what a move would find there. */
export interface FactsAsk {
  session: string;
  /** The folder the person named there. */
  folder: string | null;
  /** The working tree's root or the plain folder here, and where that lies in the home folder. */
  top: string;
  fromHome: string | null;
  kind: 'git' | 'folder' | null;
  origin: string | null;
  /** The worktree Claude Code made for it. */
  worktree: string | null;
}

export interface FactsSaid {
  facts: TargetFacts;
  /** The transcript it holds of a session that left it: whether it is the beginning of the one here. */
  copy: Part | null;
}

export function readFactsAsk(value: unknown): FactsAsk | null {
  const v = fields(value);
  const top = path(v.top);
  if (!isSession(v.session) || top === null) return null;
  const fromHome = text(v.fromHome);
  return {
    session: v.session,
    folder: text(v.folder),
    top,
    fromHome: insidePath(fromHome) ? fromHome : null,
    kind: oneOf(v.kind, ['git', 'folder'] as const),
    origin: text(v.origin),
    worktree: path(v.worktree),
  };
}

const readPart = (value: unknown): Part | null => {
  const v = fields(value);
  const [name, size, sha256] = [text(v.name, 200), whole(v.size), text(v.sha256, 64)];
  return name !== null && size !== null && sha256 !== null && /^[0-9a-f]{64}$/.test(sha256)
    ? { name, size, sha256 }
    : null;
};

export function readFactsSaid(value: unknown, name: string): FactsSaid | null {
  const v = fields(value);
  const f = fields(v.facts);
  const folder = fields(f.folder);
  const at = path(folder.path);
  const state = oneOf(folder.state, [
    'free',
    'left',
    'changed',
    'copied',
    'taken',
    'shut',
  ] as const);
  const conversation = oneOf(f.conversation, [
    'none',
    'beginning',
    'diverged',
    'other',
    'two-others',
  ] as const);
  const record = oneOf(f.record, ['none', 'left', 'own'] as const);
  if (!isLevel(f.level) || at === null || !state || !conversation || !record) return null;
  const repo = fields(f.repository);
  const there = path(repo.path);
  return {
    facts: {
      name,
      level: f.level,
      claude: said(f.claude, 100),
      signedIn: f.signedIn !== false,
      account: said(f.account, 100),
      repository:
        repo.state === 'there' && there !== null
          ? { state: 'there', path: there }
          : repo.state === 'missing'
            ? { state: 'missing' }
            : null,
      folder: { path: at, state },
      freeBytes: whole(f.freeBytes),
      folds: f.folds === true,
      conversation,
      elsewhere: f.elsewhere === true,
      record,
      worktreeExists: f.worktreeExists === true,
      defaults: readStartOptions(JSON.stringify(fields(f.defaults))),
    },
    copy: readPart(v.copy),
  };
}

// ------------------------------------------------------------------ step 5: opened

export interface OpenAsk {
  id: string;
  session: string;
  count: number;
  title: string;
  /** The folder to make there. */
  top: string;
  origin: string | null;
  /** Everything that comes. */
  bytes: number;
  /** pack.json, which comes first and names the rest. */
  list: Part;
}

export function readOpenAsk(value: unknown): OpenAsk | null {
  const v = fields(value);
  const top = path(v.top);
  const [count, bytes, list] = [whole(v.count, 1_000_000), whole(v.bytes), readPart(v.list)];
  if (!isMoveId(v.id) || !isSession(v.session) || top === null) return null;
  if (count === null || count < 1 || bytes === null || list === null) return null;
  const title = said(v.title, 200) ?? v.session;
  return { id: v.id, session: v.session, count, title, top, origin: text(v.origin), bytes, list };
}

// ------------------------------------------------------------------ how far it is there

/**
 * receiving: the parts come in; unpacking; unpacked: it may be started; starting; arrived: it runs
 * there, for good; undoing, undone: it did not, and will not.
 */
export const FAR_STATES = [
  'receiving',
  'unpacking',
  'unpacked',
  'starting',
  'arrived',
  'undoing',
  'undone',
] as const;
export type FarState = (typeof FAR_STATES)[number];

/** What every route of one move answers. */
export interface MoveSaid {
  state: FarState;
  /** How many bytes of each part are there. */
  parts: Record<string, number>;
  /** Why it was taken back, in words. */
  why: string | null;
  waits: 'trust' | null;
  /** What was not the same there, or had nothing to go to: words for the person. */
  notes: string[];
}

export function readMoveSaid(value: unknown): MoveSaid | null {
  const v = fields(value);
  const state = oneOf(v.state, FAR_STATES);
  if (state === null) return null;
  const parts: Record<string, number> = {};
  for (const [name, size] of Object.entries(fields(v.parts)).slice(0, 20)) {
    const n = whole(size);
    if (n !== null) parts[name] = n;
  }
  const notes = (Array.isArray(v.notes) ? v.notes : []).slice(0, 50).flatMap((n) => said(n) ?? []);
  return { state, parts, why: said(v.why), waits: v.waits === 'trust' ? 'trust' : null, notes };
}
