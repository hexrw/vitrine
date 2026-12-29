// What the desktop app asks (src/server/desktop-routes.ts): the version, and whether the session
// daemon answers, against a daemon that is not there, one that answers and one that says nothing;
// what waits on the owner, by the pages' own rule, with what each session asks in one line, and
// what is at work; the shortcut chosen for the panel; and who hears none of that.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import packageJson from '../package.json' with { type: 'json' };
import { open } from '../src/core/db.ts';
import { createHosted, toHosted } from '../src/core/hosted.ts';
import { createRecord } from '../src/core/records.ts';
import { createRoutine, type NewRoutine } from '../src/core/routines.ts';
import * as t from '../src/core/schema.ts';
import { parseSettingsPatch, resetSettings, setSettings } from '../src/core/settings.ts';
import { ensureSession, listSessions } from '../src/core/store.ts';
import { automationWaiting, todoCounts } from '../src/core/todo.ts';
import { FrameReader, jsonFrame, parseMessage } from '../src/daemon/protocol.ts';
import { desktopRoutes } from '../src/server/desktop-routes.ts';
import { needsYou } from '../src/shared/needs-you.ts';
import type { DesktopStatusResponse, HostedSession } from '../src/shared/types.ts';

const dir = mkdtempSync(join(tmpdir(), 'vd-'));
process.env.VITRINE_HOME = join(dir, 'data');
process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude');
const db = open();
afterAll(() => {
  db.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const ask = async (socket: string, headers: Record<string, string> = {}) => {
  const app = new Hono();
  desktopRoutes(app, db, { socket });
  // As the server gives it: a caller on this computer (peerOf in src/server/gate.ts).
  const env = { requestIP: () => ({ address: '127.0.0.1' }) };
  const res = await app.request('/api/desktop/status', { headers }, env);
  expect(res.status).toBe(200);
  return (await res.json()) as DesktopStatusResponse;
};

const NOTHING = {
  count: 0,
  asking: [],
  working: { total: 0, sessions: [] },
  panelShortcut: null,
};

/** A daemon on a socket of its own, with these sessions; null: it says nothing. */
const daemon = (name: string, sessions: HostedSession[] | null) => {
  const socket = join(dir, name);
  const asked: string[] = [];
  const listener = Bun.listen<{ reader: FrameReader }>({
    unix: socket,
    socket: {
      open: (conn) => {
        conn.data = { reader: new FrameReader() };
      },
      data: (conn, chunk) => {
        for (const frame of conn.data.reader.push(new Uint8Array(chunk))) {
          const message = parseMessage(frame.payload);
          if (message?.t !== 'call') continue;
          asked.push(String(message.method));
          if (sessions)
            conn.write(
              jsonFrame({ t: 'result', id: Number(message.id), ok: true, value: sessions }),
            );
        }
      },
    },
  });
  return { socket, asked, stop: () => listener.stop(true) };
};

describe('GET /api/desktop/status', () => {
  test('no daemon: the version, and that it is down', async () => {
    expect(await ask(join(dir, 'none.sock'))).toEqual({
      version: packageJson.version,
      daemon: false,
      ...NOTHING,
    });
  });

  test('a daemon that answers is asked for its sessions and nothing else', async () => {
    const d = daemon('up.sock', []);
    try {
      expect(await ask(d.socket)).toEqual({
        version: packageJson.version,
        daemon: true,
        ...NOTHING,
      });
      expect(d.asked).toEqual(['list']);
    } finally {
      d.stop();
    }
  });

  test('a daemon that says nothing counts as down, within the two seconds the app waits', async () => {
    const d = daemon('mute.sock', null);
    try {
      const from = performance.now();
      expect((await ask(d.socket)).daemon).toBe(false);
      expect(performance.now() - from).toBeLessThan(1800);
    } finally {
      d.stop();
    }
  });
});

describe('what waits and what works', () => {
  const NONE = join(dir, 'none.sock');
  const set = (id: string, fields: Partial<typeof t.sessions.$inferInsert>) => {
    ensureSession(db, id, { cwd: '/srv/shop', name: `Claude names ${id}` });
    db.update(t.sessions).set(fields).where(eq(t.sessions.id, id)).run();
  };
  /** A tool call its transcript shows without a result, which a waiting session waits on. */
  const calls = (id: string, tool: string, action: string) =>
    db
      .insert(t.transcripts)
      .values({
        path: join(dir, `${id}.jsonl`),
        sessionId: id,
        state: JSON.stringify({ calls: [[`call-${id}`, tool, 5, action]] }),
      })
      .run();

  beforeEach(() => {
    db.delete(t.transcripts).run();
    db.delete(t.workRecords).run();
    db.delete(t.hostedSessions).run();
    db.delete(t.routines).run();
    db.delete(t.sessions).run();
  });

  test('each asking session with what it asks, the newest wait first, and the pages’ count', async () => {
    set('older', { status: 'waiting', statusAt: 1000, waitingFor: 'permission prompt' });
    calls('older', 'Bash', `rm -r build && make all ${'very '.repeat(30)}long`);
    set('newer', { status: 'waiting', statusAt: 2000, waitingFor: 'input needed' });
    set('gone', { status: 'waiting', statusAt: 3000, archived: 1 });
    set('left', { status: 'idle' });
    createRecord(db, 'left', { kind: 'question', text: 'Blue or green?' }, 'agent');
    const hosted = createHosted(db, {
      cwd: '/srv/shop',
      title: 'Ship the parser',
      state: 'running',
      origin: 'new',
      claudeSessionId: 'newer',
    });
    const said = await ask(NONE);
    expect(said.asking?.map((a) => [a.id, a.hostedId, a.title, a.kind, a.since])).toEqual([
      ['newer', hosted.id, 'Ship the parser', 'input', 2000],
      ['older', null, 'Claude names older', 'permission', 1000],
    ]);
    const line = said.asking?.[1]?.text ?? '';
    expect(line).toStartWith('Bash: rm -r build && make all very');
    expect(line.length).toBeLessThanOrEqual(80);
    // Two ask, one left a question: what the pages count from the board's cards.
    expect(said.count).toBe(3);
    expect(said.count).toBe(needsYou(listSessions(db), []).count);
    // A proposed routine waits on the owner too.
    const proposal: NewRoutine = {
      name: 'Morning brief',
      action: 'start',
      prompt: 'Read the open pull requests.',
      cwd: '/srv/shop',
      when: { kind: 'demand' },
      createdBy: 'session',
      createdByRef: 'left',
      createdVia: 'command',
      state: 'proposed',
    };
    createRoutine(db, proposal);
    expect(automationWaiting(db)).toHaveLength(1);
    const all = (await ask(NONE)).count;
    expect(all).toBe(4);
    expect(all).toBe(needsYou(listSessions(db), [], todoCounts(db)).count);
  });

  test('a session that asks on its own screen counts, by the daemon’s word', async () => {
    const row = createHosted(db, {
      cwd: '/srv/shop',
      title: 'shop',
      state: 'running',
      origin: 'new',
    });
    const d = daemon('trust.sock', [toHosted(row, { dialog: 'trust' })]);
    try {
      const said = await ask(d.socket);
      expect(said.count).toBe(1);
      expect(said.asking?.[0]).toMatchObject({
        id: row.id,
        hostedId: row.id,
        title: 'shop',
        kind: 'dialog',
        text: 'Asks to trust this folder',
      });
    } finally {
      d.stop();
    }
  });

  test('ten at work are named, the latest active first, and all are counted', async () => {
    for (let n = 1; n <= 12; n++) set(`busy-${n}`, { status: 'busy', updatedAt: n });
    set('hidden', { status: 'busy', updatedAt: 99, archived: 1 });
    const { working, count } = await ask(NONE);
    expect(working?.total).toBe(12);
    expect(working?.sessions).toHaveLength(10);
    expect(working?.sessions[0]?.id).toBe('busy-12');
    expect(count).toBe(0);
  });

  test('the shortcut for the panel, as the setting spells it; null while it is the default', async () => {
    setSettings(db, parseSettingsPatch({ panelShortcut: 'ctrl+alt+k' }));
    expect((await ask(NONE)).panelShortcut).toBe('Ctrl+Option+K');
    resetSettings(db, ['panelShortcut']);
    expect((await ask(NONE)).panelShortcut).toBeNull();
  });

  test('a caller from outside hears the version and the daemon only', async () => {
    set('older', { status: 'waiting', statusAt: 1000 });
    const said = await ask(NONE, { 'X-Forwarded-For': '100.64.0.9' });
    expect(said).toEqual({ version: packageJson.version, daemon: false });
  });
});
