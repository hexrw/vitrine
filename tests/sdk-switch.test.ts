// Moving a session between a terminal and the Agent SDK (src/daemon/switch.ts) on a store of its
// own and a scripted daemon: what refuses a switch and in which words, the order of its steps, and
// what each failure leaves of the record. No process and no socket.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SDK_NO_BYPASS } from '../src/core/agent/session-options.ts';
import { open } from '../src/core/db.ts';
import {
  createHosted,
  deleteHosted,
  getHosted,
  HostedError,
  type HostedPatch,
  type HostedRow,
  updateHosted,
} from '../src/core/hosted.ts';
import {
  KindSwitch,
  type KindSwitchOptions,
  SWITCH_ARCHIVED,
  SWITCH_AS_IT_WAS,
  SWITCH_BUSY,
  SWITCH_DRAFT,
  SWITCH_ENDED,
  SWITCH_ENDING,
  SWITCH_NO_BOX,
  SWITCH_NO_ID,
  SWITCH_QUEUED,
  SWITCH_SLEEPS,
  SWITCH_STARTING,
  SWITCH_STOPPING,
  SWITCH_WAITS,
  SWITCH_WORKS,
  type SwitchFacts,
  switchBackground,
  switchNotEnded,
  switchNotStarted,
} from '../src/daemon/switch.ts';
import type { HostedBacking } from '../src/shared/types.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-sdk-switch-'));
process.env.VITRINE_HOME = HOME;
const db = open();
afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

const made: string[] = [];
beforeEach(() => {
  for (const id of made.splice(0)) deleteHosted(db, id);
});

function make(backing: HostedBacking, patch: HostedPatch = {}): HostedRow {
  const row = createHosted(db, {
    cwd: HOME,
    title: 'Tide',
    claudeSessionId: 'c-1',
    state: 'running',
    origin: 'new',
    backing,
  });
  made.push(row.id);
  return updateHosted(db, row.id, { pid: 4000, ...patch }) ?? row;
}

const rowOf = (id: string): HostedRow => {
  const row = getHosted(db, id);
  if (!row) throw new Error(`no record ${id}`);
  return row;
};

const QUIET: SwitchFacts = {
  starting: false,
  ending: false,
  waits: false,
  works: false,
  queued: false,
  left: null,
  draft: undefined,
};

interface Rig {
  kinds: KindSwitch;
  /** What was done, in order, with the record as it was then. */
  steps: string[];
  facts: SwitchFacts;
  stopping: boolean;
}

/** A daemon whose steps are written down; `given` replaces some of them. */
function rig(facts: Partial<SwitchFacts> = {}, given: Partial<KindSwitchOptions> = {}): Rig {
  const steps: string[] = [];
  const at = (what: string, id: string): void => {
    const { backing, state, pid } = rowOf(id);
    steps.push(`${what}: ${backing} ${state} ${pid}`);
  };
  const r: Rig = {
    steps,
    facts: { ...QUIET, ...facts },
    stopping: false,
    kinds: new KindSwitch({
      db,
      stopping: () => r.stopping,
      facts: () => r.facts,
      startOptions: () => ({}),
      refuseDuplicate: () => {},
      background: async () => null,
      end: async ({ id }) => {
        at('end', id);
        updateHosted(db, id, { state: 'exited', pid: null, exitReason: 'stopped' });
        return null;
      },
      moved: ({ id }) => at('moved', id),
      start: async (id) => {
        at('start', id);
        updateHosted(db, id, { state: 'running', pid: 6000 });
      },
      log: () => {},
      ...given,
    }),
  };
  return r;
}

const other = (kind: HostedBacking): HostedBacking => (kind === 'chat' ? 'terminal' : 'chat');
const KINDS: HostedBacking[] = ['terminal', 'chat'];

describe('a switch', () => {
  test.each(KINDS)('of one that runs in %s: ended, written, started', async (from) => {
    const r = rig(from === 'terminal' ? { draft: '' } : {});
    const { id } = make(from);
    const to = other(from);
    expect(await r.kinds.to(id, to)).toEqual({ ok: true });
    expect(r.steps).toEqual([
      `end: ${from} running 4000`,
      `moved: ${to} sleeping null`,
      `start: ${to} sleeping null`,
    ]);
    expect(rowOf(id)).toMatchObject({
      backing: to,
      state: 'running',
      pid: 6000,
      claudeSessionId: 'c-1',
    });
    expect(r.kinds.under(id)).toBeNull();
  });

  test.each(KINDS)('of one that sleeps in %s: only its kind changes', async (from) => {
    const r = rig({}, { background: () => Promise.reject(new Error('not asked')) });
    const row = make(from, { state: 'sleeping', pid: null });
    expect(await r.kinds.to(row.id, other(from))).toEqual({ ok: true });
    expect(r.steps).toEqual([`moved: ${other(from)} sleeping null`]);
    const { updatedAt: _, ...now } = rowOf(row.id);
    const { updatedAt: __, ...before } = row;
    expect(now).toEqual({ ...before, backing: other(from) });
  });

  test('to the kind it is: ok, and nothing is done, whatever it does now', async () => {
    const r = rig({ works: true });
    const row = make('chat');
    expect(await r.kinds.to(row.id, 'chat')).toEqual({ ok: true });
    expect(r.steps).toEqual([]);
    expect(rowOf(row.id)).toEqual(row);
  });

  test('of no session: thrown, as any call', async () => {
    await expect(rig().kinds.to('nobody', 'chat')).rejects.toMatchObject({ status: 404 });
  });

  test('back to a terminal needs no Claude session id: one never prompted starts anew', async () => {
    const { id } = make('chat', { claudeSessionId: null });
    expect(await rig().kinds.to(id, 'terminal')).toEqual({ ok: true });
  });
});

describe('refused, with nothing done', () => {
  const box = { draft: '' };
  const gone = (words: string) => () => {
    throw new HostedError(words, 409);
  };
  const refusals: [
    string,
    HostedBacking,
    HostedPatch,
    Partial<SwitchFacts>,
    Partial<KindSwitchOptions>,
    string,
  ][] = [
    ['archived', 'terminal', { archivedAt: 1 }, box, {}, SWITCH_ARCHIVED],
    ['ended', 'chat', { state: 'exited' }, {}, {}, SWITCH_ENDED],
    ['starting', 'chat', { state: 'sleeping' }, { starting: true }, {}, SWITCH_STARTING],
    ['being stopped', 'chat', {}, { ending: true }, {}, SWITCH_ENDING],
    ['a held request', 'chat', {}, { waits: true, works: true }, {}, SWITCH_WAITS],
    ['a dialog as it starts', 'terminal', {}, { waits: true, starting: true }, {}, SWITCH_WAITS],
    ['a turn', 'terminal', {}, { ...box, works: true }, {}, SWITCH_WORKS],
    ['a message on its way', 'chat', {}, { queued: true }, {}, SWITCH_QUEUED],
    ['a draft', 'terminal', {}, { draft: 'half a tho' }, {}, SWITCH_DRAFT],
    ['no input box on the screen', 'terminal', {}, { draft: null }, {}, SWITCH_NO_BOX],
    ['an old process left', 'chat', { state: 'sleeping' }, { left: 9 }, {}, switchNotEnded(9)],
    ['no Claude session id', 'terminal', { claudeSessionId: null }, box, {}, SWITCH_NO_ID],
    [
      'bypass permissions',
      'terminal',
      {},
      box,
      { startOptions: () => ({ permissionMode: 'bypassPermissions' }) },
      SDK_NO_BYPASS,
    ],
    [
      'options a start would refuse',
      'chat',
      {},
      {},
      { startOptions: gone('the folder /Users/me/gone is gone') },
      'the folder /Users/me/gone is gone',
    ],
    [
      'the same Claude session elsewhere',
      'chat',
      { state: 'sleeping' },
      {},
      { refuseDuplicate: gone('still running (pid 7)') },
      'still running (pid 7)',
    ],
    [
      'something in the background',
      'terminal',
      {},
      box,
      { background: async () => 'npm run watch' },
      switchBackground('npm run watch'),
    ],
  ];
  test.each(refusals)('%s', async (_what, from, patch, facts, given, why) => {
    const r = rig(facts, given);
    const row = make(from, patch);
    expect(await r.kinds.to(row.id, other(from))).toEqual({ ok: false, why });
    expect(r.steps).toEqual([]);
    expect(rowOf(row.id)).toEqual(row);
    expect(r.kinds.under(row.id)).toBeNull();
  });

  test('a daemon that is stopping', async () => {
    const r = rig();
    r.stopping = true;
    const row = make('chat');
    expect(await r.kinds.to(row.id, 'terminal')).toEqual({ ok: false, why: SWITCH_STOPPING });
    expect(rowOf(row.id)).toEqual(row);
  });

  test('bypass permissions stand in no way of a terminal', async () => {
    const startOptions = () => ({ permissionMode: 'bypassPermissions' as const });
    const { id } = make('chat');
    expect(await rig({}, { startOptions }).kinds.to(id, 'terminal')).toEqual({ ok: true });
  });

  test('a turn that began while the background was looked at', async () => {
    const r = rig(box, {
      background: async () => {
        r.facts = { ...r.facts, works: true };
        return null;
      },
    });
    const row = make('terminal');
    expect(await r.kinds.to(row.id, 'chat')).toEqual({ ok: false, why: SWITCH_WORKS });
    expect(rowOf(row.id)).toEqual(row);
  });
});

describe('two at once', () => {
  test('the second is refused while the first runs, and one after it is not', async () => {
    const ended = Promise.withResolvers<null>();
    const r = rig({}, { end: () => ended.promise });
    const { id } = make('chat');
    const first = r.kinds.to(id, 'terminal');
    expect(await r.kinds.to(id, 'terminal')).toEqual({ ok: false, why: SWITCH_BUSY });
    expect(await r.kinds.to(id, 'chat')).toEqual({ ok: false, why: SWITCH_BUSY });
    // What would start, stop or prompt it waits for this.
    const over: string[] = [];
    const under = r.kinds.under(id)?.then(() => over.push('over'));
    await Bun.sleep(1);
    expect(over).toEqual([]);
    ended.resolve(null);
    expect(await first).toEqual({ ok: true });
    await under;
    expect(over).toEqual(['over']);
    expect(await r.kinds.to(id, 'terminal')).toEqual({ ok: true });
  });

  test('another session is not held up', async () => {
    const r = rig({}, { end: () => new Promise(() => {}), endMs: 60_000 });
    const [busy, free] = [make('chat'), make('chat', { state: 'sleeping', pid: null })];
    void r.kinds.to(busy.id, 'terminal');
    expect(await r.kinds.to(free.id, 'terminal')).toEqual({ ok: true });
  });
});

describe('a step that fails', () => {
  test('the stop, in time or at all: it is the kind it was, and runs', async () => {
    for (const [end, why] of [
      [() => new Promise<null>(() => {}), switchNotEnded(4000)],
      [() => Promise.reject(new Error('no such tty')), 'It could not be stopped: no such tty'],
    ] as const) {
      const r = rig({}, { end, endMs: 5 });
      const row = make('chat');
      expect(await r.kinds.to(row.id, 'terminal')).toEqual({
        ok: false,
        why: `${why} ${SWITCH_AS_IT_WAS}`,
      });
      expect(rowOf(row.id)).toEqual(row);
      expect(r.kinds.under(row.id)).toBeNull();
    }
  });

  test('a process that outlived its session: it sleeps as the kind it was, and says so', async () => {
    const r = rig(
      {},
      {
        end: async ({ id }) => {
          updateHosted(db, id, { state: 'exited', pid: null });
          return 4000;
        },
      },
    );
    const { id } = make('chat');
    expect(await r.kinds.to(id, 'terminal')).toEqual({
      ok: false,
      why: `${switchNotEnded(4000)} ${SWITCH_SLEEPS}`,
    });
    expect(rowOf(id)).toMatchObject({ backing: 'chat', state: 'sleeping', pid: null });
    expect(r.steps).toEqual(['moved: chat sleeping null']);
  });

  test('the start: the new kind stays, asleep, and it can go back', async () => {
    const r = rig({}, { start: () => Promise.reject(new HostedError('no environment', 409)) });
    const { id } = make('terminal');
    r.facts = { ...QUIET, draft: '' };
    expect(await r.kinds.to(id, 'chat')).toEqual({
      ok: false,
      why: switchNotStarted('chat', 'no environment'),
    });
    expect(rowOf(id)).toMatchObject({ backing: 'chat', state: 'sleeping', pid: null });
    expect(await r.kinds.to(id, 'terminal')).toEqual({ ok: true });
    expect(rowOf(id)).toMatchObject({ backing: 'terminal', state: 'sleeping' });
  });

  test('the daemon stops meanwhile: it sleeps as the kind it was', async () => {
    const r = rig(
      {},
      {
        end: async ({ id }) => {
          r.stopping = true;
          updateHosted(db, id, { state: 'sleeping', pid: null });
          return null;
        },
      },
    );
    const { id } = make('chat');
    expect(await r.kinds.to(id, 'terminal')).toEqual({ ok: false, why: SWITCH_STOPPING });
    expect(rowOf(id)).toMatchObject({ backing: 'chat', state: 'sleeping' });
    expect(r.steps).toEqual([]);
  });

  test('its record is removed meanwhile: nothing is made of it', async () => {
    const r = rig(
      {},
      {
        end: async ({ id }) => {
          deleteHosted(db, id);
          return null;
        },
      },
    );
    const { id } = make('chat');
    expect(await r.kinds.to(id, 'terminal')).toMatchObject({ ok: false });
    expect(getHosted(db, id)).toBeNull();
    expect(r.steps).toEqual([]);
  });
});
