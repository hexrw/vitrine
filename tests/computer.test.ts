// This computer's id (src/core/computer.ts): made once, kept over a restart, its file private and in
// no backup.
import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeBackup } from '../src/core/backup.ts';
import {
  computerFile,
  computerId,
  computerName,
  isComputerId,
  knownComputerId,
  thisComputer,
} from '../src/core/computer.ts';
import { open } from '../src/core/db.ts';
import { HOST } from '../src/core/paths.ts';
import { child } from './run-cli.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-computer-'));
const before = process.env.VITRINE_HOME;
process.env.VITRINE_HOME = HOME;

afterAll(() => {
  if (before === undefined) delete process.env.VITRINE_HOME;
  else process.env.VITRINE_HOME = before;
  rmSync(HOME, { recursive: true, force: true });
});

describe("this computer's id", () => {
  test('asking for one that is not there makes nothing', () => {
    expect(knownComputerId()).toBeNull();
    expect(existsSync(computerFile())).toBe(false);
  });

  test('is made once, private to the account, and kept by the next process', async () => {
    const id = computerId();
    expect(isComputerId(id)).toBe(true);
    expect(computerId()).toBe(id);
    expect(statSync(computerFile()).mode & 0o777).toBe(0o600);
    const next = await child(
      [
        process.execPath,
        '-e',
        `const { computerId } = await import(${JSON.stringify(join(import.meta.dir, '../src/core/computer.ts'))}); console.log(computerId())`,
      ],
      { env: { ...process.env, VITRINE_HOME: HOME } },
    );
    expect(next.out.trim()).toBe(id);
  });

  test('a file that holds no id gets one: every link made under the old one is over', () => {
    const other = mkdtempSync(join(tmpdir(), 'vitrine-computer-'));
    try {
      writeFileSync(computerFile(other), '{"id":"../../etc"}');
      expect(knownComputerId(other)).toBeNull();
      const id = computerId(other);
      expect(JSON.parse(readFileSync(computerFile(other), 'utf8'))).toEqual({ id });
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  });

  test('is in no backup', async () => {
    const db = open();
    try {
      const out = join(HOME, 'backup.tar');
      const id = computerId();
      await writeBackup(db, HOME, out);
      const bytes = readFileSync(out);
      expect(bytes.byteLength).toBeGreaterThan(1000);
      expect(bytes.includes('computer.json')).toBe(false);
      expect(bytes.includes(id)).toBe(false);
    } finally {
      db.sqlite.close();
    }
  });

  test('says its name, its kind and where it is reached', () => {
    expect(thisComputer('server', null)).toMatchObject({
      id: computerId(),
      name: HOST,
      kind: 'server',
      url: null,
      link: 1,
    });
    process.env.VITRINE_COMPUTER_NAME = ' second ';
    try {
      expect(computerName()).toBe('second');
    } finally {
      delete process.env.VITRINE_COMPUTER_NAME;
    }
  });
});
