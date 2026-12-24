// What `vitrine doctor` says of the store (src/core/store-doctor.ts): the schema's number, and
// counts of what is kept for the owner and for threads, never a word of it.
import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beginAsk } from '../src/core/asks.ts';
import { open, SCHEMA_VERSION } from '../src/core/db.ts';
import * as t from '../src/core/schema.ts';
import { recordLink } from '../src/core/session-links.ts';
import { storeDoctor } from '../src/core/store-doctor.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-store-doctor-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');
const db = open();

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

test('an empty store: its schema, and where marks and drafts are kept', () => {
  expect(storeDoctor(db)).toEqual([
    ['schema', `${SCHEMA_VERSION}, this build's own`],
    ['read marks', 'kept on the server, none yet'],
    ['drafts', 'kept on the server, none now'],
    ['asks', '0 questions kept'],
    ['links', '0 links: 0 branches, 0 rewinds, 0 other'],
  ]);
});

test('counts alone: no draft, question or id in any line', () => {
  db.insert(t.readMarks)
    .values([
      { hostedId: 'h-1', seenAt: 1 },
      { hostedId: 'h-2', seenAt: 2 },
    ])
    .run();
  db.insert(t.ownerMarks).values({ name: 'home', at: 3 }).run();
  // One written in, one emptied again.
  db.insert(t.chatDrafts)
    .values([{ hostedId: 'h-1', text: 'a half written thought' }, { hostedId: 'h-2' }])
    .run();
  beginAsk(db, { id: 'ask-1', sessionId: 's-1', question: 'What is left to do?' });
  recordLink(db, { sessionId: 's-2', parentId: 's-1', learned: 'vitrine' });
  recordLink(db, { sessionId: 's-3', parentId: 's-1', learned: 'vitrine', kind: 'rewind' });
  recordLink(db, { sessionId: 's-4', parentId: 's-1', learned: 'hook', kind: 'clear' });
  const lines = storeDoctor(db);
  expect(lines.slice(1)).toEqual([
    ['read marks', 'kept on the server: 2 sessions and the home pane'],
    ['drafts', 'kept on the server: 1 session'],
    ['asks', '1 question kept, 1 running'],
    ['links', '3 links: 1 branch, 1 rewind, 1 other'],
  ]);
  expect(JSON.stringify(lines)).not.toMatch(/thought|left to do|s-\d|h-\d/);
});
