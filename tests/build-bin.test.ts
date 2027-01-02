// What scripts/build-bin compiles into the binary. Reads the script; a build itself is heavy.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const script = readFileSync(join(resolve(import.meta.dir, '..'), 'scripts/build-bin'), 'utf8')
  .split('\n')
  .filter((line) => !line.startsWith('#'))
  .join('\n');

test('the program reads no .env and no bunfig.toml of the folder it is started in', () => {
  const compile = script.split('\n').filter((line) => line.includes('build --compile'));
  expect(compile).toHaveLength(1);
  expect(compile[0]).toContain(' --no-compile-autoload-dotenv ');
  expect(compile[0]).toContain(' --no-compile-autoload-bunfig ');
});
