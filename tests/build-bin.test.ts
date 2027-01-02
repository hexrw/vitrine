// scripts/build-bin signs the macOS binary after the compile and before anything runs it, and a
// signature that does not verify ends the build. Reads the script; a build itself is heavy, and
// `codesign --verify --strict dist/vitrine` after one says whether it held.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const script = readFileSync(join(resolve(import.meta.dir, '..'), 'scripts/build-bin'), 'utf8')
  .split('\n')
  .filter((line) => !line.startsWith('#'))
  .join('\n');

test('compile, sign, verify, then run: in that order, on macOS', () => {
  const steps = [
    'build --compile',
    'if [ "$(uname -s)" = Darwin ]',
    'codesign --force --sign - --identifier vitrine "$OUT"',
    'codesign --verify --strict "$OUT"',
    'exit 1',
    '"$OUT" --version',
  ].map((step) => [step, script.indexOf(step, script.indexOf('build --compile'))] as const);
  expect(steps.filter(([, at]) => at < 0)).toEqual([]);
  expect(steps.toSorted((a, b) => a[1] - b[1])).toEqual(steps);
});

test('the program reads no .env and no bunfig.toml of the folder it is started in', () => {
  const compile = script.split('\n').filter((line) => line.includes('build --compile'));
  expect(compile).toHaveLength(1);
  expect(compile[0]).toContain(' --no-compile-autoload-dotenv ');
  expect(compile[0]).toContain(' --no-compile-autoload-bunfig ');
});
