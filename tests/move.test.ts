// A whole move of a session between two computers, both on this machine: two data folders, two
// Claude Code folders, two clones of one repository. Packed here, carried by a plain copy of the
// files, unpacked there: the conversation byte for byte under the new folder's name, `git status`
// the same, the records there, the signpost here; then undone, and moved back into the old folder.
// No `claude` is started, and nothing is read from the person's own folders.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import { createHosted, getHosted } from '../src/core/hosted.ts';
import { encodeCwd, indexSession, locateTranscript } from '../src/core/indexer.ts';
import {
  PACK_LIST,
  packSession,
  partsOf,
  placeSession,
  readList,
  type SessionArrival,
  type SessionPack,
  settleSession,
  signpostFor,
  tidySession,
  undoSession,
  unpackSession,
} from '../src/core/move/pack.ts';
import { MoveError } from '../src/core/move/parts.ts';
import type { Signpost } from '../src/core/move/plan.ts';
import { leaveRecords } from '../src/core/move/records.ts';
import { getMove, insertMove, keptOf, setMove } from '../src/core/moves.ts';
import { createRecord, listRecords } from '../src/core/records.ts';
import * as store from '../src/core/store.ts';
import { MoveIn } from '../src/server/move/in.ts';
import {
  cleanUp,
  dirtyWork,
  git,
  moveFolder,
  statusOf,
  twoCheckouts,
  write,
} from './move-repositories.ts';
import { jsonl, lines } from './transcript-lines.ts';

setDefaultTimeout(60_000);
const { testRoot } = moveFolder();

const SID = '0190cccc-0000-7000-8000-000000000001';

interface Computer {
  name: string;
  db: Db;
  home: string;
  claudeDir: string;
  /** Its clone of the repository. */
  checkout: string;
}
const computers: Computer[] = [];
const own = { home: process.env.VITRINE_HOME, claude: process.env.CLAUDE_CONFIG_DIR };

function computer(name: string, checkout: string): Computer {
  const home = join(testRoot, name, 'data');
  const claudeDir = join(testRoot, name, 'claude');
  mkdirSync(home, { recursive: true });
  mkdirSync(join(claudeDir, 'projects'), { recursive: true });
  const c = { name, db: open(join(home, 'vitrine.db')), home, claudeDir, checkout };
  computers.push(c);
  return c;
}
/** What reads the environment reads this computer's. */
function at(c: Computer): Computer {
  process.env.VITRINE_HOME = c.home;
  process.env.CLAUDE_CONFIG_DIR = c.claudeDir;
  return c;
}
afterAll(() => {
  for (const c of computers) c.db.sqlite.close();
  for (const [key, value] of [
    ['VITRINE_HOME', own.home],
    ['CLAUDE_CONFIG_DIR', own.claude],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  cleanUp();
});

/** Every file under a folder with its bytes, by path. */
function filesOf(folder: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    if (entry.isFile())
      found[path.slice(folder.length + 1)] = readFileSync(path).toString('base64');
  }
  return found;
}

/** A session with a card, an item, an attachment, and a conversation with a subagent. */
async function seeded(c: Computer): Promise<string> {
  const { db, home, claudeDir, checkout } = at(c);
  store.ensureSession(db, SID, { cwd: checkout, name: 'Fix the footer' });
  const { id } = createHosted(db, {
    title: 'Fix the footer',
    cwd: checkout,
    claudeSessionId: SID,
    state: 'sleeping',
    origin: 'new',
  });
  const src = join(testRoot, 'report.md');
  writeFileSync(src, '# What was done\n');
  const item = await store.addItem(db, SID, { kind: 'file', title: 'Report', src });
  createRecord(db, SID, { kind: 'goal', text: 'A footer that stays down' }, 'agent');
  createRecord(
    db,
    SID,
    {
      kind: 'verification',
      state: 'passed',
      text: 'It stays down',
      method: 'browser',
      evidence: [item],
    },
    'agent',
  );
  write(join(home, 'attachments', id), { '20260110-100000-abcdefgh.png': 'a picture' });
  const said = lines({ sessionId: SID, cwd: checkout });
  const inside = lines({ sessionId: SID, cwd: checkout, sidechain: true });
  write(join(claudeDir, 'projects', encodeCwd(checkout)), {
    [`${SID}.jsonl`]: jsonl([
      said.typed(0, 'Fix the footer'),
      said.said(1, 'm1', 'It stays down.'),
    ]),
    [`${SID}/subagents/agent-a1.jsonl`]: jsonl([inside.typed(0, 'Look at the CSS')]),
    [`${SID}/subagents/agent-a1.meta.json`]: '{"finished":true}',
    [`${SID}/tool-results/large.txt`]: 'x'.repeat(100_000),
  });
  return id;
}

/** The parts as the link would bring them: plain copies in the other computer's data folder. */
function carried(pack: SessionPack, from: string, to: Computer): string {
  const dir = join(to.home, 'moves', pack.moveId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const { name } of partsOf(pack)) copyFileSync(join(from, name), join(dir, name));
  copyFileSync(join(from, PACK_LIST), join(dir, PACK_LIST));
  return dir;
}

const packed = (
  c: Computer,
  folder: string,
  moveId: string,
  count: number,
  take: string[] = [],
) => {
  const { db, home, claudeDir } = at(c);
  const dir = join(home, 'moves', moveId);
  const given = { db, home, claudeDir, sessionId: SID, folder, dir, moveId, count, take };
  return packSession({ ...given, settleMs: 5 });
};

describe('a session moved to another computer', () => {
  let here: Computer;
  let there: Computer;
  let hosted: string;
  let top: string;
  let pack: SessionPack;
  let dir: string;
  let arrival: SessionArrival;
  let post: Signpost;
  /** As it all was before the move, on the computer it leaves. */
  let status: string;
  let conversation: Record<string, string>;

  const place = (c: Computer, more: { top: string; post?: Signpost }) => {
    const { db, home, claudeDir, checkout } = at(c);
    return placeSession({ db, home, claudeDir, dir, pack, repo: checkout, ...more });
  };
  const projectOf = (c: Computer, folder: string) =>
    join(c.claudeDir, 'projects', encodeCwd(folder));

  beforeAll(async () => {
    const two = await twoCheckouts();
    here = computer('here', two.here);
    there = computer('there', two.there);
    await dirtyWork(two.here);
    hosted = await seeded(here);
    top = join(two.there, '.claude', 'worktrees', 'footer');
    status = await statusOf(two.here);
    conversation = filesOf(projectOf(here, two.here));
  });

  test('is packed into parts with a hash each, and nothing here has changed', async () => {
    pack = await packed(here, here.checkout, 'move-1', 1);
    expect(partsOf(pack).map((p) => p.name)).toEqual([
      'conversation.jsonl',
      'conversation-files.tar',
      'work.bundle',
      'records.json',
      'record-files.tar',
    ]);
    const from = join(here.home, 'moves', 'move-1');
    expect(statSync(from).mode & 0o777).toBe(0o700);
    for (const { name, size, sha256 } of partsOf(pack)) {
      expect(statSync(join(from, name)).size).toBe(size);
      expect(sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(statSync(join(from, name)).mode & 0o077).toBe(0);
    }
    expect(await statusOf(here.checkout)).toBe(status);
    expect(filesOf(projectOf(here, here.checkout))).toEqual(conversation);
    dir = carried(pack, from, there);
    expect(readList(dir)).toEqual(pack);
  });

  test('arrives whole: the conversation, the uncommitted work and the records', async () => {
    arrival = await place(there, { top });
    // Written down as it is, and read back after a crash.
    arrival = JSON.parse(JSON.stringify(arrival));
    expect(existsSync(top)).toBe(false);
    const { db } = there;
    const { differs, dropped } = await unpackSession({ db, dir, pack, arrival });
    expect([differs, dropped]).toEqual([[], []]);
    expect(await statusOf(top)).toBe(status);
    expect(filesOf(projectOf(there, top))).toEqual(conversation);
    expect(locateTranscript(SID, top)).toBe(join(projectOf(there, top), `${SID}.jsonl`));
    expect(existsSync(join(top, '.env'))).toBe(false);

    expect(getHosted(db, hosted)).toMatchObject({
      cwd: top,
      state: 'sleeping',
      sleptWhy: 'arriving',
    });
    expect(store.getSession(db, SID)).toMatchObject({ cwd: top, branch: 'feature/footer' });
    const [report] = store.sessionItems(db, SID);
    expect(report?.title).toBe('Report');
    expect(readFileSync(join(there.home, 'files', report?.objectKey ?? ''), 'utf8')).toBe(
      '# What was done\n',
    );
    expect(listRecords(db, SID).map((r) => [r.kind, r.evidence])).toEqual([
      ['goal', []],
      ['verification', [report?.id ?? 0]],
    ]);
    expect(filesOf(join(there.home, 'attachments', hosted))).toEqual(
      filesOf(join(here.home, 'attachments', hosted)),
    );
  });

  test('is undone there without a trace, and arrives again', async () => {
    expect(await undoSession(there.db, pack, arrival)).toEqual({ kept: [] });
    expect(await undoSession(there.db, pack, arrival)).toEqual({ kept: [] });
    expect(existsSync(top)).toBe(false);
    expect(await git(there.checkout, 'branch', '--format=%(refname:short)')).toBe('main\n');
    expect(readdirSync(projectOf(there, top))).toEqual([]);
    expect(store.getSession(there.db, SID)).toBeNull();
    expect(existsSync(join(there.home, 'files', SID))).toBe(false);
    // Cut short at each part, the same.
    for (const part of ['conversation-files.tar', 'record-files.tar', 'records.json']) {
      const bytes = readFileSync(join(dir, part));
      arrival = await place(there, { top });
      writeFileSync(join(dir, part), 'broken on the way');
      const { db } = there;
      await expect(unpackSession({ db, dir, pack, arrival })).rejects.toThrow(MoveError);
      writeFileSync(join(dir, part), bytes);
      expect(await undoSession(db, pack, arrival)).toEqual({ kept: [] });
      expect([existsSync(top), store.getSession(db, SID)]).toEqual([false, null]);
    }
    arrival = await place(there, { top });
    await unpackSession({ db: there.db, dir, pack, arrival });
    expect(await statusOf(top)).toBe(status);
  });

  test('ran there, and its undo is cut off before it is noted: done again, it keeps the same', async () => {
    const { db, home } = at(there);
    const [report] = store.sessionItems(db, SID);
    store.patchItem(db, report?.id ?? 0, { title: 'Report, written on there' });
    const said = lines({ sessionId: SID, cwd: top });
    const transcript = join(projectOf(there, top), `${SID}.jsonl`);
    appendFileSync(transcript, jsonl([said.typed(60, 'And the header')]));
    const [startedAt, asked] = [
      Date.UTC(2026, 0, 2),
      { when: 'now' as const, top, cwd: here.checkout, origin: null, title: 'Fix the footer' },
    ];
    insertMove(
      db,
      {
        id: 'move-1',
        sessionId: SID,
        computerId: 'c-here',
        count: 1,
        state: 'undoing',
        step: 7,
        there: 'arrived',
        why: 'kept there',
        startedAt,
        at: startedAt,
      },
      {
        direction: 'in',
        computerName: 'here',
        asked: { ...asked, take: [], leaveFolder: false },
      },
    );
    setMove(db, 'move-1', { pack: JSON.stringify(pack), arrival: JSON.stringify(arrival) });
    /** As a server does that starts with the move in this state. */
    const undone = async () => {
      const noDaemon = () => Promise.reject(new Error('no session daemon here'));
      const moves = new MoveIn({ db, notify: () => {}, call: noDaemon });
      moves.resume();
      await moves.settled();
      const row = getMove(db, 'move-1');
      expect([row?.state, row?.why]).toEqual(['undone', 'kept there']);
      return (row ? keptOf(row) : []).toSorted();
    };
    const kept = await undone();
    const words = kept.filter((path) => path.endsWith('.json') || path.endsWith('.jsonl'));
    expect(words.map((path) => readFileSync(path, 'utf8'))).toEqual([
      expect.stringContaining('And the header'),
      expect.stringContaining('Report, written on there'),
    ]);
    expect([existsSync(top), store.getSession(db, SID)]).toEqual([false, null]);

    const held = filesOf(join(home, 'moves', 'move-1'));
    setMove(db, 'move-1', { state: 'undoing', kept: null });
    expect(await undone()).toEqual(kept);
    expect(filesOf(join(home, 'moves', 'move-1'))).toEqual(held);

    // It arrives once more, for what follows.
    db.sqlite.query('DELETE FROM moves').run();
    rmSync(dir, { recursive: true });
    dir = carried(pack, join(here.home, 'moves', 'move-1'), there);
    arrival = await place(there, { top });
    await unpackSession({ db, dir, pack, arrival });
    expect(await statusOf(top)).toBe(status);
  });

  test('leaves a signpost; what was read of it is counted there and no longer here', async () => {
    const read = (c: Computer, cwd: string) => {
      indexSession(at(c).db, SID, cwd);
      return c.db.sqlite
        .query('SELECT count(*) AS n FROM activity_days WHERE session_id = ?')
        .get(SID);
    };
    expect(read(here, here.checkout)).toEqual({ n: 1 });
    await settleSession(there.db, dir, pack);
    expect(getHosted(there.db, hosted)?.sleptWhy).toBeNull();
    expect(read(there, top)).toEqual({ n: 1 });
    at(here);
    leaveRecords(here.db, SID);
    expect(
      here.db.sqlite.query('SELECT count(*) AS n FROM activity WHERE session_id = ?').get(SID),
    ).toEqual({ n: 0 });
    post = signpostFor(pack, { id: 'c-there', name: 'there' }, Date.UTC(2026, 0, 3));
    expect(JSON.parse(JSON.stringify(post))).toEqual(post);
    expect(post).toMatchObject({
      sessionId: SID,
      computerName: 'there',
      count: 1,
      folder: here.checkout,
      left: { kind: 'git', top: here.checkout, branch: 'feature/footer' },
    });
    await tidySession(dir, arrival);
    await tidySession(join(here.home, 'moves', 'move-1'));
    expect(existsSync(dir)).toBe(false);
    // The conversation and the folder it left stay as they are.
    expect(filesOf(projectOf(here, here.checkout))).toEqual(conversation);
    expect(await statusOf(here.checkout)).toBe(status);
  });

  test('comes back into its old folder, over what it left', async () => {
    const transcript = join(projectOf(there, top), `${SID}.jsonl`);
    const said = lines({ sessionId: SID, cwd: top });
    appendFileSync(transcript, jsonl([said.typed(60, 'And the header')]));
    write(top, { 'src/header.ts': 'export const header = 1;\n' });
    await git(top, 'commit', '--quiet', '-m', 'What was staged');
    const [report] = store.sessionItems(there.db, SID);
    store.patchItem(there.db, report?.id ?? 0, { title: 'Report, with the header' });

    pack = await packed(there, top, 'move-2', 2);
    dir = carried(pack, join(there.home, 'moves', 'move-2'), here);
    // Without the signpost it is a stranger that has the id already.
    await expect(place(here, { top: join(testRoot, 'elsewhere') })).rejects.toThrow(/already/);
    arrival = await place(here, { top: here.checkout, post });
    expect(arrival.work).toMatchObject({ kind: 'git', how: 'back' });
    const back = { db: here.db, dir, pack, arrival };
    expect((await unpackSession(back)).differs).toEqual([]);

    expect(await statusOf(here.checkout)).toBe(await statusOf(top));
    expect(await git(here.checkout, 'log', '-1', '--format=%s')).toBe('What was staged\n');
    expect(existsSync(join(here.checkout, '.env'))).toBe(true);
    expect(filesOf(projectOf(here, here.checkout))).toEqual(filesOf(projectOf(there, top)));
    expect(store.sessionItems(here.db, SID).map((i) => i.title)).toEqual([
      'Report, with the header',
    ]);
    expect(getHosted(here.db, hosted)?.cwd).toBe(here.checkout);

    // Taken back, it is where it had left everything; and it comes again.
    expect(await undoSession(here.db, pack, arrival)).toEqual({ kept: [] });
    expect(await statusOf(here.checkout)).toBe(status);
    expect(filesOf(projectOf(here, here.checkout))).toEqual(conversation);
    expect(store.sessionItems(here.db, SID).map((i) => i.title)).toEqual(['Report']);
    arrival = await place(here, { top: here.checkout, post });
    await unpackSession({ ...back, arrival });
    await settleSession(here.db, dir, pack);
    at(there);
    leaveRecords(there.db, SID);
    expect(pack.count).toBe(2);
  });

  test('comes back only into a folder and over a conversation that are as they were', async () => {
    const third = await packed(here, here.checkout, 'move-3', 3);
    const old = { pack, dir };
    pack = third;
    dir = carried(third, join(here.home, 'moves', 'move-3'), there);
    const left = signpostFor(old.pack, { id: 'c-here', name: 'here' }, 0);
    write(top, { 'src/meanwhile.ts': 'worked on by hand\n' });
    await expect(place(there, { top, post: left })).rejects.toThrow(/has changed since/);
    rmSync(join(top, 'src/meanwhile.ts'));
    appendFileSync(join(projectOf(there, top), `${SID}.jsonl`), '{"type":"user"}\n');
    await expect(place(there, { top, post: left })).rejects.toThrow(/went on there/);
    expect(await git(there.checkout, 'for-each-ref', 'refs/vitrine')).toBe('');
  });
});

describe('a session in a folder of no repository', () => {
  test('moves with its folder; a folder copied by hand is taken as it is', async () => {
    const here = computer('here-plain', join(testRoot, 'plain-here', 'notes'));
    const there = computer('there-plain', join(testRoot, 'plain-there', 'notes'));
    write(here.checkout, { 'a.md': 'one\n', '.env': 'KEY=not-a-real-key\n' });
    await seeded(here);
    const pack = await packed(here, here.checkout, 'move-plain', 1);
    const dir = carried(pack, join(here.home, 'moves', 'move-plain'), there);
    const { db, home, claudeDir, checkout: top } = at(there);
    const given = { db, home, claudeDir, dir, top, repo: null };
    const arrival = await placeSession({ ...given, pack });
    await unpackSession({ db, dir, pack, arrival });
    expect(filesOf(top)).toEqual({ 'a.md': Buffer.from('one\n').toString('base64') });
    expect(existsSync(join(claudeDir, 'projects', encodeCwd(top), `${SID}.jsonl`))).toBe(true);
    expect(await undoSession(db, pack, arrival)).toEqual({ kept: [] });
    expect(existsSync(top)).toBe(false);

    const byHand = { ...pack, work: null };
    await expect(placeSession({ ...given, pack: byHand })).rejects.toThrow(/copy the session/);
    write(top, { 'a.md': 'copied by hand\n' });
    const place = await placeSession({ ...given, pack: byHand });
    await unpackSession({ db, dir, pack: byHand, arrival: place });
    expect(store.getSession(db, SID)?.cwd).toBe(top);
    expect(readFileSync(join(top, 'a.md'), 'utf8')).toBe('copied by hand\n');
  });
});
