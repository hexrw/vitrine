// The reset of the e2e server (restorable.ts) with shell scripts for its programs, and that every
// spec asks for it. No server, daemon or browser runs here.
import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { copyTree, type Program, Restorable, type RestorableOptions } from './restorable.ts';

const BASE = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-restorable-')));
const made: Restorable[] = [];
let count = 0;

afterEach(async () => {
  for (const it of made.splice(0)) await it.close();
});
afterAll(() => rmSync(BASE, { recursive: true, force: true }));

const shell = (name: string, script: string, root: string): Program => ({
  name,
  argv: ['/bin/sh', '-c', script, root],
  env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
});

/** A template with one file, and a program that writes its pid into the folder and stays. */
function setUp(more: Partial<RestorableOptions> = {}, script?: string) {
  count += 1;
  const root = join(BASE, `world-${count}`);
  const template = `${root}.seed`;
  mkdirSync(template);
  writeFileSync(join(template, 'store'), 'seeded');
  const pid = join(root, 'pid');
  const it = new Restorable({
    root,
    template,
    programs: [shell('the program', script ?? 'echo $$ > "$0/pid"; exec sleep 60', root)],
    answers: async () => existsSync(pid) && readFileSync(pid, 'utf8').trim() !== '',
    ...more,
  });
  made.push(it);
  return { it, root, template, pid: () => Number(readFileSync(pid, 'utf8')) };
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe('the reset of the e2e server', () => {
  test('gives the folder back as its template and starts the programs anew', async () => {
    const { it, root, pid } = setUp();
    await it.start();
    expect(it.ready).toBe(true);
    const first = pid();
    // Nobody had used the first start: it is handed out as it is.
    expect((await it.reset()).reused).toBe(true);
    expect(pid()).toBe(first);

    writeFileSync(join(root, 'store'), 'changed');
    writeFileSync(join(root, 'left'), 'by a spec');
    expect((await it.reset()).reused).toBe(false);
    expect(readFileSync(join(root, 'store'), 'utf8')).toBe('seeded');
    expect(existsSync(join(root, 'left'))).toBe(false);
    expect(alive(first)).toBe(false);
    expect(pid()).not.toBe(first);
    expect(alive(pid())).toBe(true);
  });

  test('kills a program that ignores SIGTERM, tidies after it and waits for what it held', async () => {
    const lines: string[] = [];
    let tidied = 0;
    let asked = 0;
    const { it, pid } = setUp(
      {
        stopMs: 200,
        log: (line) => lines.push(line),
        tidy: () => {
          tidied += 1;
        },
        released: () => {
          asked += 1;
          return asked >= 3;
        },
      },
      `trap '' TERM; echo $$ > "$0/pid"; while :; do sleep 0.05; done`,
    );
    await it.start();
    await it.reset();
    const first = pid();
    await it.reset();
    expect(alive(first)).toBe(false);
    expect(lines).toEqual(['the program did not end in 200 ms: killed']);
    expect(tidied).toBe(1);
    expect(asked).toBe(3);
  });

  test('says which program ended as it started, and the next reset starts it', async () => {
    const { it, template } = setUp(
      {},
      '[ -e "$0/bad" ] && exit 3; echo $$ > "$0/pid"; exec sleep 60',
    );
    writeFileSync(join(template, 'bad'), '');
    await expect(it.start()).rejects.toThrow('the program ended as it started: exit 3');
    expect(it.ready).toBe(false);
    rmSync(join(template, 'bad'));
    expect((await it.reset()).reused).toBe(false);
    expect(it.ready).toBe(true);
  });

  test('close ends the programs and removes both folders, a start under way included', async () => {
    const { it, root, template } = setUp({ answers: async () => false });
    const started = it.start().then(
      () => 'started',
      (error: Error) => error.message,
    );
    await Bun.sleep(100);
    await it.close();
    expect(await started).toBe('the e2e server is stopping');
    expect(existsSync(root)).toBe(false);
    expect(existsSync(template)).toBe(false);
    expect(readdirSync(BASE).filter((name) => name.includes('.gone-'))).toEqual([]);
  });

  test('a copy keeps modes, times and links', async () => {
    const from = join(BASE, 'from');
    const to = join(BASE, 'to');
    mkdirSync(join(from, 'sub'), { recursive: true });
    writeFileSync(join(from, 'sub', 'run'), '#!/bin/sh\n');
    chmodSync(join(from, 'sub', 'run'), 0o755);
    writeFileSync(join(from, '.hidden'), 'x', { mode: 0o600 });
    symlinkSync(join(to, '.hidden'), join(from, 'link'));
    const at = new Date('2026-01-02T03:04:05Z');
    utimesSync(join(from, 'sub', 'run'), at, at);
    await copyTree(from, to);
    expect(readdirSync(to).sort()).toEqual(['.hidden', 'link', 'sub']);
    expect(lstatSync(join(to, 'sub', 'run')).mode & 0o777).toBe(0o755);
    expect(lstatSync(join(to, 'sub', 'run')).mtimeMs).toBe(at.getTime());
    expect(lstatSync(join(to, '.hidden')).mode & 0o777).toBe(0o600);
    expect(readlinkSync(join(to, 'link'))).toBe(join(to, '.hidden'));
  });
});

test('every spec starts from the seeded state', () => {
  const specs = readdirSync(import.meta.dir).filter((name) => name.endsWith('.e2e.ts'));
  expect(specs.length).toBeGreaterThan(40);
  const without = specs.filter(
    (name) =>
      !/^test\.beforeAll\(resetState\);$/m.test(readFileSync(join(import.meta.dir, name), 'utf8')),
  );
  expect(without).toEqual([]);
});
