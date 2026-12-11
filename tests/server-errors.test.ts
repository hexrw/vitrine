// An unexpected failure answers 500 with a short id and no stack or path; the log has the id with
// the stack, so what a page shows can be matched to a log line.
import { afterAll, describe, expect, spyOn, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import { failureLine } from '../src/server/errors.ts';
import type { ErrorResponse } from '../src/shared/types.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-server-errors-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');

afterAll(() => rmSync(HOME, { recursive: true, force: true }));

describe('an unexpected failure', () => {
  test('answers 500 with an id the log carries with the stack; no stack or path leaves', async () => {
    const db = open();
    const app = createApp({ db, hub: new ChangeHub(20), webRoot: join(HOME, 'web') });
    db.sqlite.close();
    const logged: string[] = [];
    const log = spyOn(console, 'error').mockImplementation((line: unknown) => {
      logged.push(String(line));
    });
    try {
      const res = await app.request('/api/sessions?token=s3cret');
      expect(res.status).toBe(500);
      const text = await res.text();
      const body = JSON.parse(text) as ErrorResponse;
      expect(body.error).toBe('internal error');
      expect(body.id).toMatch(/^[0-9a-f]{8}$/);
      expect(text).not.toContain(' at ');
      expect(text).not.toContain(HOME);
      expect(text).not.toContain('/src/');

      expect(logged).toHaveLength(1);
      const [line = ''] = logged;
      expect(line.startsWith(`vitrine: error ${body.id} on GET /api/sessions\n`)).toBe(true);
      expect(line).toContain(' at ');
      expect(line).not.toContain('s3cret');
    } finally {
      log.mockRestore();
    }
  });

  test('two failures get two ids', async () => {
    const db = open();
    const app = createApp({ db, hub: new ChangeHub(20), webRoot: join(HOME, 'web') });
    db.sqlite.close();
    const log = spyOn(console, 'error').mockImplementation(() => {});
    try {
      const ids = await Promise.all(
        [1, 2].map(
          async () => ((await (await app.request('/api/sessions')).json()) as ErrorResponse).id,
        ),
      );
      expect(new Set(ids).size).toBe(2);
    } finally {
      log.mockRestore();
    }
  });

  test('a thrown string is logged as it is', () => {
    expect(failureLine('0a1b2c3d', 'POST', '/api/x', 'nope')).toBe(
      'vitrine: error 0a1b2c3d on POST /api/x\nnope',
    );
  });
});
