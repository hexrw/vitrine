// What the server and the desktop app each hold of the same thing, read out of the app's sources:
// the programs a session's folder can be opened in (src/shared/desktop-programs.ts and
// desktop/src-tauri/src/system/programs.rs), and the proof of an answer the app acts on
// (src/server/desktop-key.ts and proof.rs, whose own test has the same words). And the app's commands:
// each is allowed to one window by name, and none takes more than words and numbers.
import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { askProofOf, proofOf } from '../src/server/desktop-key.ts';
import { EDITORS, FIRST_FOUND, TERMINALS } from '../src/shared/desktop-programs.ts';

const SRC = join(import.meta.dir, '../desktop/src-tauri');
const source = (file: string) => readFileSync(join(SRC, 'src', file), 'utf8');
/** What a command may be given: who asks, and words and numbers from the page. */
const TAKES: ReadonlySet<string> = new Set([
  'AppHandle',
  'WebviewWindow',
  'tauri::Window',
  'String',
  'u32',
  'usize',
]);

/** The ids and names between two marks of programs.rs, in their order. */
const listed = (from: string, to: string, one: RegExp) => {
  const text = source('system/programs.rs');
  const part = text.slice(text.indexOf(from), text.indexOf(to));
  return [...part.matchAll(one)].map(([, id, name]) => ({ id, name }));
};

test('the app knows the programs the settings offer, in the same order', () => {
  expect(
    listed('static EDITORS', 'static TERMINALS', /editor\(\s*"([^"]+)",\s*"([^"]+)"/g),
  ).toEqual([...EDITORS]);
  expect(listed('static TERMINALS', '#[cfg(test)]', /id: "([^"]+)",\s*name: "([^"]+)"/g)).toEqual([
    ...TERMINALS,
  ]);
  expect([...EDITORS, ...TERMINALS].map((p) => p.id)).not.toContain(FIRST_FOUND);
});

test('the app reads the proof the server writes', () => {
  const made = proofOf(
    '07'.repeat(32),
    'a1'.repeat(16),
    '/api/desktop/sessions/s1/folder',
    '{"folder":"/Users/me/shop"}',
  );
  expect(source('proof.rs')).toContain(made);
});

test('the server reads the proof the app puts beside a request', () => {
  const made = askProofOf(
    '07'.repeat(32),
    'a1'.repeat(16),
    'POST',
    '/api/desktop/lease',
    '{"notifying":true}',
  );
  expect(source('proof.rs')).toContain(made);
});

test('each command is allowed to one window by name, and takes words and numbers alone', () => {
  const files = readdirSync(join(SRC, 'src'), { recursive: true, encoding: 'utf8' });
  const code = files.filter((f) => f.endsWith('.rs')).map(source);
  const manifest = readFileSync(join(SRC, 'build.rs'), 'utf8');
  const named = [...manifest.matchAll(/^ {8}"([a-z_]+)",$/gm)].map(([, name]) => name ?? '');
  const own = JSON.parse(readFileSync(join(SRC, 'capabilities/local.json'), 'utf8')).permissions;
  const permission = (command: string) => `allow-${command.replaceAll('_', '-')}`;
  // The two small windows: each may call the one that hides it (Small::hides, allow_hiding).
  const hides = source('rules.rs').match(/fn hides\(self\)[^{]*\{([\s\S]*?)\n {4}\}/)?.[1] ?? '';
  const hiding = [...hides.matchAll(/Small::\w+ => "([a-z_]+)"/g)].map(([, name]) => name ?? '');
  expect(hiding).toEqual(['hide_panel', 'hide_capture']);
  expect(source('panel.rs')).toContain('.permission(format!("allow-{}", small.hides()');
  const allowed = [
    ...own,
    ...hiding.map(permission),
    ...code.flatMap((text) =>
      [...text.matchAll(/\.permission\("(allow-[a-z-]+)"\)/g)].map(([, name]) => name),
    ),
  ];
  expect([...allowed].sort()).toEqual(named.map(permission).sort());

  const commands = code.flatMap((text) => [
    ...text.matchAll(/#\[tauri::command(?:\(async\))?\]\s*(?:pub )?fn ([a-z_]+)\(([^)]*)\)/g),
  ]);
  expect(commands.map(([, name]) => name).sort()).toEqual([...named].sort());
  for (const [, name, given = ''] of commands) {
    const types = given.split(',').flatMap((part) => part.split(':')[1]?.trim() ?? []);
    expect([name, types.filter((type) => !TAKES.has(type))]).toEqual([name, []]);
  }
});
