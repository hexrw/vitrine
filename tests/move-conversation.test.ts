// A conversation between two computers (src/core/move/conversation.ts, parts.ts), each played by a
// temporary Claude Code folder: the project folder's name, long paths too; where a session's file
// is found; the pack with its hashes, refused while the file is written to; the unpack byte for
// byte, refused where the id is there already or lies in two other folders; moving back; the undo.
import { afterAll, describe, expect, test } from 'bun:test';
import {
  appendFileSync,
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type ConversationPack,
  claudeWorktree,
  conversationAt,
  foldersSince,
  futureFolder,
  longFolder,
  packConversation,
  placeConversation,
  projectFolderName,
  undoConversation,
  unpackConversation,
} from '../src/core/move/conversation.ts';
import { MoveError, packTree, treeHash, unpackTree } from '../src/core/move/parts.ts';
import { tarChunks } from '../src/core/tar.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-move-conv-')));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const ID = '0190aaaa-0000-7000-8000-000000000001';
let serial = 0;

const folder = (...parts: string[]) => {
  const dir = join(root, ...parts);
  mkdirSync(dir, { recursive: true });
  return dir;
};

/** A computer: its Claude Code folder, a folder to work in, a place for packs. */
function computer() {
  const name = `c${++serial}`;
  return {
    claudeDir: folder(name, 'claude'),
    work: folder(name, 'work', 'shop'),
    dir: folder(name, 'pack'),
    aside: join(root, name, 'aside'),
  };
}
type Computer = ReturnType<typeof computer>;

const line = (cwd: string, text: string) =>
  `${JSON.stringify({ type: 'user', cwd, sessionId: ID, message: { role: 'user', content: text } })}\n`;

/** The session's file and its folder with a subagent, in the project folder of `cwd`. */
function conversation(c: Computer, cwd = c.work, text = 'Fix the footer') {
  const base = folder(c.claudeDir.slice(root.length + 1), 'projects', projectFolderName(cwd));
  const transcript = join(base, `${ID}.jsonl`);
  writeFileSync(transcript, line(cwd, text) + line(cwd, 'and the header'));
  const files = join(base, ID);
  mkdirSync(join(files, 'subagents', 'workflows', 'run-1'), { recursive: true });
  mkdirSync(join(files, 'tool-results'), { recursive: true });
  mkdirSync(join(files, 'empty'));
  writeFileSync(join(files, 'subagents', 'agent-a1.jsonl'), line(cwd, 'Look at the CSS'));
  writeFileSync(join(files, 'subagents', 'agent-a1.meta.json'), '{"finished":true}');
  writeFileSync(join(files, 'subagents', 'workflows', 'run-1', 'agent-b2.jsonl'), line(cwd, 'b'));
  writeFileSync(join(files, 'tool-results', 'out.txt'), Buffer.from([0, 1, 2, 0xff, 0xfe, 10]));
  const then = new Date(1_780_000_000_123);
  utimesSync(transcript, then, then);
  return { base, transcript, files };
}

const pack = (c: Computer, cwd = c.work) =>
  packConversation({ claudeDir: c.claudeDir, sessionId: ID, cwd, dir: c.dir, settleMs: 5 });

/** Unpacked from `from`'s pack into Claude Code's folder of `to`, for its work folder. */
async function arrive(from: Computer, to: Computer, packed: ConversationPack, back = false) {
  const arrival = await placeConversation({
    dir: from.dir,
    pack: packed,
    claudeDir: to.claudeDir,
    folder: to.work,
    aside: to.aside,
    back,
  });
  await unpackConversation(from.dir, packed, arrival);
  return arrival;
}

/** The error's code, or what was answered. */
async function codeOf(run: Promise<unknown>): Promise<unknown> {
  try {
    return await run;
  } catch (error) {
    if (error instanceof MoveError) return error.code;
    throw error;
  }
}

describe('Claude Code’s name for a project folder', () => {
  test('every character but letters and digits is a hyphen', () => {
    expect(projectFolderName('/Users/me/my shop/.claude/worktrees/a_b')).toBe(
      '-Users-me-my-shop--claude-worktrees-a-b',
    );
  });

  test('past 200 characters: the first 200 and a hash of the path as it is written', () => {
    const short = `/${'a'.repeat(199)}`;
    expect(projectFolderName(short)).toBe(`-${'a'.repeat(199)}`);
    expect(longFolder(short)).toBe(false);
    const long = `/Users/me/${'long-folder/'.repeat(20)}x`;
    const name = projectFolderName(long);
    expect(longFolder(long)).toBe(true);
    expect(name.slice(0, 200)).toBe(long.replace(/[^A-Za-z0-9]/g, '-').slice(0, 200));
    expect(name.slice(200)).toMatch(/^-[a-z0-9]{1,7}$/);
    // Two paths that share their first 200 characters have folders of their own.
    expect(projectFolderName(`${long}y`)).not.toBe(name);
    // The hash is of the path, not of the name made from it.
    expect(projectFolderName(long.replaceAll('/', '-'))).not.toBe(name);
  });

  test('of a folder that is not there yet: links followed, nothing at the top of the disk opened', () => {
    const asked: string[] = [];
    const real = (path: string) => {
      asked.push(path);
      return `/real${path}`;
    };
    // A Linux path on a Mac, whose /home is the automounter's: an open of it does not come back.
    expect(futureFolder('/home/nobody-here/code/shop', real)).toEndWith('/nobody-here/code/shop');
    expect(futureFolder('/no-such-folder/shop', real)).toBe('/no-such-folder/shop');
    expect(futureFolder('/', real)).toBe('/');
    expect(asked).toEqual([]);
    const there = join(root, 'there');
    mkdirSync(there);
    expect(futureFolder(join(there, 'new', 'one'), real)).toBe(`/real${there}/new/one`);
    expect(asked).toEqual([there]);
    expect(futureFolder(join(there, 'new'))).toBe(join(there, 'new'));
  });
});

describe('where a conversation is', () => {
  test('its folder’s project first, then the one other that holds it, never one of two', async () => {
    const c = computer();
    const own = conversation(c);
    conversation(c, '/elsewhere/one');
    expect(conversationAt(c.claudeDir, ID, c.work)).toEqual({
      project: projectFolderName(c.work),
      transcript: own.transcript,
      files: own.files,
    });
    expect(await codeOf(Promise.resolve().then(() => conversationAt(c.claudeDir, ID, '/x')))).toBe(
      'ambiguous',
    );
    rmSync(own.base, { recursive: true });
    expect(conversationAt(c.claudeDir, ID, '/x').project).toBe('-elsewhere-one');
    rmSync(join(c.claudeDir, 'projects'), { recursive: true });
    expect(await codeOf(Promise.resolve().then(() => conversationAt(c.claudeDir, ID, '/x')))).toBe(
      'no-conversation',
    );
  });

  test('an id that leaves its folder names nothing', async () => {
    const c = computer();
    const at = () => conversationAt(c.claudeDir, '../../secrets', c.work);
    expect(await codeOf(Promise.resolve().then(at))).toBe('damaged');
  });

  test('the worktree Claude Code made for it: the last word on it counts', async () => {
    const path = join(folder('worktree-state'), 'x.jsonl');
    const state = (worktreeSession: unknown) =>
      `${JSON.stringify({ type: 'worktree-state', worktreeSession, sessionId: ID })}\n`;
    const bound = {
      originalCwd: '/Users/me/shop',
      worktreePath: '/Users/me/shop/.claude/worktrees/wt1',
      worktreeName: 'wt1',
      worktreeBranch: 'worktree-wt1',
    };
    // A message that quotes such a line is no such line.
    writeFileSync(path, line('/Users/me/shop', state({ ...bound, worktreePath: '/quoted' })));
    expect(await claudeWorktree(path)).toBeNull();
    appendFileSync(path, state(bound));
    expect(await claudeWorktree(path)).toEqual({
      path: bound.worktreePath,
      name: 'wt1',
      branch: 'worktree-wt1',
      from: '/Users/me/shop',
    });
    appendFileSync(path, state(null));
    expect(await claudeWorktree(path)).toBeNull();
  });
});

describe('packed here, unpacked there', () => {
  test('lies byte for byte in the new folder’s project folder, its subagents with it', async () => {
    const [here, there] = [computer(), computer()];
    const was = conversation(here);
    const packed = await pack(here);
    expect(packed.transcript.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(packed.files?.sha256).toMatch(/^[0-9a-f]{64}$/);
    const arrived = await arrive(here, there, packed);
    expect(arrived.project).toBe(projectFolderName(there.work));
    expect(readFileSync(arrived.transcript)).toEqual(readFileSync(was.transcript));
    expect(statSync(arrived.transcript).mtimeMs).toBe(statSync(was.transcript).mtimeMs);
    expect(statSync(arrived.transcript).mode & 0o777).toBe(0o600);
    for (const name of [
      'subagents/agent-a1.jsonl',
      'subagents/agent-a1.meta.json',
      'subagents/workflows/run-1/agent-b2.jsonl',
      'tool-results/out.txt',
    ]) {
      expect(readFileSync(join(arrived.files ?? '', name))).toEqual(
        readFileSync(join(was.files, name)),
      );
    }
    expect(statSync(join(arrived.files ?? '', 'empty')).isDirectory()).toBe(true);
    // Found as Claude Code finds it; nothing half made is left beside it.
    expect(conversationAt(there.claudeDir, ID, there.work).transcript).toBe(arrived.transcript);
    expect(existsSync(join(arrived.transcript, '..', `.${ID}.arriving`))).toBe(false);

    expect(await undoConversation(packed, arrived)).toEqual({ kept: null });
    expect(await undoConversation(packed, arrived)).toEqual({ kept: null });
    expect(existsSync(arrived.transcript)).toBe(false);
    expect(existsSync(arrived.files ?? '')).toBe(false);
    expect(existsSync(was.transcript)).toBe(true);
  });

  test('refused while the file, or a subagent’s, is written to; no half pack stays', async () => {
    for (const grow of ['transcript', 'files'] as const) {
      const c = computer();
      const was = conversation(c);
      const packing = packConversation({
        claudeDir: c.claudeDir,
        sessionId: ID,
        cwd: c.work,
        dir: c.dir,
        settleMs: 250,
      });
      await Bun.sleep(100);
      const path = grow === 'files' ? join(was.files, 'subagents/agent-a1.jsonl') : was.transcript;
      appendFileSync(path, line(c.work, 'more'));
      expect(await codeOf(packing)).toBe('still-written');
      expect(existsSync(join(c.dir, 'conversation.jsonl'))).toBe(false);
      expect(existsSync(join(c.dir, 'conversation-files.tar'))).toBe(false);
    }
  });

  test('refused where the id is there, or lies in two other folders; a changed part is refused', async () => {
    const [here, there] = [computer(), computer()];
    conversation(here);
    const packed = await pack(here);
    const into = (c: Computer) => arrive(here, c, packed);
    const other = conversation(there);
    expect(await codeOf(into(there))).toBe('exists');
    rmSync(other.base, { recursive: true });
    conversation(there, '/one');
    // One other holder: Claude Code started in the new folder finds the one there.
    const { claudeDir, aside } = there;
    const place = { dir: here.dir, pack: packed, claudeDir, folder: there.work, aside };
    expect((await placeConversation(place)).other).toBe('-one');
    conversation(there, '/two');
    expect(await codeOf(into(there))).toBe('ambiguous');
    const third = computer();
    appendFileSync(join(here.dir, 'conversation.jsonl'), ' ');
    expect(await codeOf(into(third))).toBe('damaged');
    expect(existsSync(join(third.claudeDir, 'projects'))).toBe(false);
  });
});

describe('moving back', () => {
  /** Here, moved there, written on there and packed again, to come back. */
  async function away() {
    const [here, there] = [computer(), computer()];
    const was = conversation(here);
    const arrived = await arrive(here, there, await pack(here));
    const size = statSync(arrived.transcript).size;
    appendFileSync(arrived.transcript, line(there.work, 'on the other computer'));
    writeFileSync(
      join(arrived.files ?? '', 'subagents/agent-c3.jsonl'),
      line(there.work, 'a new one'),
    );
    const packed = await pack(there);
    const back = () => arrive(there, here, packed, true);
    return { here, there, was, arrived, size, packed, back };
  }

  test('the old file is replaced when it is the beginning of the new one, and an undo puts it back', async () => {
    const { there, was, arrived, size, packed, back } = await away();
    expect(await foldersSince(arrived.transcript, size)).toEqual([there.work]);
    const old = readFileSync(was.transcript);
    const home = await back();
    expect(home.transcript).toBe(was.transcript);
    expect(readFileSync(was.transcript)).toEqual(readFileSync(arrived.transcript));
    expect(existsSync(join(was.files, 'subagents/agent-c3.jsonl'))).toBe(true);
    // Claude Code wrote on in it before the undo: those lines are kept and named.
    appendFileSync(was.transcript, line('/x', 'a last line'));
    const { kept } = await undoConversation(packed, home);
    expect(readFileSync(kept ?? '', 'utf8')).toEndWith(line('/x', 'a last line'));
    expect(readFileSync(was.transcript)).toEqual(old);
    expect(existsSync(join(was.files, 'subagents/agent-c3.jsonl'))).toBe(false);
    expect(existsSync(join(was.files, 'subagents/agent-a1.jsonl'))).toBe(true);
    expect(await undoConversation(packed, home)).toEqual({ kept: null });
    expect(readFileSync(was.transcript)).toEqual(old);
  });

  test('an undo of an unpack cut short puts back what lay there, whatever was done', async () => {
    const { here, there, was, packed } = await away();
    const { claudeDir, aside } = here;
    const place = { dir: there.dir, pack: packed, claudeDir, folder: here.work, aside, back: true };
    const old = readFileSync(was.transcript);
    const arrival = await placeConversation(place);
    // Not begun.
    await undoConversation(packed, arrival);
    expect(readFileSync(was.transcript)).toEqual(old);
    // The old file put aside, its folder not yet.
    mkdirSync(aside, { recursive: true });
    renameSync(was.transcript, arrival.before?.transcript ?? '');
    await undoConversation(packed, arrival);
    expect(readFileSync(was.transcript)).toEqual(old);
    expect(existsSync(join(was.files, 'subagents/agent-a1.jsonl'))).toBe(true);
  });

  test('stops when the old one, or a subagent’s, went on here meanwhile', async () => {
    const one = await away();
    appendFileSync(one.was.transcript, line('/x', 'resumed by hand'));
    const kept = readFileSync(one.was.transcript);
    expect(await codeOf(one.back())).toBe('diverged');
    expect(readFileSync(one.was.transcript)).toEqual(kept);
    const two = await away();
    appendFileSync(join(two.was.files, 'subagents/agent-a1.jsonl'), line('/x', 'more'));
    expect(await codeOf(two.back())).toBe('diverged');
  });
});

describe('a tree of files in one part', () => {
  test('carries modes, empty folders, links and any name; the same files hash the same', async () => {
    const from = folder('tree', 'from');
    const dir = folder('tree', 'pack');
    writeFileSync(join(from, 'run.sh'), '#!/bin/sh\n');
    chmodSync(join(from, 'run.sh'), 0o755);
    writeFileSync(join(from, 'a\nb.txt'), 'a name on two lines');
    writeFileSync(join(from, `${'deep'.repeat(40)}.txt`), 'a long name');
    mkdirSync(join(from, 'empty'));
    symlinkSync('../outside', join(from, 'link'));
    const packed = await packTree(dir, 'tree.tar', [{ from, as: '' }]);
    const to = join(root, 'tree', 'to');
    await unpackTree(join(dir, 'tree.tar'), to);
    expect(statSync(join(to, 'run.sh')).mode & 0o777).toBe(0o755);
    expect(readFileSync(join(to, 'a\nb.txt'), 'utf8')).toBe('a name on two lines');
    expect(readlinkSync(join(to, 'link'))).toBe('../outside');
    expect(lstatSync(join(to, 'empty')).isDirectory()).toBe(true);
    const again = await packTree(dir, 'again.tar', [{ from: to, as: '' }]);
    expect(again.hash).toBe(packed.hash);
    expect(treeHash(packed.tree.entries.slice(1))).not.toBe(packed.hash);
    // Never over a file that is there.
    expect(await codeOf(unpackTree(join(dir, 'tree.tar'), to))).toBe('exists');
  });

  test('a path that leaves the folder is refused before anything is written', async () => {
    const dir = folder('hostile');
    for (const [n, entries] of [
      [{ path: '../out', kind: 'dir', mode: 0o755, mtimeMs: 0 }],
      [{ path: '/etc/x', kind: 'dir', mode: 0o755, mtimeMs: 0 }],
      [
        { path: 'a', kind: 'link', mode: 0o755, mtimeMs: 0, target: '/etc' },
        { path: 'a/b', kind: 'dir', mode: 0o755, mtimeMs: 0 },
      ],
    ].entries()) {
      const bytes = Buffer.from(JSON.stringify({ version: 1, entries }));
      const chunks: Uint8Array[] = [];
      const entry = { path: 'tree.json', size: bytes.length, mtime: 0, source: { bytes } };
      for await (const chunk of tarChunks([entry])) chunks.push(chunk);
      const archive = join(dir, `${n}.tar`);
      writeFileSync(archive, Buffer.concat(chunks));
      expect(await codeOf(unpackTree(archive, join(dir, 'to')))).toBe('damaged');
      expect(existsSync(join(dir, 'to'))).toBe(false);
    }
  });
});
