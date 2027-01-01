// What may start by itself (docs/scheduling.md, "Held while the machine is under load") and how many
// sessions may run (docs/sessions.md, "How many may run"): the heavy slot's grant while the machine
// is critical or strained, and the caps, by who started what. No server and no daemon.
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import {
  capLine,
  capRefusal,
  runningNow,
  sessionCaps,
  starterOf,
} from '../src/core/session-cap.ts';
import { recordSend } from '../src/core/session-sends.ts';
import { Slot, type SlotDeps, type Who } from '../src/core/slot.ts';
import { defaultConfig, type Heavy } from '../src/core/slot-config.ts';
import type { StartHold } from '../src/core/start-gate.ts';
import { loadNumbers, processWords } from '../src/shared/load-words.ts';
import type { MachineLoad } from '../src/shared/types.ts';

const home = mkdtempSync(join(tmpdir(), 'vitrine-gate-'));
process.env.VITRINE_HOME = home;
afterAll(() => rmSync(home, { recursive: true, force: true }));

const LOAD: MachineLoad = {
  level: 'strained',
  since: 1,
  reasons: ['cpu'],
  load1: 14.2,
  load5: 9.4,
  cores: 4,
  strainedAt: 8,
  criticalAt: 16,
  memory: 'ok',
  swapUsedMb: 4301,
  swapGrewMb: 0,
  heldSince: null,
  at: 1,
};
const HOLD: StartHold = {
  why: 'load',
  words: 'this machine is under load (load 31, memory critical)',
  since: 1,
  until: null,
};
const BUILD: Heavy = { kind: 'build', phrase: 'a build' };

describe('the heavy slot under load', () => {
  let n = 0;
  const machine = { gate: null as StartHold | null, load: null as MachineLoad | null };
  const deps: SlotDeps = {
    now: () => 1_800_000_000_000,
    processes: async () => [],
    alive: (pid) => pid !== null,
    signal: () => {},
    sleep: async () => {},
    gate: () => machine.gate,
    load: () => machine.load,
  };
  const slotOn = (gate: StartHold | null, load: MachineLoad | null = null) => {
    Object.assign(machine, { gate, load });
    return new Slot({
      dir: join(home, `slot-${++n}`),
      deps,
      config: () => ({ ...defaultConfig(), enabled: true, count: 1 }),
    });
  };
  const who = (session: string): Who => ({ session, label: session, cwd: '/work', pid: 100 });

  test('critical: a free slot is given to nobody new, and the refusal says why and what to do', () => {
    const slot = slotOn(HOLD);
    const answer = slot.request(who('a'), BUILD, 'bun run build');
    expect(answer.outcome).toBe('refused');
    if (answer.outcome !== 'refused') return;
    expect(answer.text).toContain(
      'the slot is given to nobody new for now: this machine is under load (load 31, memory critical)',
    );
    expect(answer.text).toContain('vitrine slot acquire');
    slot.close();
  });

  test('the session that holds it goes on, and one that waits gets it when the load is over', () => {
    const slot = slotOn(null);
    expect(slot.request(who('a'), BUILD, 'bun run build').outcome).toBe('granted');
    machine.gate = HOLD;
    expect(slot.request(who('a'), BUILD, 'bun run build').outcome).toBe('held');
    slot.close();

    const next = slotOn(HOLD);
    const ticket = next.enqueue(who('b'), 100);
    expect(next.take(ticket, who('b'))).toEqual({
      take: 'waiting',
      text: 'waiting; this machine is under load (load 31, memory critical)',
      ticket,
      gate: HOLD,
    });
    machine.gate = null;
    expect(next.take(ticket, who('b')).take).toBe('granted');
    next.close();
  });

  test('a person’s own shell is not held', () => {
    const slot = slotOn(HOLD);
    const me = who('manual-4711');
    expect(slot.take(slot.enqueue(me, 100), me).take).toBe('granted');
    slot.close();
  });

  test('strained: said with what to do, whether the slot is given or not; fine says nothing', () => {
    const advice =
      'The machine is strained (load 14): run one test file, wait before starting agents.';
    const slot = slotOn(null, LOAD);
    const granted = slot.request(who('a'), BUILD, 'bun run build');
    expect(granted.outcome === 'granted' && granted.text).toContain(advice);
    const refused = slot.request(who('b'), BUILD, 'bun run build');
    expect(refused.outcome === 'refused' && refused.text).toContain(advice);
    machine.load = { ...LOAD, level: 'fine' };
    const quiet = slot.request(who('c'), BUILD, 'bun run build');
    expect(quiet.outcome === 'refused' && quiet.text).not.toContain('The machine is');
    slot.close();
  });

  test('the numbers on one line, and the busiest programs', () => {
    expect(loadNumbers(LOAD)).toBe(
      'load 14 over 1 min, 9.4 over 5 min (strained from 8, critical from 16 on 4 performance cores), memory ok, 4.2 GB of swap in use',
    );
    const p = { command: 'bun', cpu: 115.4, session: 's', name: 'Checkout', hosted: null };
    expect(processWords([p])).toBe('bun 115% (Checkout)');
  });
});

describe('the caps on running sessions', () => {
  const db = open(':memory:');
  const running = (...ids: string[]) => ids.map((id) => ({ id, state: 'running' }));
  /** `vitrine session new` run by `from`, with or without a first prompt. */
  const startedBy = (id: string, from: string, text?: string) =>
    recordSend(
      db,
      { id, claudeSessionId: null, title: null },
      { by: 'session', sessionId: `claude-${from}`, hostedId: from, title: null },
      text ? { via: 'new', text } : { via: 'start' },
    );
  const CAPS = sessionCaps({});

  test('the defaults: none for the owner, 6 for what others start, 3 for each', () => {
    expect(CAPS).toEqual({ all: 0, started: 6, each: 3 });
    const many = { all: 50, by: new Map([['session:a', 3] as const, ['master', 3] as const]) };
    expect(capRefusal(CAPS, many, 'owner')).toBeNull();
    expect(capRefusal({ ...CAPS, all: 50 }, many, 'owner')).toContain('50 of 50 sessions run now');
  });

  test('counts what runs by who started it; one asleep, a prompt and the owner’s do not count', () => {
    startedBy('h1', 'a', 'Review the change');
    startedBy('h2', 'a');
    startedBy('h3', 'b');
    // A prompt sent to a session is no start of it.
    recordSend(
      db,
      { id: 'h9', claudeSessionId: null, title: null },
      { by: 'session', sessionId: 'claude-a', hostedId: 'a', title: null },
      { via: 'prompt', text: 'Go on' },
    );
    const now = runningNow(db, [
      ...running('h1', 'h2', 'h9', 'own'),
      { id: 'h3', state: 'exited' },
    ]);
    expect(now.all).toBe(4);
    expect([...now.by]).toEqual([['session:a', 2]]);
    expect(capLine(CAPS, now, 'session:a')).toBe(
      'running now: 2 of 3 this session may start, 2 of 6 that sessions, routines and the Master started',
    );
  });

  test('a routine’s session counts while its run does', () => {
    const add = (id: string, ended: number | null) =>
      db.sqlite
        .query(
          `INSERT INTO routine_runs (id, routine_id, trigger, due_at, outcome, hosted_id, ended_at)
           VALUES (?, 'r1', 'schedule', 1, 'running', ?, ?)`,
        )
        .run(`run-${id}`, id, ended);
    db.sqlite.exec('PRAGMA foreign_keys = OFF');
    add('h4', null);
    add('h5', 2);
    expect([...runningNow(db, running('h4', 'h5')).by]).toEqual([['routine:r1', 1]]);
  });

  test('over a cap: refused with the count, the setting and that nothing is queued', () => {
    const own = capRefusal(CAPS, { all: 3, by: new Map([['session:a', 3] as const]) }, 'session:a');
    expect(own).toContain('3 of 3 sessions that this session started run now');
    expect(own).toContain('Of these, started by one');
    expect(own).toContain('nothing is queued');
    const all = {
      all: 9,
      by: new Map([['session:a', 3] as const, ['session:b', 2] as const, ['master', 1] as const]),
    };
    expect(capRefusal(CAPS, all, 'session:c')).toContain('6 of 6 sessions');
    expect(capRefusal(CAPS, all, 'session:b')).toContain('6 of 6 sessions');
    expect(capRefusal(CAPS, { ...all, by: new Map([['session:a', 2]]) }, 'session:a')).toBeNull();
  });

  test('a starter goes by its hosted session, else by its Claude session', () => {
    expect(starterOf({ by: 'owner', hostedId: null, sessionId: null })).toBe('owner');
    expect(starterOf({ by: 'session', hostedId: 'h', sessionId: 's' })).toBe('session:h');
    expect(starterOf({ by: 'session', hostedId: null, sessionId: 's' })).toBe('session:s');
  });
});
