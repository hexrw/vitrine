// Moving a session between two computers, on paper (src/core/move/plan.ts): what stands in the
// way, what goes, stays and is lost, from facts alone; and the steps, each broken once before and
// once after it was done, taken up again from the record alone and taken back, with the session
// never awake in two places.
import { describe, expect, test } from 'bun:test';
import type { GitFacts } from '../src/core/move/git.ts';
import {
  canCancel,
  cancelMove,
  canKeepHere,
  keepHere,
  type MoveRecord,
  MoveStateError,
  mayWakeHere,
  movingWords,
  newMove,
  nextAct,
  olderVersion,
  otherSaid,
  planMove,
  type Signpost,
  type SourceFacts,
  STEPS,
  signpostWords,
  sizeWords,
  startAsked,
  stepDone,
  stepFailed,
  type TargetFacts,
  type UndoAct,
  undoDone,
  WAIT_MS,
} from '../src/core/move/plan.ts';

const git: GitFacts = {
  kind: 'git',
  top: '/Users/me/shop',
  sub: '',
  worktree: false,
  branch: 'footer',
  head: 'a'.repeat(40),
  origin: 'https://github.com/example/shop.git',
  unpushed: 0,
  staged: 0,
  changed: 0,
  untracked: 0,
  bytes: 0,
  secrets: [],
  ignored: [],
  env: [],
  nested: [],
  hidden: [],
  submodules: [],
  stashes: 0,
  twins: [],
  blocked: [],
};
const here = (more: Partial<SourceFacts> = {}): SourceFacts => ({
  claude: '2.1.358 (Claude Code)',
  account: 'a',
  conversation: { bytes: 2_000_000, tokens: 40_000, subagents: 0, worktree: null },
  work: git,
  take: [],
  recordBytes: 0,
  wakeUps: 0,
  routines: [],
  options: {},
  held: [],
  ...more,
});
const there = (more: Partial<TargetFacts> = {}): TargetFacts => ({
  name: 'office-server',
  level: 'host',
  claude: '2.1.358 (Claude Code)',
  signedIn: true,
  account: 'a',
  repository: { state: 'there', path: '/home/me/shop' },
  folder: { path: '/home/me/shop/.claude/worktrees/footer', state: 'free' },
  freeBytes: 50_000_000_000,
  folds: false,
  conversation: 'none',
  elsewhere: false,
  record: 'none',
  worktreeExists: false,
  defaults: {},
  ...more,
});
const whats = (lines: readonly { what: string }[]) => lines.map((l) => l.what);

describe('what a move would do', () => {
  test('nothing in the way: what goes and what is lost, in sentences', () => {
    const plan = planMove(here(), there());
    expect(plan.inTheWay).toEqual([]);
    expect(plan.doubts).toEqual([]);
    expect(whats(plan.goes)).toEqual(['conversation', 'records']);
    expect(whats(plan.stays)).toEqual(['secrets']);
    expect(whats(plan.lost)).toEqual(['running', 'grants', 'rewind', 'cache']);
    expect(plan.compactFirst).toBe(false);
    for (const { text } of [...plan.goes, ...plan.stays, ...plan.lost]) {
      expect(text).toMatch(/^[A-Z].*[^.]$/s);
    }
  });

  const work = { bytes: 1, tokens: null, subagents: 0 };
  const worktree = {
    path: '/Users/me/shop/.claude/worktrees/w',
    name: 'w',
    branch: null,
    from: null,
  };
  const cases: [string, Partial<SourceFacts>, Partial<TargetFacts>, string[]][] = [
    ['the level there', {}, { level: 'work' }, ['level']],
    ['no Claude Code there', {}, { claude: null }, ['claude']],
    ['an older one', {}, { claude: '2.1.90' }, ['older']],
    ['a newer one is fine', {}, { claude: '2.2.0' }, []],
    ['signed out', {}, { signedIn: false }, ['signed-out']],
    [
      'held open',
      {
        held: [
          { by: 'question' },
          { by: 'subagents', count: 2 },
          { by: 'process', where: 'a terminal' },
        ],
      },
      {},
      ['held-question', 'held-subagents', 'held-process'],
    ],
    ['the id there', {}, { conversation: 'other' }, ['there']],
    ['the session in Vitrine there', {}, { record: 'own' }, ['there']],
    ['back to where it was', {}, { conversation: 'beginning', record: 'left' }, []],
    ['gone on apart', {}, { conversation: 'diverged', record: 'left' }, ['diverged']],
    ['two project folders hold it', {}, { conversation: 'two-others' }, ['two-others']],
    [
      'the old worktree’s path exists there',
      { conversation: { ...work, worktree } },
      { worktreeExists: true },
      ['worktree'],
    ],
    ['it does not', { conversation: { ...work, worktree } }, {}, []],
    [
      'it is the folder that was chosen',
      { conversation: { ...work, worktree } },
      { worktreeExists: true, folder: { path: worktree.path, state: 'left' } },
      [],
    ],
    [
      'a rebase',
      { work: { ...git, blocked: [{ code: 'under-way', why: 'x' }] } },
      {},
      ['under-way'],
    ],
    ['a folder there', {}, { folder: { path: '/x', state: 'taken' } }, ['folder']],
    [
      'a path of a Mac’s on Linux',
      {},
      { folder: { path: '/Users/me/code/shop', state: 'shut' } },
      ['folder-shut'],
    ],
    [
      'names a Mac takes for one',
      { work: { ...git, twins: [['a.md', 'A.md']] } },
      { folds: true },
      ['twins'],
    ],
    ['and Linux keeps apart', { work: { ...git, twins: [['a.md', 'A.md']] } }, {}, []],
    [
      'the old folder changed',
      {},
      { folder: { path: '/x', state: 'changed' } },
      ['folder-changed'],
    ],
    ['no repository to be had', {}, { repository: { state: 'missing' } }, ['repository']],
    ['no remote: it goes whole', { work: { ...git, origin: null } }, { repository: null }, []],
    ['too little room', {}, { freeBytes: 400_000_000 }, ['disk']],
    ['the folder is gone', { work: null }, {}, ['folder-gone']],
    ['but was copied', { work: null }, { folder: { path: '/x', state: 'copied' } }, []],
  ];
  test.each(cases)('in the way: %s', (_, source, target, expected) => {
    expect(whats(planMove(here(source), there(target)).inTheWay)).toEqual(expected);
  });

  test('a folder too large is in the way until the person has copied it', () => {
    const large = {
      kind: 'folder' as const,
      top: '/Users/me/media',
      bytes: 0,
      files: 0,
      env: [],
      twins: [],
      blocked: [{ code: 'too-big' as const, why: 'The folder holds more than 1.0 GB' }],
    };
    const facts = here({ work: large });
    expect(whats(planMove(facts, there({ repository: null })).inTheWay)).toEqual(['too-big']);
    const copied = planMove(facts, there({ folder: { path: '/media', state: 'copied' } }));
    expect([whats(copied.inTheWay), whats(copied.goes)]).toEqual([[], ['conversation', 'records']]);
  });

  test('names the work, the files left out with their sizes, and offers .env, off', () => {
    const env = { path: '.env', bytes: 120, files: 1 };
    const work: GitFacts = {
      ...git,
      unpushed: 2,
      staged: 1,
      untracked: 3,
      bytes: 5000,
      secrets: ['prod.env'],
      ignored: [{ path: 'node_modules/', bytes: 812_000_000, files: 50_000, more: true }],
      env: [env],
      stashes: 1,
      submodules: ['lib'],
      nested: ['.claude/worktrees/w/'],
    };
    const source = here({ work, wakeUps: 1, routines: [{ id: 'r', name: 'Nightly' }] });
    const plan = planMove(source, there());
    const text = (lines: typeof plan.goes, what: string) =>
      lines.find((l) => l.what === what)?.text;
    expect(text(plan.goes, 'commits')).toBe('2 commits that are on no remote. Nothing is pushed');
    expect(text(plan.goes, 'files')).toBe(
      'Work that is not committed: 1 staged, 3 untracked (5.0 kB, prod.env among them). It is uncommitted there too',
    );
    expect(text(plan.stays, 'ignored')).toBe('Files git ignores: node_modules/ (more than 812 MB)');
    expect(text(plan.stays, 'stash')).toBe('1 stash');
    expect(whats(plan.stays)).toEqual([
      'ignored',
      'env',
      'nested',
      'submodules',
      'stash',
      'secrets',
    ]);
    expect([plan.offered, plan.asked.length, plan.bytes]).toEqual([[env], 1, 2_005_000]);
    const ticked = planMove({ ...source, take: ['.env'] }, there());
    expect(text(ticked.goes, 'taken')).toBe('As you ticked: .env (120 bytes)');
    expect([ticked.offered, whats(ticked.stays).includes('env')]).toEqual([[], false]);
  });

  test('start options looser than the default there stay; doubts stop nothing', () => {
    const options = { permissionMode: 'bypassPermissions', addDirs: ['/x'] } as const;
    const plan = planMove(
      here({
        options: { ...options, addDirs: [...options.addDirs] },
        conversation: { ...work, tokens: 400_000, worktree },
      }),
      there({
        account: 'b',
        elsewhere: true,
        folder: { path: `/home/me/${'long/'.repeat(50)}`, state: 'free' },
      }),
    );
    expect(plan.stays.find((l) => l.what === 'options')?.text).toBe(
      'Start options looser than office-server’s own default: the mode Bypass permissions and its other folders',
    );
    expect(whats(plan.doubts)).toEqual(['account', 'elsewhere', 'long-folder']);
    expect(whats(plan.lost)).toContain('worktree');
    expect([plan.inTheWay, plan.compactFirst]).toEqual([[], true]);
  });

  test('versions and sizes', () => {
    expect(olderVersion('2.1.90', '2.1.358 (Claude Code)')).toBe(true);
    expect(olderVersion('2.1.358', '2.1.358')).toBe(false);
    expect(olderVersion('3.0.0', '2.9.9')).toBe(false);
    expect(olderVersion('unknown', '2.9.9')).toBeNull();
    expect([0, 999, 1500, 12_400_000, 1e12].map(sizeWords)).toEqual([
      '0 bytes',
      '999 bytes',
      '1.5 kB',
      '12 MB',
      '1000 GB',
    ]);
  });
});

// ------------------------------------------------------------------ the steps

/** Both computers as the steps change them, and what kills Vitrine in the middle. */
class World {
  here = { awake: true, packs: new Set<string>(), signpost: false };
  there = { parts: false, unpacked: false, started: false, arrived: false };
  /** The record as it is on disk. */
  disk = '';
  at = 1_000;
  /** Thrown once: `before` a step's work, `half` way (done, not written down). */
  breaks: { step: number; when: 'before' | 'half' } | null = null;
  trace: string[] = [];

  write(move: MoveRecord): MoveRecord {
    this.disk = JSON.stringify(move);
    return this.read();
  }
  read = (): MoveRecord => JSON.parse(this.disk);

  check(): void {
    if (this.here.awake && this.there.started) throw new Error('awake in two places');
  }

  crash(step: number, when: 'before' | 'half'): void {
    if (this.breaks?.step !== step || this.breaks.when !== when) return;
    this.breaks = null;
    throw new Error('killed');
  }

  work(step: number): void {
    const { here, there } = this;
    if (step === 1) here.awake = false;
    if (step >= 2 && step <= 4) here.packs.add(`p${step}`);
    if (step === 5) there.parts = true;
    if (step === 6) {
      if (there.unpacked) throw new Error('unpacked over an unpack');
      there.unpacked = true;
    }
    if (step === 7) there.started = there.arrived = true;
    if (step === 8) here.signpost = true;
    if (step === 9) {
      here.packs.clear();
      there.parts = false;
    }
  }

  undo(act: UndoAct): void {
    const { here, there } = this;
    this.trace.push(act);
    if (act === 'wake') here.awake = true;
    if (act === 'drop-conversation-pack') here.packs.delete('p2');
    if (act === 'drop-work-pack') here.packs.delete('p3');
    if (act === 'drop-records-pack') here.packs.delete('p4');
    if (act === 'drop-parts') there.parts = false;
    if (act === 'undo-unpack') there.unpacked = false;
    if (act === 'stop-there') there.started = there.arrived = false;
  }

  /** What a runner does with the record until there is nothing left, or it is killed. */
  run(): void {
    for (let n = 0; n < 100; n++) {
      let move = this.read();
      const next = nextAct(move);
      this.check();
      this.at += 1;
      if (next.act === 'nothing') return;
      if (next.act === 'ask') {
        // Asked for its word while it is taken back, a start that did not arrive is refused for good.
        const word = this.there.arrived
          ? 'arrived'
          : move.state === 'undoing'
            ? 'refused'
            : 'not-started';
        this.write(otherSaid(move, word, this.at));
      } else if (next.act === 'undo') {
        this.undo(next.undo);
        this.write(undoDone(move, this.at));
      } else {
        this.crash(next.step, 'before');
        if (next.again) this.undo(next.again);
        if (next.step === 7 && move.there !== 'arrived') {
          move = this.write(startAsked(move, this.at));
          this.crash(7, 'before');
          this.work(7);
          this.crash(7, 'half');
          this.write(otherSaid(move, 'arrived', this.at));
          continue;
        }
        if (next.step !== 7) this.work(next.step);
        this.crash(next.step, 'half');
        this.write(stepDone(move, this.at));
      }
    }
    throw new Error('it never ends');
  }
}

const start = (movedBefore = 0) => {
  const world = new World();
  const given = { id: 'm-1', sessionId: 's-1', computerId: 'c-2', movedBefore };
  world.write(newMove(given, 1_000));
  return world;
};
const BEGUN = { awake: true, packs: new Set(), signpost: false };
const NOTHING_THERE = { parts: false, unpacked: false, started: false, arrived: false };
const EVERY = STEPS.flatMap(({ n }) => [[n, 'before'] as const, [n, 'half'] as const]);

describe('the steps', () => {
  test('all nine, one after the other: the session is there and only there', () => {
    const world = start(2);
    world.run();
    expect(world.read()).toMatchObject({ state: 'over', step: 9, count: 3, there: 'arrived' });
    expect(world.here).toEqual({ awake: false, packs: new Set(), signpost: true });
    expect(world.there).toEqual({ parts: false, unpacked: true, started: true, arrived: true });
  });

  test.each(EVERY)(
    'killed at step %d (%s): taken up again from the record, it arrives',
    (step, when) => {
      const world = start();
      world.breaks = { step, when };
      expect(() => world.run()).toThrow('killed');
      world.run();
      expect(world.read().state).toBe('over');
      expect(world.there).toEqual({ parts: false, unpacked: true, started: true, arrived: true });
      expect(world.here).toEqual({ awake: false, packs: new Set(), signpost: true });
    },
  );

  test.each(EVERY.filter(([step, when]) => step < 7 || (step === 7 && when === 'before')))(
    'failed at step %d (%s): everything is as it was, the session awake here',
    (step, when) => {
      const world = start();
      world.breaks = { step, when };
      expect(() => world.run()).toThrow('killed');
      world.write(stepFailed(world.read(), { why: 'the disk is full' }, world.at));
      expect(world.read()).toMatchObject({ state: 'undoing', why: 'the disk is full' });
      world.run();
      expect(world.read().state).toBe('undone');
      expect(world.here).toEqual(BEGUN as typeof world.here);
      expect(world.there).toEqual(NOTHING_THERE);
      // Every step that was begun, the last first.
      expect(world.trace.slice(-step)).toEqual(
        STEPS.slice(0, step)
          .map((s) => s.undo as UndoAct)
          .reverse(),
      );
    },
  );

  test('a start that worked while its answer was lost goes on, whatever was wanted here', () => {
    const world = start();
    world.breaks = { step: 7, when: 'half' };
    expect(() => world.run()).toThrow('killed');
    const lost = world.read();
    expect([lost.there, mayWakeHere(lost), canKeepHere(lost)]).toEqual([null, false, true]);
    const cancelled = world.write(cancelMove(lost, world.at));
    expect([nextAct(cancelled), mayWakeHere(cancelled)]).toEqual([{ act: 'ask' }, false]);
    world.run();
    expect(world.read().state).toBe('over');
    expect(world.here.awake).toBe(false);
  });

  test('it may wake here only when it cannot run there', () => {
    let move = newMove({ id: 'm', sessionId: 's', computerId: 'c', movedBefore: 0 }, 0);
    for (let n = 1; n < 7; n++) {
      expect([n, mayWakeHere(move), canCancel(move), canKeepHere(move)]).toEqual([
        n,
        false,
        true,
        false,
      ]);
      // Taken back before the start there: at once, the other computer need not answer.
      expect(mayWakeHere(cancelMove(move, 1))).toBe(true);
      move = stepDone(move, n);
    }
    const asked = startAsked(move, 7);
    expect(() => stepDone(asked, 8)).toThrow(MoveStateError);
    const failed = stepFailed(asked, { why: 'not signed in' }, 8);
    expect([failed.state, mayWakeHere(failed)]).toEqual(['undoing', false]);
    expect(mayWakeHere(otherSaid(failed, 'refused', 9))).toBe(true);
    const arrived = otherSaid(asked, 'arrived', 9);
    expect([canCancel(arrived), mayWakeHere(arrived), canKeepHere(arrived)]).toEqual([
      false,
      false,
      false,
    ]);
    expect(() => cancelMove(arrived, 10)).toThrow(MoveStateError);
    // Nothing after the switch takes it back.
    const switching = stepDone(arrived, 10);
    expect(stepFailed(switching, { why: 'busy' }, 11)).toMatchObject({ state: 'going', step: 8 });
    expect(otherSaid(switching, 'refused', 11)).toEqual(switching);
  });

  test('sending waits a day for the other computer, then goes back; an unanswered start waits on', () => {
    let move = newMove({ id: 'm', sessionId: 's', computerId: 'c', movedBefore: 0 }, 0);
    for (let n = 1; n < 5; n++) move = stepDone(move, 100);
    const lost = { why: 'office-server does not answer', unreachable: true };
    const waiting = stepFailed(move, lost, 100 + WAIT_MS - 1);
    expect(waiting).toMatchObject({ state: 'going', step: 5, why: lost.why });
    expect(stepFailed(waiting, lost, 100 + WAIT_MS).state).toBe('undoing');
    move = startAsked(stepDone(stepDone(move, 200), 200), 200);
    expect(stepFailed(move, lost, 200 + 9 * WAIT_MS)).toMatchObject({ state: 'going', step: 7 });
    // Kept here without its word: this copy counts more than the one there.
    const kept = keepHere(move, 300);
    expect([kept.state, kept.count, mayWakeHere(kept), nextAct(kept)]).toEqual([
      'kept',
      2,
      true,
      { act: 'nothing' },
    ]);
    expect(otherSaid(kept, 'arrived', 301)).toEqual(kept);
  });

  test('the words of the row, and of the signpost', () => {
    let move = newMove({ id: 'm', sessionId: 's', computerId: 'c', movedBefore: 0 }, 0);
    expect(movingWords(move, 'office-server')).toBe(
      'Moving to office-server: waiting for it to stop',
    );
    for (let n = 1; n < 5; n++) move = stepDone(move, n);
    expect(movingWords(move, 'office-server', { done: 12_000_000, all: 40_000_000 })).toBe(
      'Moving to office-server: sending 12 MB of 40 MB',
    );
    const post: Signpost = {
      sessionId: 's',
      computerId: 'c',
      computerName: 'office-server',
      movedAt: Date.UTC(2026, 0, 3, 12),
      count: 1,
      folder: '/Users/me/shop',
      left: null,
    };
    expect(signpostWords(post, undefined, 'UTC')).toBe('Moved to office-server on 3 January');
    expect(signpostWords(post, Date.UTC(2027, 1, 1), 'UTC')).toBe(
      'Moved to office-server on 3 January 2026',
    );
  });
});
