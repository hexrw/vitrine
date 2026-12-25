// Outside the tests, remote access stays off and every check of the gate stays on: only serve()'s
// test-only options (`remote`, `gateSkip`, src/server/serve.ts) change either, and no code under
// src/ passes them, reads the variable the tests prove a check red with, or makes the remote
// switch on. So `vitrine serve`, and launchd through it, can neither open the gate nor skip a
// check, whatever the environment holds.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dir, '..');
const SERVE = 'src/server/serve.ts';
const GATE = 'src/server/gate.ts';
const UNINSTALL = 'src/cli/uninstall.ts';

/** A file's code without its comments and types, as Bun runs it. */
const code = (path: string) =>
  new Bun.Transpiler({ loader: path.endsWith('.tsx') ? 'tsx' : 'ts' }).transformSync(
    readFileSync(join(ROOT, path), 'utf8'),
  );

const SOURCES = [...new Bun.Glob('src/**/*.{ts,tsx}').scanSync({ cwd: ROOT })]
  .sort()
  .map((path) => ({ path, raw: readFileSync(join(ROOT, path), 'utf8'), code: code(path) }));

/** The files whose code matches, but those allowed. */
function where(pattern: RegExp, allowed: readonly string[] = []): string[] {
  return SOURCES.filter((s) => !allowed.includes(s.path) && pattern.test(s.code)).map(
    (s) => s.path,
  );
}

/** What each call `name(...)` in a piece of code passes, its parentheses balanced. */
function callArguments(text: string, name: string): string[] {
  const found: string[] = [];
  const call = new RegExp(`\\b${name}\\(`, 'g');
  for (let match = call.exec(text); match; match = call.exec(text)) {
    let depth = 1;
    let at = match.index + match[0].length;
    const from = at;
    while (at < text.length && depth > 0) {
      if (text[at] === '(') depth += 1;
      else if (text[at] === ')') depth -= 1;
      at += 1;
    }
    found.push(text.slice(from, at - 1));
  }
  return found;
}

describe('no switch for the gate outside the tests', () => {
  test('nothing under src/ names the variable that skips a check, not even in a comment', () => {
    expect(SOURCES.filter((s) => /GATE_SKIP/.test(s.raw)).map((s) => s.path)).toEqual([]);
  });

  test("only serve() takes gateSkip, and only serve() sets the gate's skip", () => {
    expect(where(/\bgateSkip\b/, [SERVE])).toEqual([]);
    expect(where(/\bskip\s*:\s*gateSkip\b/, [SERVE])).toEqual([]);
    expect(code(SERVE).match(/\bskip\s*:[^,\n}]*/g)).toEqual(['skip: gateSkip']);
    expect(where(/\bkeepOpen\b/, [SERVE, GATE])).toEqual([]);
  });

  test('the remote switch is made once, in serve(), from its test-only option', () => {
    expect(where(/\bnew RemoteSwitch\b/, [SERVE, UNINSTALL])).toEqual([]);
    expect(code(SERVE).match(/\bnew RemoteSwitch\([^,)]*/g)).toEqual([
      'new RemoteSwitch(remoteOn ?? null',
    ]);
  });

  test('the uninstaller makes one of its own, for no gate, and only turns it off', () => {
    const uninstall = code(UNINSTALL);
    expect(uninstall.match(/\bnew RemoteSwitch\b/g)).toHaveLength(1);
    expect(uninstall.match(/\bturnO(n|ff)\b/g)).toEqual(['turnOff']);
    expect(uninstall).not.toMatch(/\bserve\(/);
  });

  test('no caller of serve() passes remote or gateSkip', () => {
    const passing = SOURCES.filter((s) => s.path !== SERVE).flatMap((s) =>
      callArguments(s.code, 'serve')
        .filter((args) => /\b(remote|gateSkip)\b/.test(args))
        .map((args) => `${s.path}: serve(${args})`),
    );
    expect(passing).toEqual([]);
    // The command's own call, read as it is today: the address and nothing else.
    expect(
      callArguments(code('src/cli/admin.ts'), 'serve').map((a) => a.replace(/\s+/g, ' ')),
    ).toEqual(['{ host: input.str("host"), port: input.num("port") }']);
  });
});
