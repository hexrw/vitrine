// Restore files in a session through the Agent SDK (src/server/restore-files.ts): what would change is
// shown first, by the files' own state, and only that is put back. Every refusal. The daemon is a
// fake; the files are real ones in a temporary folder. Who may call it: tests/gate.test.ts and
// tests/owner-only.test.ts.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { open } from '../src/core/db.ts';
import { createHosted, HostedError, type HostedRow, toHosted } from '../src/core/hosted.ts';
import { SDK_FILES_FEATURE } from '../src/daemon/protocol.ts';
import {
  CHANGED_SINCE,
  CHECKPOINTS_OFF,
  FILES_ASLEEP,
  FILES_NEED_RESTART,
  FILES_NEED_SDK,
  NO_CHECKPOINT,
  NOTHING_TO_RESTORE,
  restoreFilesRoutes,
} from '../src/server/restore-files.ts';
import { REWIND_REFUSED } from '../src/server/rewind.ts';
import type { SdkFilesPreview } from '../src/shared/types.ts';

const home = process.env.VITRINE_HOME;
const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-restore-files-')));
process.env.VITRINE_HOME = join(root, 'data');
const db = open();
const shop = join(root, 'shop');
mkdirSync(shop);
const AT = '11111111-2222-4333-8444-555555555555';

/** What the session is and what Claude Code answers, a real run apart from a dry one. */
const session = {
  features: [SDK_FILES_FEATURE] as string[],
  turn: false,
  pending: 0,
  dry: {} as Record<string, unknown>,
  real: {} as Record<string, unknown>,
  refuses: null as string | null,
};
let calls: { at: string; dryRun: boolean }[] = [];
let told: string[][] = [];
let row: HostedRow;

const app = new Hono();
app.onError((error, c) =>
  error instanceof HostedError
    ? c.json({ error: error.message }, error.status as 409)
    : c.json({ error: String(error) }, 500),
);
restoreFilesRoutes(
  app,
  db,
  {
    socket: join(root, 'none.sock'),
    notify: (ids) => told.push(ids),
    daemon: {
      get: async () => ({
        ...toHosted(row),
        sdk: { turn: session.turn, pending: session.pending },
      }),
      features: async () => session.features,
      rewind: async (_id, at, dryRun) => {
        calls.push({ at, dryRun });
        if (session.refuses) return { ok: false, why: session.refuses };
        return { ok: true, value: dryRun ? session.dry : session.real };
      },
    },
  },
  async (req) => (await req.json()) as Record<string, unknown>,
);

const made = (over: Partial<Parameters<typeof createHosted>[1]> = {}): HostedRow =>
  createHosted(db, {
    cwd: shop,
    title: 'Shop',
    state: 'running',
    origin: 'new',
    backing: 'chat',
    claudeSessionId: 'claude-1',
    ...over,
  });

async function look(at = AT): Promise<[number, SdkFilesPreview & { error?: string }]> {
  const res = await app.request(`/api/hosted-sessions/${row.id}/sdk/files?at=${at}`);
  return [res.status, (await res.json()) as SdkFilesPreview & { error?: string }];
}
async function restore(body: unknown): Promise<[number, Record<string, unknown>]> {
  const res = await app.request(`/api/hosted-sessions/${row.id}/sdk/files`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return [res.status, (await res.json()) as Record<string, unknown>];
}
const seenOf = async (): Promise<string> => {
  const [, shown] = await look();
  if (!shown.can) throw new Error('nothing was shown');
  return shown.seen;
};

beforeEach(() => {
  db.sqlite.exec('DELETE FROM hosted_sessions');
  writeFileSync(join(shop, 'cart.ts'), 'export const total = 2;\n');
  Object.assign(session, {
    features: [SDK_FILES_FEATURE],
    turn: false,
    pending: 0,
    dry: {
      canRewind: true,
      filesChanged: [join(shop, 'cart.ts'), join(root, 'notes.md'), join(shop, 'cart.ts')],
      insertions: 3,
      deletions: 12,
    },
    real: { canRewind: true },
    refuses: null,
  });
  calls = [];
  told = [];
  row = made();
});

afterAll(() => {
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
  if (home === undefined) delete process.env.VITRINE_HOME;
  else process.env.VITRINE_HOME = home;
});

describe('what would change', () => {
  test('each file once, by its path in the folder, and nothing is changed', async () => {
    expect(await look()).toEqual([
      200,
      {
        can: true,
        files: [join(root, 'notes.md'), 'cart.ts'],
        count: 2,
        insertions: 3,
        deletions: 12,
        seen: expect.any(String),
      },
    ]);
    expect(calls).toEqual([{ at: AT, dryRun: true }]);
    expect(told).toEqual([]);
  });

  test('why there is nothing to put back, in words', async () => {
    for (const [dry, why] of [
      [{ canRewind: false, error: 'No file checkpoint found for this message.' }, NO_CHECKPOINT],
      [{ canRewind: false, error: 'File rewinding is not enabled.' }, CHECKPOINTS_OFF],
      [{ canRewind: false, error: 'The disk is full.' }, 'The disk is full.'],
      [{ canRewind: true }, NOTHING_TO_RESTORE],
      [{ canRewind: true, filesChanged: [] }, NOTHING_TO_RESTORE],
    ] as const) {
      session.dry = dry;
      expect(await look()).toEqual([200, { can: false, why }]);
    }
  });
});

describe('putting them back', () => {
  test('what was shown, and the pages hear of it', async () => {
    const seen = await seenOf();
    calls = [];
    expect(await restore({ at: AT, seen })).toEqual([200, { restored: 2, left: 0 }]);
    expect(calls).toEqual([
      { at: AT, dryRun: true },
      { at: AT, dryRun: false },
    ]);
    expect(told).toEqual([['claude-1']]);
  });

  test('files left behind a link are counted apart', async () => {
    session.real = { canRewind: true, skippedLinks: 1 };
    expect(await restore({ at: AT, seen: await seenOf() })).toEqual([
      200,
      { restored: 1, left: 1 },
    ]);
  });

  test('not without having seen them', async () => {
    const [status] = await restore({ at: AT });
    expect(status).toBe(400);
    expect(calls).toEqual([]);
  });

  test('not when a file was edited since, nor when other files would change', async () => {
    const seen = await seenOf();
    writeFileSync(join(shop, 'cart.ts'), 'export const total = 2; // by hand\n');
    expect(await restore({ at: AT, seen })).toEqual([409, { error: CHANGED_SINCE }]);
    const again = await seenOf();
    session.dry = { ...session.dry, filesChanged: [join(shop, 'cart.ts')] };
    expect(await restore({ at: AT, seen: again })).toEqual([409, { error: CHANGED_SINCE }]);
    expect(calls.some((c) => !c.dryRun)).toBe(false);
  });

  test('a run Claude Code refuses, and one the daemon refuses, say why', async () => {
    const seen = await seenOf();
    session.real = { canRewind: false, error: 'Could not write cart.ts' };
    expect(await restore({ at: AT, seen })).toEqual([409, { error: 'Could not write cart.ts' }]);
    session.refuses = 'The session ended first.';
    expect(await restore({ at: AT, seen })).toEqual([409, { error: 'The session ended first.' }]);
    expect(told).toEqual([]);
  });
});

describe('refused, whether asked what would change or to put it back', () => {
  const both = async (why: string, status = 409) => {
    expect(await look()).toEqual([status, { error: why } as never]);
    expect(await restore({ at: AT, seen: 'x' })).toEqual([status, { error: why }]);
    expect(calls).toEqual([]);
  };

  test('a session in a terminal', async () => {
    row = made({ backing: 'terminal' });
    await both(FILES_NEED_SDK);
  });

  test('one asleep', async () => {
    row = made({ state: 'sleeping' });
    await both(FILES_ASLEEP);
  });

  test('with a daemon from before it', async () => {
    session.features = ['sdk', 'sdk-hold'];
    await both(FILES_NEED_RESTART);
  });

  test('while Claude works, or waits on the owner', async () => {
    session.turn = true;
    await both(REWIND_REFUSED.working);
    session.pending = 1;
    await both(REWIND_REFUSED.waits);
  });

  test('a prompt that has no id', async () => {
    expect((await look('p120'))[0]).toBe(400);
    expect((await restore({ at: 'p120', seen: 'x' }))[0]).toBe(400);
    expect((await restore({ seen: 'x' }))[0]).toBe(400);
    expect(calls).toEqual([]);
  });
});
