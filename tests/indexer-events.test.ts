import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import { encodeCwd, Indexer } from '../src/core/indexer.ts';
import * as store from '../src/core/store.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import { jsonl, lines } from './transcript-lines.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-indexer-events-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');

const CWD = '/Users/me/Work/shop';
const DIR = join(HOME, 'claude', 'projects', encodeCwd(CWD));
mkdirSync(DIR, { recursive: true });
const db: Db = open();

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

/** A session whose transcript holds `prompts` prompts of about 300 bytes each. */
function session(id: string, prompts: number): void {
  const L = lines({ sessionId: id, cwd: CWD });
  const text = (n: number) => `Prompt ${n}: ${'make the cart total right '.repeat(10)}`;
  writeFileSync(
    join(DIR, `${id}.jsonl`),
    jsonl(Array.from({ length: prompts }, (_, n) => L.typed(n, text(n)))),
  );
  store.ensureSession(db, id, { cwd: CWD });
}

const promptsOf = (id: string) =>
  (
    db.sqlite.query('SELECT prompts FROM activity WHERE session_id = ?').get(id) as {
      prompts: number;
    } | null
  )?.prompts ?? 0;

interface Call {
  at: number;
  ids: string[];
  /** Prompts stored for the first session named, when the call came. */
  prompts: number;
}

describe('change notifications while indexing', () => {
  test('a long read names its session at most once per notifyMs, and once more when done', async () => {
    const sid = 'aaaaaaaa-5555-4000-8000-000000000001';
    session(sid, 300);
    const calls: Call[] = [];
    const notifyMs = 150;
    const indexer = new Indexer({
      db,
      onChange: (ids) => calls.push({ at: Date.now(), ids, prompts: promptsOf(ids[0] ?? '') }),
      // About 90 KB in 2 KB steps with 10 ms between them: half a second or more of reading.
      limits: { stepBytes: 2048, stepMs: 1000, maxLine: 1 << 20 },
      pauseMs: 10,
      notifyMs,
      batchMs: 20,
    });
    const started = Date.now();
    indexer.request(sid, CWD);
    await indexer.idle();
    const took = Date.now() - started;
    await Bun.sleep(notifyMs * 2);
    indexer.stop();

    expect(promptsOf(sid)).toBe(300);
    expect(calls.length).toBeGreaterThanOrEqual(3);
    // Only ever this session, never "anything".
    for (const call of calls) expect(call.ids).toEqual([sid]);
    // While reading: no closer together than notifyMs (a timer may fire a few ms early).
    const reading = calls.slice(0, -1);
    for (let i = 1; i < reading.length; i++) {
      expect(reading[i]!.at - reading[i - 1]!.at).toBeGreaterThanOrEqual(notifyMs - 5);
    }
    expect(calls.length).toBeLessThanOrEqual(Math.ceil(took / notifyMs) + 2);
    // The last call comes once the read is done, so pages fetch the finished activity.
    expect(calls.at(-1)?.prompts).toBe(300);
    expect(reading.every((call) => call.prompts < 300)).toBe(true);
  });

  test('sessions read one after another are each named; a quiet one is not', async () => {
    const [a, b, quiet] = [
      'bbbbbbbb-5555-4000-8000-000000000002',
      'cccccccc-5555-4000-8000-000000000003',
      'dddddddd-5555-4000-8000-000000000004',
    ];
    session(a, 3);
    session(b, 3);
    session(quiet, 1);
    const early = new Indexer({ db, pauseMs: 0 });
    early.request(quiet, CWD);
    await early.idle();
    early.stop();

    const calls: string[][] = [];
    const indexer = new Indexer({
      db,
      onChange: (ids) => calls.push(ids),
      pauseMs: 0,
      batchMs: 50,
    });
    for (const id of [a, b, quiet]) indexer.request(id, CWD);
    await indexer.idle();
    await Bun.sleep(120);
    indexer.stop();
    expect(calls.every((ids) => ids.length > 0)).toBe(true);
    expect(new Set(calls.flat())).toEqual(new Set([a, b]));
  });

  test('the app tells the event stream which session its reading changed', async () => {
    const sid = 'eeeeeeee-5555-4000-8000-000000000005';
    session(sid, 2);
    const hub = new ChangeHub(5);
    const app = createApp({ db, hub, webRoot: join(HOME, 'no-web') });
    const seen: (string[] | null)[] = [];
    const stop = hub.subscribe((_at, sessions) => seen.push(sessions));
    try {
      expect((await app.request(`/api/sessions/${sid}/activity`)).status).toBe(200);
      const deadline = Date.now() + 2000;
      while (seen.length === 0 && Date.now() < deadline) await Bun.sleep(10);
      expect(seen).toEqual([[sid]]);
    } finally {
      stop();
      hub.close();
    }
  });
});
