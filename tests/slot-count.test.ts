// The heavy slot with more than one slot (src/core/slot.ts) and its count (src/core/slot-count.ts):
// the automatic rule on a table of machines and how the machine is read, the count's logic on a
// test clock (grants up to N, the queue's order, one waiter per freed slot, release, session end,
// keep and the reaper per hold, a count lowered while more hold), the state's upgrade with a
// hold running, and a build of the one-slot state reading and writing the new one. The command
// and the hook as child processes are in slot-count-cli.test.ts.
import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runCommand } from '../src/core/run.ts';
import { type Proc, Slot, type SlotDeps, type Who } from '../src/core/slot.ts';
import {
  type CountSetting,
  defaultConfig,
  type Heavy,
  parseConfig,
  parseCount,
  patchConfig,
  type SlotConfig,
} from '../src/core/slot-config.ts';
import {
  autoCount,
  autoReason,
  coresFromSysctl,
  coresFromSysfs,
  type MachineFacts,
  machineFromEnv,
  memoryAsSold,
  slotCount,
} from '../src/core/slot-count.ts';
import { child } from './run-cli.ts';

const SLOT_COUNT = resolve(import.meta.dir, '../src/core/slot-count.ts');

const ROOT = mkdtempSync(join(tmpdir(), 'vitrine-slot-count-'));
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

let n = 0;
function folder(): string {
  const dir = join(ROOT, `s${++n}`);
  if (!dir.startsWith(tmpdir()) && !dir.startsWith('/private/var') && !dir.startsWith('/tmp')) {
    throw new Error(`refusing a slot folder outside the temporary folder: ${dir}`);
  }
  return dir;
}

const T0 = new Date(2026, 11, 7, 10, 0, 0).getTime();
const MIN = 60_000;
const GIB = 2 ** 30;

/** A machine the test drives, as in slot.test.ts, and what it has for the automatic count. */
class Machine implements SlotDeps {
  at = T0;
  procs: Proc[] = [];
  dead = new Set<number>();
  signals: [number, string][] = [];
  facts: MachineFacts | null = null;
  now = () => this.at;
  processes = async () => this.procs.map((p) => ({ ...p }));
  alive = (pid: number | null) =>
    pid !== null && !this.dead.has(pid) && (pid < 1000 || this.procs.some((p) => p.pid === pid));
  signal = (target: number, signal: 'SIGTERM' | 'SIGKILL') => {
    this.signals.push([target, signal]);
    this.procs = this.procs.filter((p) => p.pgid !== -target);
  };
  sleep = async () => {};
  machine = async () => this.facts;
}

/** A slot on, its count settable as the owner would set it. */
function slotWith(count: CountSetting, machine = new Machine(), more: Partial<SlotConfig> = {}) {
  const config = { ...defaultConfig(), enabled: true, count, ...more };
  const slot = new Slot({ dir: folder(), deps: machine, config: () => config });
  const setCount = (next: CountSetting) => {
    config.count = next;
  };
  return { slot, machine, setCount };
}

const who = (session: string, pid: number | null = 100): Who => ({
  session,
  label: session,
  cwd: `/work/${session}`,
  pid,
});
const BUILD: Heavy = { kind: 'build', phrase: 'a build' };
const SERVER: Heavy = { kind: 'server', phrase: 'a dev server' };
const text = (answer: { outcome: string; text?: string }) => answer.text ?? '';

describe('the automatic count', () => {
  const machine = (memoryGb: number, performanceCores: number, efficiencyCores = 0) => ({
    memoryGb,
    performanceCores,
    efficiencyCores,
  });

  test('one slot per 16 GB and per 4 performance cores, whichever fewer, from 1 to 4', () => {
    const table: [MachineFacts, number][] = [
      [machine(8, 4, 4), 1],
      [machine(16, 4, 6), 1],
      [machine(16, 8, 2), 1],
      [machine(24, 8, 4), 1],
      [machine(32, 8, 4), 2],
      [machine(32, 12, 4), 2],
      [machine(36, 10, 4), 2],
      [machine(64, 12, 4), 3],
      [machine(64, 16, 4), 4],
      [machine(128, 12, 4), 3],
      [machine(128, 16, 4), 4],
      [machine(512, 64), 4],
      [machine(64, 2), 1],
    ];
    for (const [facts, slots] of table) expect([facts, autoCount(facts)]).toEqual([facts, slots]);
    expect(autoReason(machine(16, 4, 6))).toBe('1 slot: 16 GB of memory, 4 performance cores');
    expect(autoReason(machine(64, 12, 4))).toBe('3 slots: 64 GB of memory, 12 performance cores');
  });

  test('memory counts as sold: what the system reports, rounded up to an even number of GB', () => {
    expect(memoryAsSold(16 * GIB)).toBe(16);
    // Linux keeps a little for itself: 16, 32 and 64 GB machines report a bit less.
    expect(memoryAsSold(15.5 * GIB)).toBe(16);
    expect(memoryAsSold(31.26 * GIB)).toBe(32);
    expect(memoryAsSold(62.7 * GIB)).toBe(64);
    expect(memoryAsSold(18 * GIB)).toBe(18);
    expect(memoryAsSold(7.6 * GIB)).toBe(8);
  });

  test('macOS: performance and efficiency levels; an Intel Mac: every core', () => {
    const silicon = [
      'hw.nperflevels: 2',
      'hw.physicalcpu: 10',
      'hw.perflevel0.physicalcpu: 4',
      'hw.perflevel1.physicalcpu: 6',
    ].join('\n');
    expect(coresFromSysctl(silicon, 10)).toEqual({ performanceCores: 4, efficiencyCores: 6 });
    expect(coresFromSysctl('hw.physicalcpu: 8\n', 16)).toEqual({
      performanceCores: 8,
      efficiencyCores: 0,
    });
    expect(coresFromSysctl('', 12)).toEqual({ performanceCores: 12, efficiencyCores: 0 });
  });

  test('macOS: the cores are read under a service PATH without /usr/sbin, as launchd gives', async () => {
    if (process.platform !== 'darwin') return;
    const names = ['hw.nperflevels', 'hw.physicalcpu', 'hw.perflevel0.physicalcpu'];
    const direct = await runCommand(['/usr/sbin/sysctl', ...names, 'hw.perflevel1.physicalcpu'], {
      timeoutMs: 3000,
    });
    const expected = coresFromSysctl(direct.out, availableParallelism());
    // A process started the way launchd starts the server: PATH as the install writes it.
    const script = `const { measureMachine } = await import(${JSON.stringify(SLOT_COUNT)});
      const m = await measureMachine();
      console.log(JSON.stringify({ performanceCores: m.performanceCores, efficiencyCores: m.efficiencyCores }));`;
    const ran = await child([process.execPath, '-e', script], {
      env: { HOME: tmpdir(), PATH: '/usr/local/bin:/usr/bin:/bin' },
    });
    expect(ran.code).toBe(0);
    expect(JSON.parse(ran.out)).toEqual(expected);
  });

  /** A Linux sysfs: each processor's core siblings, capacity, and Intel's cpu_atom list. */
  function sysfs(cpus: { siblings: string; capacity?: number }[], atom?: string): string {
    const root = folder();
    const cpuDir = join(root, 'system', 'cpu');
    cpus.forEach((cpu, i) => {
      mkdirSync(join(cpuDir, `cpu${i}`, 'topology'), { recursive: true });
      writeFileSync(join(cpuDir, `cpu${i}`, 'topology', 'core_cpus_list'), `${cpu.siblings}\n`);
      if (cpu.capacity) writeFileSync(join(cpuDir, `cpu${i}`, 'cpu_capacity'), `${cpu.capacity}\n`);
    });
    writeFileSync(join(cpuDir, 'online'), `0-${cpus.length - 1}\n`);
    if (atom) {
      mkdirSync(join(root, 'cpu_atom'), { recursive: true });
      writeFileSync(join(root, 'cpu_atom', 'cpus'), `${atom}\n`);
    }
    return root;
  }

  test('Linux: physical cores, without the efficiency ones the kernel marks', () => {
    // 8 cores with two threads each: processors n and n+8 share a core.
    const smt = Array.from({ length: 16 }, (_, i) => ({ siblings: `${i % 8},${(i % 8) + 8}` }));
    expect(coresFromSysfs(sysfs(smt))).toEqual({ performanceCores: 8, efficiencyCores: 0 });
    // Intel hybrid: 6 performance cores with two threads (0-11), 8 efficiency cores (12-19).
    const hybrid = [
      ...Array.from({ length: 12 }, (_, i) => ({ siblings: `${i - (i % 2)}-${i - (i % 2) + 1}` })),
      ...Array.from({ length: 8 }, (_, i) => ({ siblings: String(12 + i) })),
    ];
    expect(coresFromSysfs(sysfs(hybrid, '12-19'))).toEqual({
      performanceCores: 6,
      efficiencyCores: 8,
    });
    // ARM: 4 small cores of capacity 446, 4 large ones of 1024.
    const arm = Array.from({ length: 8 }, (_, i) => ({
      siblings: String(i),
      capacity: i < 4 ? 446 : 1024,
    }));
    expect(coresFromSysfs(sysfs(arm))).toEqual({ performanceCores: 4, efficiencyCores: 4 });
    expect(coresFromSysfs(join(folder(), 'none'))).toBeNull();
  });

  test('a machine for tests in the environment; the count from the setting and the machine', () => {
    expect(machineFromEnv('64,12,4')).toEqual({
      memoryGb: 64,
      performanceCores: 12,
      efficiencyCores: 4,
    });
    expect(machineFromEnv('lots')).toBeNull();
    expect(machineFromEnv(undefined)).toBeNull();
    const facts = machine(64, 12, 4);
    expect(slotCount('auto', facts)).toEqual({
      value: 3,
      setting: 'auto',
      auto: { value: 3, ...facts },
      max: 8,
    });
    expect(slotCount(2, facts).value).toBe(2);
    // Nothing measured: one slot.
    expect(slotCount('auto', null)).toMatchObject({ value: 1, auto: null });
  });

  test('the setting: auto or 1 to 8; a bad value in the file is auto, in a request refused', () => {
    expect(parseCount('auto')).toBe('auto');
    expect(parseCount('3')).toBe(3);
    expect(parseCount(8)).toBe(8);
    for (const bad of [0, 9, 2.5, '-1', 'many', null]) expect(parseCount(bad)).toBeNull();
    expect(parseConfig({ count: 4 }).count).toBe(4);
    expect(parseConfig({ count: 40 }).count).toBe('auto');
    expect(defaultConfig().count).toBe('auto');
    expect(patchConfig(defaultConfig(), { count: 2 }).count).toBe(2);
    expect(() => patchConfig(defaultConfig(), { count: 12 })).toThrow(/count: auto, or/);
  });
});

describe('several slots', () => {
  test('up to N hold at once, each in its own slot; the next is refused with the count', () => {
    const { slot, machine } = slotWith(2);
    expect(slot.request(who('a'), BUILD, 'npm run build').outcome).toBe('granted');
    machine.at += 3 * MIN;
    const second = slot.request(who('b', 200), SERVER, 'npm run dev');
    expect(second.outcome).toBe('granted');
    expect(text(second)).toContain(
      'holds one of the heavy slots (2 heavy processes at a time on this machine)',
    );
    expect(slot.state().holds.map((h) => [h.slot, h.session])).toEqual([
      [1, 'a'],
      [2, 'b'],
    ]);
    // Each session's next heavy command goes through on its own hold.
    expect(slot.request(who('b', 200), BUILD, 'npm run build').outcome).toBe('held');
    machine.at += 2 * MIN;
    const third = slot.request(who('c', 300), BUILD, 'npm run build');
    expect(third.outcome).toBe('refused');
    expect(text(third)).toContain(
      "This starts a build, which needs one of this machine's 2 heavy slots, and Vitrine says " +
        'all 2 are held: by a (session a) for 5m; by b (session b) for 2m.',
    );
    expect(text(third)).toContain('Wait for one: run `vitrine slot acquire`');
    expect(slot.state().runs.map((r) => [r.slot, r.command])).toEqual([
      [1, 'npm run build'],
      [2, 'npm run dev'],
      [2, 'npm run build'],
    ]);
  });

  test('a refusal says the place in the queue, waiting or about to', () => {
    const { slot } = slotWith(2);
    slot.request(who('a'), BUILD, 'npm run build');
    slot.request(who('b'), BUILD, 'npm run build');
    slot.enqueue(who('w1'), 501);
    slot.enqueue(who('w2'), 502);
    expect(text(slot.request(who('c'), BUILD, 'npm ci'))).toContain(
      '2 sessions are already waiting; this session would be 3rd.',
    );
    // w2 already waits (its acquire runs) and tries the command again.
    expect(text(slot.request(who('w2'), BUILD, 'npm ci'))).toContain(
      'This session is 2nd in the queue.',
    );
  });

  test('the hook does not jump the queue: a free slot goes to the first waiting', async () => {
    const { slot } = slotWith(2);
    slot.request(who('a'), BUILD, 'npm run build');
    slot.request(who('b'), BUILD, 'npm run build');
    const ticket = slot.enqueue(who('w'), 501);
    await slot.release({ session: 'a' }, 'by its session');
    const jumped = slot.request(who('x'), BUILD, 'npm run build');
    expect(jumped.outcome).toBe('refused');
    expect(text(jumped)).toContain(
      'Vitrine says 1 of the 2 is free but goes to the sessions waiting ahead. 1 session is ' +
        'already waiting; this session would be 2nd.',
    );
    expect(slot.take(ticket, who('w')).take).toBe('granted');
    expect(slot.state().holds.map((h) => [h.slot, h.session])).toEqual([
      [1, 'w'],
      [2, 'b'],
    ]);
  });

  test('one waiter per freed slot, in the order they came, whoever tries first', async () => {
    const { slot, setCount } = slotWith(2);
    slot.request(who('h1'), BUILD, 'npm run build');
    slot.request(who('h2'), BUILD, 'npm run build');
    const waiters = ['w1', 'w2', 'w3', 'w4'].map((s, i) => ({
      s,
      t: slot.enqueue(who(s), 500 + i),
    }));
    /** Every waiter still waiting tries, the last to come first; returns who got a slot. */
    const everyoneTries = () =>
      [...waiters]
        .reverse()
        .filter((w) => !slot.state().holds.some((h) => h.session === w.s))
        .filter((w) => slot.take(w.t, who(w.s)).take === 'granted')
        .map((w) => w.s);
    expect(everyoneTries()).toEqual([]);
    await slot.release({ session: 'h1' }, 'by its session');
    expect(everyoneTries()).toEqual(['w1']);
    expect(everyoneTries()).toEqual([]);
    // Two freed at once: two waiters, the next two in line.
    await slot.release({ all: true }, 'forced');
    expect(everyoneTries().sort()).toEqual(['w2', 'w3']);
    // w3 tried first and took slot 1: the order of tries decides the slot, never who gets one.
    expect(slot.take(waiters[3]?.t ?? 0, who('w4')).text).toBe(
      'waiting; 2 of 2 held: by w3 (session w3) for 0s; by w2 (session w2) for 0s',
    );
    // A higher count frees a slot for the last one.
    setCount(3);
    expect(everyoneTries()).toEqual(['w4']);
    expect(slot.state().holds.map((h) => [h.slot, h.session])).toEqual([
      [1, 'w3'],
      [2, 'w2'],
      [3, 'w4'],
    ]);
  });

  test('a count lowered while more hold: nobody is stopped; no grant until fewer hold', async () => {
    const { slot, machine, setCount } = slotWith(3);
    for (const s of ['a', 'b', 'c']) slot.request(who(s), BUILD, 'npm run build');
    machine.procs = [1000, 1001, 1002].map((pid) => ({
      pid,
      ppid: 100,
      pgid: pid,
      start: T0,
      cpu: 0,
      command: "zsh -c eval 'npm run build'",
    }));
    setCount(1);
    machine.at += 30_000;
    expect(await slot.reap({ force: true })).toBeNull();
    expect(slot.state().holds).toHaveLength(3);
    expect(machine.signals).toEqual([]);
    const refused = slot.request(who('d'), BUILD, 'npm ci');
    expect(text(refused)).toContain(
      "which needs this machine's one heavy slot, and Vitrine says 3 sessions hold one, more " +
        'than the 1 allowed now: by a',
    );
    const ticket = slot.enqueue(who('d'), 600);
    await slot.release({ session: 'a' }, 'by its session');
    expect(slot.take(ticket, who('d')).take).toBe('waiting');
    await slot.release({ session: 'c' }, 'by its session');
    expect(slot.take(ticket, who('d')).take).toBe('waiting');
    await slot.release({ session: 'b' }, 'by its session');
    expect(slot.take(ticket, who('d')).take).toBe('granted');
    expect(slot.state().holds.map((h) => [h.slot, h.session])).toEqual([[1, 'd']]);
  });

  test('release and session end free one hold and stop only what it recorded', async () => {
    const { slot, machine } = slotWith(2);
    slot.request(who('a', 100), SERVER, 'npm run dev');
    slot.request(who('b', 200), SERVER, 'npm run dev');
    const shell = (pid: number, ppid: number): Proc => ({
      pid,
      ppid,
      pgid: pid,
      start: T0,
      cpu: 0,
      command: "/bin/zsh -c eval 'npm run dev'",
    });
    machine.procs = [shell(1100, 100), shell(1200, 200)];
    await slot.reap({ force: true });
    expect(slot.state().runs.map((r) => [r.slot, r.pgid])).toEqual([
      [1, 1100],
      [2, 1200],
    ]);
    const done = await slot.release({ session: 'b' }, 'by its session');
    expect(done.stopped).toEqual([1200]);
    expect(machine.signals).toEqual([[-1200, 'SIGTERM']]);
    expect(slot.state().holds.map((h) => h.session)).toEqual(['a']);
    expect(await slot.sessionEnded('a')).toBe(true);
    expect(machine.signals).toEqual([
      [-1200, 'SIGTERM'],
      [-1100, 'SIGTERM'],
    ]);
    expect(slot.state().holds).toEqual([]);
  });

  test('keep and unkeep act on one hold; the reaper judges each hold by its own rules', async () => {
    const { slot, machine } = slotWith(4);
    slot.request(who('kept', 101), BUILD, 'npm run build');
    slot.request(who('idle', 102), BUILD, 'npm run build');
    slot.request(who('server', 103), SERVER, 'npm run dev');
    slot.request(who('gone', 104), BUILD, 'npm run build');
    expect(slot.keep(null, { session: 'kept' })?.slot).toBe(1);
    machine.procs = [
      { pid: 1300, ppid: 103, pgid: 1300, start: T0, cpu: 1, command: "sh -c eval 'npm run dev'" },
    ];
    machine.dead.add(104);
    machine.at += 30_000;
    expect(await slot.reap({ force: true })).toBe('its session was gone');
    // The server stays busy; nothing runs for "idle": it ends after 5 minutes, alone.
    for (let i = 0; i < 12; i++) {
      machine.at += 30_000;
      const server = machine.procs[0];
      if (server) server.cpu += 5;
      await slot.reap({ force: true });
    }
    expect(slot.state().holds.map((h) => h.session)).toEqual(['kept', 'server']);
    expect(slot.state().events.find((e) => e.what === 'reaped')?.session).toBe('idle');
    // Then the server goes idle for 16 minutes: stopped, its hold ended; the kept one stays.
    machine.at += 16 * MIN;
    expect(await slot.reap({ force: true })).toMatch(/^the dev server was idle/);
    expect(machine.signals).toEqual([[-1300, 'SIGTERM']]);
    expect(slot.state().holds.map((h) => h.session)).toEqual(['kept']);
    // Past the cap, the kept one stays until unkept.
    machine.at += 4 * 60 * MIN;
    expect(await slot.reap({ force: true })).toBeNull();
    expect(slot.unkeep({ session: 'kept' })?.keepUntil).toBe(0);
    expect(await slot.reap({ force: true })).toBe('the 3h00m cap was reached');
  });

  test('keep names a hold: its session’s, the only one, or none when several and none mine', () => {
    const { slot } = slotWith(2);
    slot.request(who('a'), BUILD, 'npm run build');
    expect(slot.keep(30, { session: 'x', orOnly: true })?.session).toBe('a');
    slot.request(who('b'), BUILD, 'npm run build');
    expect(slot.keep(30, { session: 'x', orOnly: true })).toBeNull();
    expect(slot.keep(30, { session: 'b' })?.session).toBe('b');
    // No session named: the first hold, as an older page asks.
    expect(slot.keep(30)?.session).toBe('a');
  });

  test('auto: the machine measured once and kept; nothing known gives one slot', async () => {
    const machine = new Machine();
    const { slot } = slotWith('auto', machine);
    expect(slot.count()).toMatchObject({ value: 1, setting: 'auto', auto: null });
    machine.facts = { memoryGb: 64, performanceCores: 12, efficiencyCores: 4 };
    await slot.measure();
    expect(slot.count()).toMatchObject({ value: 3, auto: { value: 3, memoryGb: 64 } });
    for (const s of ['a', 'b', 'c']) {
      expect(slot.request(who(s), BUILD, 'npm run build').outcome).toBe('granted');
    }
    expect(slot.request(who('d'), BUILD, 'npm run build').outcome).toBe('refused');
    // Kept: a later machine answer is read only when asked afresh.
    machine.facts = { memoryGb: 16, performanceCores: 4, efficiencyCores: 6 };
    await slot.measure();
    expect(slot.count().value).toBe(3);
    await slot.measure({ fresh: true });
    expect(slot.count().value).toBe(1);
  });
});

// ------------------------------------------------------------------ the state

/** The one-slot state as version 1 of src/core/slot.ts made it (user_version 1). */
const V1_SCHEMA = `
CREATE TABLE IF NOT EXISTS hold (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  session TEXT NOT NULL, label TEXT NOT NULL, cwd TEXT, pid INTEGER,
  kind TEXT, phrase TEXT NOT NULL, command TEXT NOT NULL,
  acquired_at INTEGER NOT NULL, last_active INTEGER NOT NULL,
  keep_until INTEGER NOT NULL DEFAULT 0, cpu REAL, cpu_at INTEGER
);
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT, command TEXT NOT NULL, at INTEGER NOT NULL,
  pgid INTEGER, leader_start INTEGER, members TEXT NOT NULL DEFAULT '[]',
  settled INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS waiters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session TEXT NOT NULL, label TEXT NOT NULL, cwd TEXT, pid INTEGER, since INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL, what TEXT NOT NULL, session TEXT, label TEXT, detail TEXT
);
CREATE INDEX IF NOT EXISTS events_at ON events (at);
CREATE TABLE IF NOT EXISTS notices (session TEXT PRIMARY KEY, at INTEGER NOT NULL, text TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

/**
 * The statements version 1 runs, word for word: an older binary (a hook during a deploy, or a
 * build rolled back to) on the new state.
 */
const V1 = {
  version: 'PRAGMA user_version',
  hold: 'SELECT * FROM hold WHERE id = 1',
  runs: 'SELECT * FROM runs ORDER BY id',
  signatureHold: 'SELECT session, acquired_at, keep_until FROM hold WHERE id = 1',
  signatureRuns: "SELECT GROUP_CONCAT(members, '|') AS m FROM runs",
  grantClear: 'DELETE FROM runs',
  grant: `INSERT OR REPLACE INTO hold (id, session, label, cwd, pid, kind, phrase, command,
           acquired_at, last_active, keep_until, cpu, cpu_at)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL)`,
  grantWaiters: 'DELETE FROM waiters WHERE session = ?',
  record: 'INSERT INTO runs (kind, command, at) VALUES (?, ?, ?)',
  held: 'UPDATE hold SET last_active = ?, pid = COALESCE(pid, ?) WHERE id = 1',
  adopt: 'UPDATE runs SET pgid = ?, leader_start = ?, members = ? WHERE id = ?',
  settle: 'DELETE FROM runs WHERE id = ?',
  cpu: 'UPDATE hold SET cpu = ?, cpu_at = ? WHERE id = 1',
  keep: 'UPDATE hold SET keep_until = ?, last_active = ? WHERE id = 1',
  freeHold: 'DELETE FROM hold WHERE id = 1',
  freeRuns: 'DELETE FROM runs',
};

describe('the state file', () => {
  test('a version 1 file with a hold running is upgraded in place; the hold carries on', async () => {
    const dir = folder();
    mkdirSync(dir, { recursive: true });
    const old = new Database(join(dir, 'slot.db'), { create: true });
    old.exec('PRAGMA journal_mode = WAL');
    old.exec(V1_SCHEMA);
    old.exec('PRAGMA user_version = 1');
    old
      .query(V1.grant)
      .run('a', 'api', '/work/api', 100, 'server', 'a dev server', 'npm run dev', T0, T0);
    old.query(V1.record).run('server', 'npm run dev', T0);
    old.query(V1.adopt).run(1100, T0, JSON.stringify([{ pid: 1100, start: T0 }]), 1);
    old
      .query(
        "INSERT INTO waiters (session, label, cwd, pid, since) VALUES ('w', 'w', NULL, 501, ?)",
      )
      .run(T0);
    old.close();

    const machine = new Machine();
    machine.procs = [
      { pid: 1100, ppid: 100, pgid: 1100, start: T0, cpu: 1, command: "sh -c eval 'npm run dev'" },
    ];
    const slot = new Slot({
      dir,
      deps: machine,
      config: () => ({ ...defaultConfig(), enabled: true, count: 2 }),
    });
    const state = slot.state();
    expect(state.holds.map((h) => [h.slot, h.session, h.command])).toEqual([
      [1, 'a', 'npm run dev'],
    ]);
    expect(state.runs.map((r) => [r.id, r.slot, r.pgid, r.members.length])).toEqual([
      [1, 1, 1100, 1],
    ]);
    expect(state.queue.map((w) => w.session)).toEqual(['w']);
    expect(slot.db.query('PRAGMA user_version').get()).toEqual({ user_version: 3 });
    // The hold's session goes on; a second slot is there for the session waiting.
    expect(slot.request(who('a'), BUILD, 'npm run build').outcome).toBe('held');
    expect(slot.state().runs.map((r) => r.id)).toEqual([1, 2]);
    expect(slot.take(state.queue[0]?.id ?? 0, who('w', 501)).take).toBe('granted');
    // Its recorded server is still the one a release stops.
    await slot.release({ session: 'a' }, 'by its session');
    expect(machine.signals).toEqual([[-1100, 'SIGTERM']]);
    slot.close();
  });

  test('an older build sees slot 1 as the only slot and leaves the others alone', () => {
    const { slot, machine } = slotWith(2);
    slot.request(who('a', 101), BUILD, 'npm run build');
    slot.request(who('b', 102), SERVER, 'npm run dev');
    const old = new Database(join(slot.db.filename));
    // Its start: the file is version 1 or later, so it makes nothing.
    expect(Number((old.query(V1.version).get() as { user_version: number }).user_version)).toBe(3);
    expect(old.query(V1.hold).get()).toMatchObject({
      id: 1,
      session: 'a',
      command: 'npm run build',
    });
    expect((old.query(V1.runs).all() as { command: string }[]).map((r) => r.command)).toEqual([
      'npm run build',
    ]);
    expect(old.query(V1.signatureHold).get()).toMatchObject({ session: 'a' });
    expect(old.query(V1.signatureRuns).get()).toEqual({ m: '[]' });

    // a's next heavy command, as the older hook records it; a reaper pass of its own.
    old.query(V1.record).run('install', 'npm ci', machine.at);
    old.query(V1.held).run(machine.at + 1000, 101);
    const ids = (old.query(V1.runs).all() as { id: number }[]).map((r) => r.id);
    old.query(V1.adopt).run(1500, T0, JSON.stringify([{ pid: 1500, start: T0 }]), ids[1] ?? 0);
    old.query(V1.settle).run(ids[0] ?? 0);
    old.query(V1.cpu).run(2.5, machine.at);
    old.query(V1.keep).run(machine.at + 60 * MIN, machine.at);
    expect(slot.state().holds.map((h) => [h.slot, h.session, h.keepUntil, h.cpu])).toEqual([
      [1, 'a', machine.at + 60 * MIN, 2.5],
      [2, 'b', 0, null],
    ]);
    expect(slot.state().runs.map((r) => [r.slot, r.command, r.pgid])).toEqual([
      [2, 'npm run dev', null],
      [1, 'npm ci', 1500],
    ]);

    // The older build frees slot 1 (a release, or its reaper): b's hold and runs stay.
    old.query(V1.freeHold).run();
    old.query(V1.freeRuns).run();
    expect(slot.state().holds.map((h) => h.session)).toEqual(['b']);
    expect(slot.state().runs.map((r) => [r.slot, r.command])).toEqual([[2, 'npm run dev']]);

    // It sees the slot free and grants it to c: slot 1 again.
    old.query(V1.grantClear).run();
    old
      .query(V1.grant)
      .run('c', 'c', '/work/c', 103, 'build', 'a build', 'make', machine.at, machine.at);
    old.query(V1.grantWaiters).run('c');
    expect(slot.state().holds.map((h) => [h.slot, h.session])).toEqual([
      [1, 'c'],
      [2, 'b'],
    ]);
    // The new build counts the older build's grant: both slots held.
    expect(slot.request(who('d'), BUILD, 'npm ci').outcome).toBe('refused');

    // Granting slot 1 to b (which holds slot 2) moves b, its runs with it: never two holds.
    old.query(V1.freeHold).run();
    old.query(V1.freeRuns).run();
    old
      .query(V1.grant)
      .run('b', 'b', '/work/b', 102, 'build', 'a build', 'make', machine.at, machine.at);
    expect(slot.state().holds.map((h) => [h.slot, h.session])).toEqual([[1, 'b']]);
    expect(slot.state().runs.map((r) => [r.slot, r.command])).toEqual([[1, 'npm run dev']]);
    old.close();
  });

  test('two processes opening a version 1 file at once upgrade it once', () => {
    const dir = folder();
    mkdirSync(dir, { recursive: true });
    const old = new Database(join(dir, 'slot.db'), { create: true });
    old.exec(V1_SCHEMA);
    old.exec('PRAGMA user_version = 1');
    old.close();
    const one = new Slot({ dir, deps: new Machine() });
    const two = new Slot({ dir, deps: new Machine() });
    expect(two.state().holds).toEqual([]);
    expect(one.db.query('PRAGMA user_version').get()).toEqual({ user_version: 3 });
    one.close();
    two.close();
  });
});
