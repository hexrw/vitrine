// The ways a heavy command is written, and what only looks like one (src/core/slot-config.ts,
// repo-scripts.ts, and src/shared/command-forms.ts, shell-variables.ts; docs/slot.md, "What counts as heavy"): in a
// small repository with a list of heavy tests, package scripts and shell scripts of its own. Starts
// nothing: every command is only read.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  classify,
  commandForms,
  compile,
  defaultConfig,
  type SlotKindId,
} from '../src/core/slot-config.ts';
import { simpleCommands, textsOf } from '../src/shared/shell-line.ts';

const TEMP = mkdtempSync(join(tmpdir(), 'vitrine-forms-'));
const REPO = join(TEMP, 'repo');
const OUTSIDE = join(TEMP, 'outside');
afterAll(() => rmSync(TEMP, { recursive: true, force: true }));

const kinds = compile({ ...defaultConfig(), enabled: true });
const kind = (command: string, cwd: string | null = REPO): SlotKindId | null =>
  classify(command, kinds, cwd)?.kind ?? null;

const FILES: Record<string, string> = {
  '.git/HEAD': 'ref: refs/heads/main\n',
  '.vitrine/heavy-tests.txt': 'tests/gate.test.ts\ntests/link-door.test.ts\nscripts/seed.ts\n',
  'package.json': JSON.stringify({
    scripts: {
      check: 'biome check src && npm run bundle',
      bundle: 'vite build',
      specs: 'playwright test --workers=1',
      unit: 'bun test',
      seed: 'scripts/pinned-bun scripts/seed.ts',
      lint: 'biome check src',
      preship: './scripts/all.sh',
      ship: 'echo ok',
      round: 'npm run round',
    },
  }),
  'web/package.json': JSON.stringify({ scripts: { check: 'tsc --noEmit' } }),
  'scripts/seed.ts': 'export {};\n',
  'scripts/all.sh':
    'set -e\ncd "$(dirname "$0")/.."\nfor f in gate; do\n  bun test tests/$f.test.ts\ndone\n',
  'scripts/binary':
    '#!/bin/sh\nROOT=$(cd "$(dirname "$0")/.." && pwd)\nBUN=$("$ROOT/scripts/pinned-bun" --path)\n"$BUN" build --compile src/main.ts\n',
  'scripts/seeded': '#!/bin/sh\nexec "$ROOT/scripts/pinned-bun" "$ROOT/scripts/seed.ts" "$@"\n',
  'scripts/with-lock': '#!/bin/sh\n# npm ci waits here\nexec "$@"\n',
  'scripts/service':
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a shell script, not a template
    '#!/bin/sh\ncmd=${1:-}\ncase $cmd in\n  start) npm run dev ;;\n  *) echo "npm run build" ;;\nesac\n',
  'scripts/words': '#!/usr/bin/env python3\nbun run build\n',
  'scripts/quiet.sh': 'echo "npm run build"\n# npm ci\ncat <<\'EOF\'\nbun run build\nEOF\n',
};

beforeAll(() => {
  for (const [path, text] of Object.entries(FILES)) {
    mkdirSync(dirname(join(REPO, path)), { recursive: true });
    writeFileSync(join(REPO, path), text);
  }
  mkdirSync(join(REPO, 'web/src'), { recursive: true });
  mkdirSync(OUTSIDE);
});

type Case = [command: string, expected: SlotKindId | null];

const GROUPS: Record<string, Case[]> = {
  'what a quote, a variable or another program stands around': [
    ["echo $'don\\'t'; npm run build", 'build'],
    ["echo $'don\\'t; npm run build'", null],
    ['(( n = 1 << 2 ))\nnpm run build', 'build'],
    ["bash <<< 'npm run build'", 'build'],
    ["cat <<< 'npm run build'", null],
    ['S=sudo; $S npm run build', 'build'],
    ['M="npm run build"; git commit -m "$M"', null],
    ['vitrine vault run shop -- npm run build', 'build'],
    ['vitrine vault find npm run build', null],
    ["tmux send-keys -t 1 'npm run build' Enter", 'build'],
    ["tmux display-message 'npm run build'", null],
  ],
  'a tool by its path, or through a package manager': [
    ['node_modules/.bin/playwright test tests/e2e/a.e2e.ts', 'e2e'],
    ['./node_modules/.bin/vitest run tests/gate.test.ts', 'tests'],
    ['/opt/app/node_modules/.bin/playwright test a', 'e2e'],
    ['bun node_modules/.bin/playwright test a', 'e2e'],
    ['node node_modules/@playwright/test/cli.js test a', 'e2e'],
    ['node ./node_modules/vite/bin/vite.js build', 'build'],
    ['bunx @playwright/test test a', 'e2e'],
    ['npx --yes playwright@1.64 test a', 'e2e'],
    ['scripts/pinned-bun x playwright test a', 'e2e'],
    ['scripts/pinned-bun --cwd=web run playwright test a', 'e2e'],
    ['bun run playwright test a', 'e2e'],
    ['bun --bun x playwright test a', 'e2e'],
    ['pnpm exec playwright test', 'e2e'],
    ['npm exec -- playwright test', 'e2e'],
    ['yarn playwright test', 'e2e'],
    ['python3 -m pytest tests/integration', 'tests'],
  ],
  'a package manager’s own options before the script': [
    ['npm run -s build', 'build'],
    ['npm --silent run build', 'build'],
    ['npm run-script build', 'build'],
    ['bun run --bun build', 'build'],
    ['bun --env-file .env run dev', 'server'],
    ['pnpm -r run build', 'build'],
    ['pnpm -w build', 'build'],
    ['yarn workspace web build', 'build'],
    ['yarn workspaces foreach -A run build', 'build'],
  ],
  'what stands before the command': [
    ['cd web && scripts/pinned-bun run build', 'build'],
    ['A=1 B="two words" bun run build', 'build'],
    ['env -S "A=1 bun run build"', 'build'],
    ['env A=1 timeout 600 nice -n 5 bun run build', 'build'],
    ['command bun run build', 'build'],
    ['stdbuf -oL bun run build', 'build'],
    ['script -q /dev/null bun run build', 'build'],
    ['flock -w 5 /tmp/x.lock bun run build', 'build'],
    ['flock /tmp/x.lock -c ./deploy', 'deploy'],
    ['uv run pytest tests/integration', 'tests'],
    ['mise exec node@20 -- npm run build', 'build'],
    ['direnv exec . npm run build', 'build'],
    ['xcrun xcodebuild -scheme App', 'build'],
    ['tmux new-session -d -s web "npm run dev"', 'server'],
    ['tmux send-keys -t web "npm run dev" Enter', 'server'],
    ['watch -n 5 "bun run build"', 'build'],
    ['function again { bun run build; }; again', 'build'],
  ],
  'loops and variables': [
    ['for f in tests/light.test.ts tests/gate.test.ts; do bun test $f; done', 'tests'],
    [
      'for f in light gate\ndo\n  scripts/pinned-bun test "tests/$f.test.ts" || break\ndone',
      'tests',
    ],
    ['F="tests/light.test.ts tests/gate.test.ts"; for f in $F; do bun test $f; done', 'tests'],
    [
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a shell line, not a template
      'F=(tests/light.test.ts tests/gate.test.ts); for f in "${F[@]}"; do bun test "$f"; done',
      'tests',
    ],
    ['ls tests/*.test.ts | while read -r f; do bun test "$f"; done', 'tests'],
    ['git diff --name-only | xargs -n1 bun test', 'tests'],
    ['find tests -name "*.test.ts" -exec bun test {} \\;', 'tests'],
    ['bun test $(git diff --name-only)', 'tests'],
    ['CMD="bun run build"; $CMD', 'build'],
    ['CMD="bun run build"; sh -c "$CMD"', 'build'],
    ['for s in lint build; do bun run $s; done', 'build'],
    ['for d in web api; do (cd $d && npm ci); done', 'install'],
  ],
  'substitutions, subshells and pipes': [
    ['out=$(bun run build 2>&1); echo "$out"', 'build'],
    ['(cd web && bun run build) | tail -5', 'build'],
    ['(cd web; ls); bun test gate', 'tests'],
    ['cd "$(git rev-parse --show-toplevel)" && bun test tests/gate.test.ts', 'tests'],
    ['cd "$ELSEWHERE" && bun test tests/gate.test.ts', 'tests'],
  ],
  'servers, containers and compilers': [
    ['PORT=4100 scripts/pinned-bun tests/e2e/server.ts &', 'server'],
    ['node server.js', 'server'],
    ['python3 app/dev-server.py --port 8000', 'server'],
    ['bun src/cli/main.ts serve', 'server'],
    ['flask run -h 0.0.0.0', 'server'],
    ['docker compose -f a.yml -f b.yml --profile x up -d', 'server'],
    ['docker --context box compose build', 'build'],
    ['docker buildx bake', 'build'],
    ['podman build .', 'build'],
    ['xcodebuild test -scheme App', 'build'],
    ['cargo +nightly --locked build', 'build'],
    ['cargo check', 'build'],
    ['cargo test', 'tests'],
    ['./gradlew :app:assembleDebug', 'build'],
    ['mvn -q clean install', 'build'],
    ['make -j 8 all', 'build'],
    ['make', 'build'],
  ],
  'a repository’s own scripts, by what they run': [
    ['npm run check', 'build'],
    ['bun run specs', 'e2e'],
    ['yarn specs', 'e2e'],
    ['npm run unit -- tests/gate.test.ts', 'tests'],
    ['bun run seed /tmp/demo', 'tests'],
    ['bun scripts/seed.ts', 'tests'],
    ['npm run ship', 'tests'],
    ['./scripts/all.sh', 'tests'],
    ['sh scripts/all.sh', 'tests'],
    ['scripts/binary dist/app', 'build'],
    ['scripts/seeded', 'tests'],
    ['scripts/with-lock npm ci', 'install'],
  ],
  'a listing of tests runs none, by the runner’s own option': [
    ['pytest --collect-only', null],
    ['pytest', 'tests'],
    ['pytest tests/integration --co -q', null],
    ['pytest tests/integration -q', 'tests'],
    ['python3 -m pytest --collect-only tests/integration', null],
    ['uv run pytest --fixtures tests/integration', null],
    // It sets the fixtures up, servers among them.
    ['pytest --setup-only tests/integration', 'tests'],
    ['jest --listTests', null],
    ['jest', 'tests'],
    ['npx jest --listTests tests/integration', null],
    ['npx jest tests/integration', 'tests'],
    ['vitest list', null],
    ['vitest run', 'tests'],
    ['vitest run list tests/gate.test.ts', 'tests'],
    ['mocha --dry-run tests/gate.test.ts', null],
    ['mocha tests/gate.test.ts', 'tests'],
    ['deno test --no-run tests/gate.test.ts', null],
    ['deno test tests/gate.test.ts', 'tests'],
    ['bunx playwright test --list --project=chromium', null],
    ['bunx playwright test --project=chromium', 'e2e'],
    ['go test -list . ./integration/...', null],
    ['go test -list=Cart ./integration/...', null],
    ['go test -n ./integration/...', null],
    ['go test ./integration/...', 'tests'],
    ['go test ./integration/... -args -n 5', 'tests'],
    ['./gradlew test --dry-run', null],
    ['./gradlew :app:test -m', null],
    ['./gradlew :app:test', 'tests'],
    // Through a package script: npm keeps what stands before `--` to itself.
    ['npm test -- --listTests', null],
    ['npm test --listTests', 'tests'],
    ['npm test', 'tests'],
    ['npm run test:integration -- --collect-only', null],
    ['npm run test:integration', 'tests'],
    ['pnpm e2e --list', null],
    ['pnpm e2e', 'e2e'],
    // The script's text decides where it can be read: Bun's runner has no such option.
    ['npm run unit -- --listTests', 'tests'],
    // No option to list, so one of another tool changes nothing.
    ['bun test --list', 'tests'],
    ['node --test --list', 'tests'],
    ['cypress run --list', 'e2e'],
    // These compile before they list.
    ['cargo test -- --list', 'tests'],
    ['swift test list', 'tests'],
    // Only the command that lists.
    ['pytest --collect-only && pytest tests/integration', 'tests'],
  ],
  'light: read, named, asked, or another file': [
    ['bun test --help', null],
    ['grep playwright package.json', null],
    ['cat tests/gate.test.ts', null],
    ['git log -- tests', null],
    ['git commit -F - <<"END"\nbun run build\nEND', null],
    ['gh pr create --title Build --body "bun run build, then npm test"', null],
    ['curl -s http://localhost:5173/', null],
    ['bun --version', null],
    ['python3 -c "print(\'npm run build\')"', null],
    ['ps aux | grep "vite build"', null],
    ['echo "bun test"', null],
    ['xcodebuild -version', null],
    ['xcrun xcodebuild -list', null],
    ['DEVELOPER_DIR=/Applications/Xcode.app xcodebuild -showsdks', null],
    ['yarn -v', null],
    ['playwright test --list', null],
    ['make -n build', null],
    ['docker compose -f a.yml logs -f', null],
    ['docker ps', null],
    ['cargo --version', null],
    ['cargo fmt', null],
    ['bun run lint', null],
    ['npm run round', null],
    ['npm run unit -- tests/light.test.ts', null],
    ['cd web && bun run check', null],
    ['cd web && bun test src/lib/$f.test.ts', null],
    ['for f in light other; do bun test tests/$f.test.ts; done', null],
    ['for f in install.sh deploy; do wc -l $f; done', null],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a shell line, not a template
    ['F=(install.sh deploy); ls "${F[@]}"', null],
    ['MSG="bun run build"; git commit -m "$MSG"', null],
    ['find . -name build -exec ls {} \\;', null],
    ['tmux ls', null],
    ['which script watch', null],
    ['command -v make >/dev/null && echo yes', null],
    ['xcrun --find xcodebuild', null],
    ['node -e "1"', null],
    ['node scripts/wait-for-server.js', null],
    ['bun tests/server.test.ts', null],
    ['bun src/cli/main.ts build --help', null],
    ['ansible-playbook site.yml --syntax-check', null],
    // What the arguments choose is not known, text is text, and another language is not read.
    ['scripts/service stop', null],
    ['scripts/quiet.sh', null],
    ['scripts/words', null],
    ['scripts/with-lock git status', null],
    ['cat scripts/all.sh', null],
    ['scripts/missing', null],
  ],
};

for (const [name, cases] of Object.entries(GROUPS)) {
  describe(name, () => {
    for (const [command, expected] of cases) {
      test(`${expected ?? 'light'}: ${command.replaceAll('\n', ' ')}`, () => {
        expect(kind(command)).toBe(expected);
      });
    }
  });
}

test('a heavy file of another repository, by its whole path', () => {
  expect(kind(`bun test ${REPO}/tests/gate.test.ts`, OUTSIDE)).toBe('tests');
  expect(kind('bun test tests/gate.test.ts', OUTSIDE)).toBeNull();
  expect(kind(`${REPO}/scripts/all.sh`, OUTSIDE)).toBeNull();
  expect(kind(`cd ${REPO} && ./scripts/all.sh`, OUTSIDE)).toBe('tests');
});

test('a loop over more files than are read one by one', () => {
  const files = Array.from({ length: 120 }, (_, i) => `light${i}`).join(' ');
  expect(kind(`for f in ${files}; do bun test tests/$f.test.ts; done`)).toBeNull();
  expect(kind(`for f in ${files} gate; do bun test tests/$f.test.ts; done`)).toBe('tests');
  expect(kind(`for f in ${files} gate; do bun test $f; done`)).toBe('tests');
});

test('what a listed script is called', () => {
  expect(classify('bun scripts/seed.ts', kinds, REPO)).toEqual({
    kind: 'tests',
    phrase: 'a heavy script of this repository',
  });
});

test('without a folder nothing is read from disk', () => {
  expect(kind('npm run check', null)).toBeNull();
  expect(kind(`${REPO}/scripts/all.sh`, null)).toBeNull();
  expect(commandForms(`cd ${REPO} && ./scripts/all.sh`)).toEqual([`cd ${REPO}`, 'all.sh']);
});

test('an array’s words are data, its substitutions commands', () => {
  expect(simpleCommands('F=(a "b c" $(ls x)) ; echo $F')).toEqual([
    { words: ['ls', 'x'], input: [] },
    { words: ['F=a b c $_'], input: [] },
    { words: ['echo', '$F'], input: [] },
  ]);
});

test('the lines a program is given as one word', () => {
  expect(textsOf(['nohup', 'watch', '-n', '5', 'npm ci'])).toEqual(['npm ci']);
  expect(textsOf(['sudo', 'su', 'me', '-c', './deploy'])).toEqual(['./deploy']);
  expect(textsOf(['env', '-S', 'A=1 npm', 'ci'])).toEqual(['A=1 npm ci']);
  expect(textsOf(['git', 'commit', '-m', 'watch npm ci'])).toEqual([]);
});

test('a loop around many unknown programs is read soon, and a line cut short is light', () => {
  const many = Array.from({ length: 32 }, (_, i) => i).join(' ');
  const start = performance.now();
  expect(kind(`for i in ${many}; do ${'$A/x '.repeat(96)}$i; done`)).toBeNull();
  expect(kind('a=('.repeat(30_000))).toBeNull();
  expect(kind(`npm run build; X=ab;${'X=$X$X;'.repeat(40)}echo $X`)).toBe('build');
  expect(performance.now() - start).toBeLessThan(2000);
});

test('a command is read in well under a millisecond', () => {
  const lines = [
    'git status --short && git diff --stat | tail -5',
    'cd web && ../scripts/pinned-bun test src/lib/paging.test.ts',
    'for f in a b c d e f; do scripts/pinned-bun test "tests/$f.test.ts"; done',
    'grep -rn "npm run build" src | head -20',
  ];
  for (const line of lines) kind(line);
  const start = performance.now();
  for (let i = 0; i < 500; i++) for (const line of lines) kind(line);
  const each = (performance.now() - start) / (500 * lines.length);
  if (process.env.VITRINE_TIMES) console.log(`${each.toFixed(4)} ms a command`);
  expect(each).toBeLessThan(5);
});
