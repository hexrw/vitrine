// The sessions the New session dialog's Resume tab lists: every session in Claude Code's own
// transcripts on this machine, found as `claude --resume` finds them (<claude dir>/projects/
// <folder>/<id>.jsonl), whether the board has it or not, with what the board knows of it, where it
// resumes here, and why it is held back when it is (HostedResumableHeld in src/shared/types.ts).
//
// A transcript is never read whole: its head up to the first prompt a person typed (at most
// 1 MiB) and its last 128 KiB, where Claude Code writes the titles, the folder and the worktree
// state again after each turn. What was read is kept per file until its size or time changes;
// a file that only grew has its tail read again. Prompt counts come from the board's index when
// it has the session, else from Claude Code's prompt history (<claude dir>/history.jsonl, a line
// per prompt typed, read on from where it was last read). Nothing is written.
//
// Where a session resumes: the folder it last worked in while that is there (a transcript says
// `relocated` when the session left a worktree that was then removed); else, for a worktree that
// is gone (under .claude/worktrees, or elsewhere when the board knows it as a project's worktree),
// its repository's checkout; else the closest folder of a known project holding it. A session
// whose Claude runs in another process now is held back as running there, even when a Vitrine
// terminal has it asleep.
// Claude Code finds a session by id from any folder (the folder's project and its worktrees first,
// then every other project), and resumes one whose worktree is gone in the folder it is started in.
import { type Dirent, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import type {
  HostedResumable,
  HostedResumableHeld,
  HostedResumableResponse,
} from '../shared/types.ts';
import type { Db } from './db.ts';
import { deriveTicket } from './derive.ts';
import { isHousekeeping, SUBSTANTIAL } from './extract.ts';
import { claudeDir, HOST } from './paths.ts';
import { throwawayFolder } from './projects.ts';
import { excerpt } from './redact.ts';
import { isVitrineFolder, readLive } from './sessions.ts';
import {
  AGENT_FOLDER,
  type Refs,
  repositoryRefs,
  resumableSessions,
  usableFolder,
  WORKTREES_DIR,
} from './start.ts';
import { sessionLine } from './transcript.ts';
import { whereSoon } from './where-running.ts';

const HEAD_STEPS = [64 << 10, 256 << 10, 1 << 20];
const TAIL = 128 << 10;
const PROMPT_MAX = 240;
const SUMMARY_MAX = 240;

/** What the head and the tail of one transcript say. */
export interface Facts {
  size: number;
  mtime: number;
  // the head
  firstCwd: string | null;
  entrypoint: string | null;
  /** The first prompt typed (secrets masked), and its slash command if it was one. */
  firstPrompt: string | null;
  firstCommand: string | null;
  prompted: boolean;
  headTitle: string | null;
  // the tail
  /** The folder it is in at the end: the last line's folder, or where it was relocated to. */
  place: string | null;
  /** The worktrees it worked in, the latest last. */
  worktrees: string[];
  customTitle: string | null;
  aiTitle: string | null;
  summary: string | null;
  branch: string | null;
  /** The branch each worktree it worked in had checked out, the last seen there. */
  treeBranches: Record<string, string>;
  /** The last substantial reply in the tail (the report a person reads), secrets masked. */
  reply: string | null;
  /** Claude Code's own recaps in the tail (away summaries), the latest last. */
  recaps: string[];
  /** The last prompt or reply, else the last line with a time. */
  lastAt: number | null;
}

const cache = new Map<string, Facts>();
const REPLY_MAX = 20_000;
const RECAPS = 3;

/** `<checkout>/.claude/worktrees/<name>` of a folder in a Claude Code worktree; else null. */
function worktreeOf(path: string | null): string | null {
  if (!path) return null;
  const marker = `/${WORKTREES_DIR}/`;
  const at = path.indexOf(marker);
  if (at < 0) return null;
  const name = path.slice(at + marker.length).split('/')[0];
  return name ? `${path.slice(0, at)}${marker}${name}` : null;
}

/** The checkout a Claude Code worktree is made in. */
const checkoutOf = (worktree: string) => worktree.slice(0, worktree.indexOf(`/${WORKTREES_DIR}/`));

async function slice(path: string, start: number, end: number): Promise<string> {
  try {
    return await Bun.file(path).slice(start, end).text();
  } catch {
    return '';
  }
}

/** The whole lines of a piece of a file: the cut one at either end dropped. */
function lines(text: string, cutStart: boolean, cutEnd: boolean): string[] {
  const all = text.split('\n');
  if (cutStart) all.shift();
  if (cutEnd) all.pop();
  return all.filter((l) => l.length > 0);
}

async function readHead(path: string, size: number, facts: Facts): Promise<void> {
  for (const step of HEAD_STEPS) {
    const end = Math.min(size, step);
    Object.assign(facts, {
      firstCwd: null,
      entrypoint: null,
      firstPrompt: null,
      firstCommand: null,
      prompted: false,
      headTitle: null,
      treeBranches: {},
    });
    for (const text of lines(await slice(path, 0, end), false, end < size)) {
      const line = sessionLine(text);
      if (!line || line.sidechain) continue;
      const tree = worktreeOf(line.cwd);
      if (tree && line.branch) facts.treeBranches[tree] = line.branch;
      facts.firstCwd ??= line.cwd;
      facts.entrypoint ??= line.entrypoint;
      facts.headTitle = line.customTitle ?? line.aiTitle ?? facts.headTitle;
      const prompt = line.prompt;
      if (!prompt || facts.prompted || (prompt.command && isHousekeeping(prompt.command))) continue;
      facts.prompted = true;
      facts.firstCommand = prompt.command;
      facts.firstPrompt = excerpt(prompt.text, PROMPT_MAX) || null;
    }
    if (facts.prompted || end === size) return;
  }
}

async function readTail(path: string, size: number, facts: Facts): Promise<void> {
  const start = Math.max(0, size - TAIL);
  let lastAny: number | null = null;
  let lastWork: number | null = null;
  const worktrees: string[] = [];
  const saw = (path: string | null) => {
    const tree = worktreeOf(path);
    if (!tree) return;
    const at = worktrees.indexOf(tree);
    if (at >= 0) worktrees.splice(at, 1);
    worktrees.push(tree);
  };
  saw(facts.firstCwd);
  Object.assign(facts, { place: null, customTitle: null, aiTitle: null, summary: null });
  // A reply is the text of one message, which comes one block a line.
  const said: { message: { id: string | null; text: string } | null; reply: string | null } = {
    message: null,
    reply: null,
  };
  const recaps: string[] = [];
  const flush = () => {
    if (said.message && said.message.text.length >= SUBSTANTIAL) said.reply = said.message.text;
    said.message = null;
  };
  const treeBranches = { ...facts.treeBranches };
  for (const text of lines(await slice(path, start, size), start > 0, false)) {
    const line = sessionLine(text);
    if (!line || line.sidechain) continue;
    if (line.at !== null) {
      lastAny = line.at;
      if (line.type === 'assistant' || line.prompt) lastWork = line.at;
    }
    if (line.relocated) facts.place = line.relocated;
    else if (line.cwd) facts.place = line.cwd;
    saw(line.cwd);
    if (line.worktree) saw(line.worktree);
    const tree = worktreeOf(line.cwd);
    if (tree && line.branch) treeBranches[tree] = line.branch;
    facts.customTitle = line.customTitle ?? facts.customTitle;
    facts.aiTitle = line.aiTitle ?? facts.aiTitle;
    facts.summary = line.summary ?? facts.summary;
    facts.branch = line.branch ?? facts.branch;
    if (line.recap) recaps.push(line.recap);
    if (line.reply) {
      const { messageId, text: block } = line.reply;
      if (said.message && messageId !== null && said.message.id === messageId) {
        said.message.text = `${said.message.text}\n\n${block}`;
      } else {
        flush();
        said.message = { id: messageId, text: block };
      }
    } else if (line.prompt) flush();
  }
  flush();
  facts.place ??= facts.firstCwd;
  facts.worktrees = worktrees;
  facts.treeBranches = treeBranches;
  facts.reply = said.reply ? excerpt(said.reply, REPLY_MAX, { keepLines: true }) : null;
  facts.recaps = recaps.slice(-RECAPS).map((r) => excerpt(r, SUMMARY_MAX * 4));
  facts.lastAt = lastWork ?? lastAny;
}

/** A transcript's facts: from the cache while the file is unchanged; a grown one's tail again. */
async function factsOf(path: string, size: number, mtime: number): Promise<Facts> {
  const known = cache.get(path);
  if (known && known.size === size && known.mtime === mtime) return known;
  const facts: Facts = known?.prompted && size > known.size ? { ...known } : blank();
  if (!facts.prompted) await readHead(path, size, facts);
  await readTail(path, size, facts);
  facts.size = size;
  facts.mtime = mtime;
  cache.set(path, facts);
  return facts;
}

const blank = (): Facts => ({
  size: 0,
  mtime: 0,
  firstCwd: null,
  entrypoint: null,
  firstPrompt: null,
  firstCommand: null,
  prompted: false,
  headTitle: null,
  place: null,
  worktrees: [],
  customTitle: null,
  aiTitle: null,
  summary: null,
  branch: null,
  treeBranches: {},
  reply: null,
  recaps: [],
  lastAt: null,
});

/** Every top-level transcript: <claude dir>/projects/<folder>/<session id>.jsonl. */
function transcripts(): { id: string; path: string; size: number; mtime: number }[] {
  const root = join(claudeDir(), 'projects');
  let folders: Dirent[];
  try {
    folders = readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const found: { id: string; path: string; size: number; mtime: number }[] = [];
  for (const folder of folders) {
    if (!folder.isDirectory()) continue;
    let names: string[];
    try {
      names = readdirSync(join(root, folder.name));
    } catch {
      continue;
    }
    for (const name of names) {
      if (!name.endsWith('.jsonl')) continue;
      const path = join(root, folder.name, name);
      try {
        const st = statSync(path);
        if (st.isFile()) {
          found.push({ id: name.slice(0, -6), path, size: st.size, mtime: st.mtimeMs });
        }
      } catch {
        // gone since the folder was listed
      }
    }
  }
  return found;
}

// --------------------------------------------------------- prompt history

/** What Claude Code's prompt history says, per session: the prompts typed (secrets masked). */
const history = { path: '', offset: 0, prompts: new Map<string, string[]>() };
const HISTORY_PROMPT_MAX = 1000;

/** The prompts typed per session, from Claude Code's history.jsonl, read on from where it was left. */
async function promptHistory(): Promise<Map<string, string[]>> {
  const path = join(claudeDir(), 'history.jsonl');
  let size: number;
  try {
    size = statSync(path).size;
  } catch {
    return new Map();
  }
  if (history.path !== path || size < history.offset) {
    Object.assign(history, { path, offset: 0, prompts: new Map() });
  }
  if (size === history.offset) return history.prompts;
  const text = await slice(path, history.offset, size);
  const end = text.lastIndexOf('\n');
  if (end < 0) return history.prompts;
  for (const raw of text.slice(0, end).split('\n')) {
    let rec: { display?: unknown; sessionId?: unknown };
    try {
      rec = JSON.parse(raw);
    } catch {
      continue;
    }
    if (typeof rec.sessionId !== 'string' || typeof rec.display !== 'string') continue;
    const command = /^\/(\S+)/.exec(rec.display.trim())?.[1];
    if (command && isHousekeeping(command)) continue;
    const list = history.prompts.get(rec.sessionId) ?? [];
    list.push(excerpt(rec.display, HISTORY_PROMPT_MAX));
    history.prompts.set(rec.sessionId, list);
  }
  history.offset += Buffer.byteLength(text.slice(0, end + 1));
  return history.prompts;
}

// ------------------------------------------------------------- the board

interface Board {
  name: string | null;
  cwd: string | null;
  projectId: string | null;
  project: string | null;
  ticket: string | null;
  archived: number;
  summary: string | null;
  branch: string | null;
  updatedAt: number | null;
  indexed: string | null;
  prompts: number | null;
  firstPrompt: string | null;
  lastMessageAt: number | null;
  /** When Vitrine first ran it through the Agent SDK; null for never. */
  sdkAt: number | null;
  activityCwd: string | null;
}

interface Root {
  path: string;
  id: string;
  name: string;
  worktree: number;
}

const inside = (path: string, folder: string) =>
  path === folder || path.startsWith(`${folder.replace(/\/+$/, '')}/`);

/** The closest of the projects' folders on this machine holding a path. */
function rootOf(roots: readonly Root[], path: string | null, checkouts = false): Root | null {
  if (!path) return null;
  let best: Root | null = null;
  for (const root of roots) {
    if (checkouts && root.worktree) continue;
    if (inside(path, root.path) && (!best || root.path.length > best.path.length)) best = root;
  }
  return best;
}

/**
 * The checkout of a linked worktree the board knows outside .claude/worktrees (a project folder
 * recorded as a worktree): its project's git checkout on this machine.
 */
function checkoutOfRoot(roots: readonly Root[], root: Root | null): string | null {
  if (!root?.worktree) return null;
  const own = roots.find((r) => !r.worktree && r.id === root.id && gitCheckout(r.path));
  return own?.path ?? null;
}

const gitCheckout = (path: string) => {
  try {
    return statSync(join(path, '.git')).isDirectory();
  } catch {
    return false;
  }
};

// ----------------------------------------------------------------- list

/** One session of the list, with what its search documents are made of (src/core/resume-search.ts). */
export interface CatalogueEntry {
  session: HostedResumable;
  facts: Facts;
  /** The board's summary of it. */
  summary: string | null;
  /** The prompts typed in it, from Claude Code's prompt history. */
  typed: string[];
  /** Its worktree that is gone, the branch that worktree had checked out, and its checkout. */
  goneTree: string | null;
  goneBranch: string | null;
  goneCheckout: string | null;
}

let running: Promise<CatalogueEntry[]> | null = null;

/** Every session Claude Code could resume, the latest worked in first: read once at a time. */
export function resumableCatalogue(db: Db): Promise<CatalogueEntry[]> {
  running ??= catalogue(db).finally(() => {
    running = null;
  });
  return running;
}

/** GET .../resumable: the board's ids (as before), and every session Claude Code could resume. */
export async function resumableList(db: Db): Promise<HostedResumableResponse> {
  const entries = await resumableCatalogue(db);
  const sessions = entries.map((e) => ({ ...e.session }));
  await whereGoneOnesResume(entries, sessions);
  return { ids: resumableSessions(db).ids, sessions };
}

const REFS_FRESH_MS = 30_000;
const refsSeen = new Map<string, { at: number; refs: Promise<Refs> }>();

/** A repository's branches, asked of git at most every half minute. */
function refsOf(checkout: string): Promise<Refs> {
  const seen = refsSeen.get(checkout);
  if (seen && Date.now() - seen.at < REFS_FRESH_MS) return seen.refs;
  const refs = repositoryRefs(checkout);
  refsSeen.set(checkout, { at: Date.now(), refs });
  return refs;
}

/**
 * For a session whose worktree is gone: the branch its checkout has checked out (what the person
 * finds where it resumes) and, while the branch that worktree had is still in the repository and
 * checked out nowhere, a new worktree on it to resume in instead.
 */
async function whereGoneOnesResume(
  entries: readonly CatalogueEntry[],
  sessions: HostedResumable[],
): Promise<void> {
  for (const [i, entry] of entries.entries()) {
    const s = sessions[i];
    if (!s?.gone || !s.resumeIn || s.held === 'hosted') continue;
    let refs: Refs;
    try {
      refs = await refsOf(s.resumeIn);
    } catch {
      continue;
    }
    s.resumeBranch = refs.head;
    const branch = entry.goneBranch;
    const tree = entry.goneTree;
    if (!branch || !tree || entry.goneCheckout !== s.resumeIn || refs.checkedOut.has(branch)) {
      continue;
    }
    const local = refs.local.has(branch);
    if (!local && !refs.remote.has(branch)) continue;
    s.reopen = { branch, remote: !local, folder: s.resumeIn, name: basename(tree) };
  }
}

async function catalogue(db: Db): Promise<CatalogueEntry[]> {
  const files = transcripts();
  const board = new Map(
    (
      db.sqlite
        .query(
          `SELECT s.id AS id, s.name AS name, s.cwd AS cwd, s.project_id AS projectId,
                  p.name AS project, s.ticket AS ticket, s.archived AS archived,
                  s.summary AS summary, s.branch AS branch, s.updated_at AS updatedAt,
                  s.sdk_at AS sdkAt,
                  a.session_id AS indexed, a.prompts AS prompts, a.first_prompt AS firstPrompt,
                  a.last_message_at AS lastMessageAt, a.cwd AS activityCwd
             FROM sessions s
             LEFT JOIN activity a ON a.session_id = s.id
             LEFT JOIN projects p ON p.id = s.project_id`,
        )
        .all() as (Board & { id: string })[]
    ).map((row) => [row.id, row]),
  );
  type Terminal = { id: string; title: string | null; cwd: string; state: string };
  const hosted = new Map<string, Terminal>();
  for (const row of db.sqlite
    .query(
      `SELECT id, claude_session_id AS claude, title, cwd, state FROM hosted_sessions
        WHERE claude_session_id IS NOT NULL ORDER BY updated_at`,
    )
    .all() as (Terminal & { claude: string })[]) {
    hosted.set(row.claude, row);
  }
  const roots = db.sqlite
    .query(
      `SELECT r.path AS path, r.project_id AS id, p.name AS name, r.worktree AS worktree
         FROM project_roots r JOIN projects p ON p.id = r.project_id WHERE r.host = ?`,
    )
    .all(HOST) as Root[];
  const live = readLive();
  const typed = await promptHistory();
  const usable = new Map<string, boolean>();
  const usableHere = (path: string | null): path is string => {
    if (!path) return false;
    let fine = usable.get(path);
    if (fine === undefined) {
      fine = usableFolder(path);
      usable.set(path, fine);
    }
    return fine;
  };
  const there = (path: string) => {
    try {
      return statSync(path).isDirectory();
    } catch {
      return false;
    }
  };

  const list: CatalogueEntry[] = [];
  const seen = new Set<string>();
  for (const file of files.sort((a, b) => b.mtime - a.mtime)) {
    // The same id in two project folders (a hand-made copy): the latest file speaks for it.
    if (seen.has(file.id)) continue;
    seen.add(file.id);
    const facts = await factsOf(file.path, file.size, file.mtime);
    const row = board.get(file.id);
    const terminal = hosted.get(file.id);

    const cwd = facts.place ?? row?.cwd ?? row?.activityCwd ?? null;
    // The helper's own conversations (Vitrine's folder) are nobody's session to resume.
    if (isVitrineFolder(cwd)) continue;
    const trees = [...facts.worktrees];
    for (const path of [row?.cwd ?? null, row?.activityCwd ?? null]) {
      const tree = worktreeOf(path);
      if (tree && !trees.includes(tree)) trees.unshift(tree);
    }
    const tree = worktreeOf(cwd) ?? trees.at(-1) ?? null;
    const gone = cwd && !there(cwd) ? cwd : tree && !there(tree) ? tree : null;
    const places = [cwd, row?.cwd ?? null, row?.activityCwd ?? null];
    let resumeIn = places.find(usableHere) ?? null;
    if (!resumeIn) {
      for (const place of [...places, ...[...trees].reverse()]) {
        if (!place) continue;
        const own = worktreeOf(place);
        // A worktree elsewhere that the board knows resumes in its own repository's checkout,
        // before any broader folder of a project holding it.
        const checkout = own
          ? checkoutOf(own)
          : (checkoutOfRoot(roots, rootOf(roots, place)) ?? rootOf(roots, place, true)?.path);
        if (checkout && usableHere(checkout)) {
          resumeIn = checkout;
          break;
        }
      }
    }

    const names: string[] = [];
    const name = (text: string | null | undefined) => {
      const clean = text?.trim();
      if (clean && !names.includes(clean)) names.push(clean);
    };
    name(facts.customTitle);
    name(facts.aiTitle);
    name(facts.headTitle);
    name(row?.name);
    // A terminal titled by default carries its folder's name: no name of its own.
    if (terminal && terminal.title !== basename(terminal.cwd)) name(terminal.title);

    const prompts =
      [row?.indexed ? row.prompts : null, typed.get(file.id)?.length ?? null].find(
        (n): n is number => typeof n === 'number' && n > 0,
      ) ?? (facts.prompted ? null : 0);
    const folder = cwd ?? gone;
    const project =
      row?.projectId && row.project
        ? { id: row.projectId, name: row.project }
        : rootOf(roots, folder ?? tree);

    let held: HostedResumableHeld | null = null;
    // Its Claude runs in a process of its own, and not in a Vitrine terminal running now (whose
    // own Claude it would be): another terminal runs it, even when Vitrine has it asleep.
    if (live.has(file.id) && terminal?.state !== 'running') held = 'running';
    else if (terminal) held = 'hosted';
    // Its first line reads the same for a session of Vitrine's without a terminal, which a person
    // talked to, as for a script's: the mark tells them apart once the record is gone.
    else if (facts.entrypoint?.startsWith('sdk') && !row?.sdkAt) held = 'print';
    else if (facts.firstCommand === 'loop') held = 'print';
    else if (row?.archived) held = 'archived';
    else if (folder && throwawayFolder(folder)) held = 'temporary';
    else if (folder && AGENT_FOLDER.test(folder)) held = 'subagent';
    else if (!facts.prompted && !prompts) held = 'no-prompt';
    else if (!resumeIn) held = 'gone';

    // The worktree that is gone: one under .claude/worktrees, or one elsewhere the board knows.
    const claudeTree = gone ? worktreeOf(gone) : null;
    const knownTree = gone && !claudeTree ? rootOf(roots, gone) : null;
    const otherTree = knownTree?.worktree && !there(knownTree.path) ? knownTree.path : null;
    const goneTree = claudeTree ?? otherTree;
    const session: HostedResumable = {
      id: file.id,
      names,
      summary:
        (facts.summary ?? row?.summary)
          ? excerpt(facts.summary ?? row?.summary ?? '', SUMMARY_MAX)
          : null,
      firstPrompt: row?.firstPrompt
        ? excerpt(row.firstPrompt, PROMPT_MAX)
        : (facts.firstPrompt ?? null),
      ticket: row?.ticket ?? deriveTicket(names[0] ?? null, tree ?? cwd),
      projectId: project?.id ?? null,
      project: project?.name ?? null,
      cwd,
      worktree: tree ? basename(tree) : null,
      gone,
      resumeIn,
      branch: facts.branch ?? row?.branch ?? null,
      lastAt: Math.max(row?.lastMessageAt ?? 0, facts.lastAt ?? 0) || row?.updatedAt || file.mtime,
      prompts,
      held,
      hostedId: terminal?.id ?? null,
      ...(held === 'running' ? { liveWhere: whereSoon(live.get(file.id)) } : {}),
    };
    list.push({
      session,
      facts,
      summary: row?.summary ?? null,
      typed: typed.get(file.id) ?? [],
      goneTree,
      goneBranch: goneTree
        ? (facts.treeBranches[goneTree] ??
          (otherTree && cwd && inside(cwd, otherTree) ? facts.branch : null) ??
          (row?.cwd === goneTree ? row.branch : null))
        : null,
      goneCheckout: claudeTree
        ? checkoutOf(claudeTree)
        : otherTree
          ? checkoutOfRoot(roots, knownTree)
          : null,
    });
  }
  return list.sort((a, b) => (b.session.lastAt ?? 0) - (a.session.lastAt ?? 0));
}
