// The chat's attachments past their time (src/core/attachments.ts, sweepAttachments): a file
// older than 30 days goes unless a transcript of its hosted session still names it (kept, and its
// time set to now); a newer one stays; a folder of a session Vitrine no longer knows goes with its
// files; a name cut between two reads of a long transcript is still found.
import { afterAll, beforeEach, expect, test } from 'bun:test';
import {
  existsSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ATTACHMENT_KEEP_DAYS,
  attachmentsDir,
  saveAttachment,
  sweepAttachments,
} from '../src/core/attachments.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-attachments-')));
const homeBefore = process.env.VITRINE_HOME;
process.env.VITRINE_HOME = join(root, 'data');
afterAll(() => {
  if (homeBefore === undefined) delete process.env.VITRINE_HOME;
  else process.env.VITRINE_HOME = homeBefore;
  rmSync(root, { recursive: true, force: true });
});
beforeEach(() => rmSync(join(root, 'data', 'attachments'), { recursive: true, force: true }));

const NOW = Date.parse('2026-12-16T10:00:00Z');
const DAY = 86_400_000;
const text = (words: string) => new TextEncoder().encode(words);
/** A file attached `days` ago. */
const attached = (hosted: string, days: number, words = 'notes') => {
  const file = saveAttachment(hosted, text(words), 'notes.md', new Date(NOW - days * DAY));
  const at = new Date(NOW - days * DAY);
  utimesSync(file.path, at, at);
  return file;
};

test('past 30 days: gone unless its session’s transcript still names it; newer ones stay', () => {
  const named = attached('h1', 40, 'one');
  const unnamed = attached('h1', ATTACHMENT_KEEP_DAYS, 'two');
  const fresh = attached('h1', 3, 'three');
  const transcript = join(root, 'h1.jsonl');
  writeFileSync(transcript, `{"type":"user","message":{"content":"Look at @${named.path} "}}\n`);
  const asked: string[] = [];
  const gone = sweepAttachments((id) => {
    asked.push(id);
    return id === 'h1' ? [transcript] : [];
  }, NOW);
  expect(gone).toBe(1);
  expect(asked).toEqual(['h1']);
  expect(existsSync(unnamed.path)).toBe(false);
  expect(existsSync(fresh.path)).toBe(true);
  // Kept, and not looked for again for another 30 days.
  expect(existsSync(named.path)).toBe(true);
  expect(statSync(named.path).mtimeMs).toBe(NOW);
  expect(sweepAttachments(() => [], NOW + DAY)).toBe(0);
});

test('a session Vitrine no longer knows: its old files go, and the folder with them', () => {
  attached('gone-session', 45);
  attached('gone-session', 31, 'more');
  expect(sweepAttachments(() => [], NOW)).toBe(2);
  expect(existsSync(attachmentsDir('gone-session'))).toBe(false);
});

test('a name cut between two reads of a long transcript is found', () => {
  const file = attached('h2', 60);
  const transcript = join(root, 'h2.jsonl');
  // The name starts 6 bytes before the first read's end (1 MB).
  writeFileSync(transcript, `${'x'.repeat((1 << 20) - 6)}${file.name}\n`);
  expect(sweepAttachments(() => [transcript], NOW)).toBe(0);
  expect(existsSync(file.path)).toBe(true);
});
