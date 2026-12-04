// What the always-on server does while nothing changes: as little as possible.
import { afterAll, describe, expect, test } from 'bun:test';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import { encodeCwd, Indexer } from '../src/core/indexer.ts';
import { HOST } from '../src/core/paths.ts';
import { liveSignature } from '../src/core/sessions.ts';
import * as store from '../src/core/store.ts';
import { jsonl, lines } from './transcript-lines.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-idle-'));
const CLAUDE = join(HOME, 'claude');
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = CLAUDE;

const CWD = '/Users/me/Work/shop';
const DIR = join(CLAUDE, 'projects', encodeCwd(CWD));
mkdirSync(DIR, { recursive: true });
const db: Db = open();

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

const prompts = (id: string) =>
  (
    db.sqlite.query('SELECT prompts FROM activity WHERE session_id = ?').get(id) as {
      prompts: number;
    } | null
  )?.prompts ?? 0;

const transcripts = (id: string) =>
  (
    db.sqlite.query('SELECT count(*) AS n FROM transcripts WHERE session_id = ?').get(id) as {
      n: number;
    }
  ).n;

/** Waits for `check` to hold, up to a second. */
async function until(check: () => boolean): Promise<void> {
  const deadline = Date.now() + 1000;
  while (!check() && Date.now() < deadline) await Bun.sleep(5);
}

/** The indexer's step count once it stops growing (or after ten tries). */
async function settled(indexer: Indexer): Promise<number> {
  let steps = -1;
  for (let i = 0; i < 10 && steps !== indexer.steps; i++) {
    steps = indexer.steps;
    await Bun.sleep(80);
    await indexer.idle();
  }
  return indexer.steps;
}

describe('the live refresh while a browser is connected', () => {
  test('reads a live session again only when its files changed', async () => {
    const sid = 'aaaaaaaa-6666-4000-8000-000000000001';
    const L = lines({ sessionId: sid, cwd: CWD });
    const file = join(DIR, `${sid}.jsonl`);
    writeFileSync(file, jsonl([L.typed(0, 'Fix the cart')]));
    store.ensureSession(db, sid, { cwd: CWD });
    db.sqlite.query("UPDATE sessions SET status = 'busy', host = ? WHERE id = ?").run(HOST, sid);

    const indexer = new Indexer({ db, liveMs: 20, pauseMs: 0, backfillPauseMs: 0, debounceMs: 5 });
    try {
      indexer.setClients(1);
      await until(() => prompts(sid) === 1);
      const read = await settled(indexer);
      // Several live looks later: nothing changed, nothing read.
      await Bun.sleep(150);
      await indexer.idle();
      expect(indexer.steps).toBe(read);

      appendFileSync(file, jsonl([L.typed(5, 'And the tax')]));
      await until(() => prompts(sid) === 2);
      expect(prompts(sid)).toBe(2);
      const again = await settled(indexer);
      expect(again).toBeGreaterThan(read);

      // A new subagent transcript is a change too.
      const subagents = join(DIR, sid, 'subagents');
      mkdirSync(subagents, { recursive: true });
      writeFileSync(join(subagents, 'agent-a1.jsonl'), jsonl([L.typed(6, 'look at the tax code')]));
      await until(() => transcripts(sid) === 2);
      expect(transcripts(sid)).toBe(2);
      expect(await settled(indexer)).toBeGreaterThan(again);
    } finally {
      indexer.setClients(0);
      indexer.stop();
    }
  });
});

describe('the signature of the live session files', () => {
  test('stays the same while nothing changes, and changes with a file or a process', () => {
    const dir = join(CLAUDE, 'sessions');
    mkdirSync(dir, { recursive: true });
    const live = join(dir, '1234.json');
    writeFileSync(live, JSON.stringify({ pid: process.pid, sessionId: 's1', status: 'busy' }));
    const first = liveSignature();
    expect(first).toContain('1234.json');
    expect(liveSignature()).toBe(first);

    writeFileSync(live, JSON.stringify({ pid: process.pid, sessionId: 's1', status: 'idle' }));
    utimesSync(live, new Date(), new Date(Date.now() + 5000));
    const changed = liveSignature();
    expect(changed).not.toBe(first);

    // A process that is gone: same file, other signature.
    const gone = join(dir, '99999.json');
    writeFileSync(gone, JSON.stringify({ pid: 2 ** 22 + 12345, sessionId: 's2' }));
    const withGone = liveSignature();
    expect(withGone).toContain('99999.json');
    expect(withGone).toMatch(/99999\.json:\S+:0/);
    expect(withGone).toMatch(/1234\.json:\S+:1/);
    rmSync(gone);
    expect(liveSignature()).toBe(changed);
  });
});
