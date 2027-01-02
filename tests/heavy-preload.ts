// Loaded by `bun test` before the test files (bunfig.toml): a heavy one is refused unless this
// session holds the machine's heavy slot (tests/heavy.ts says which are heavy and who may run
// them; docs/testing.md, "Heavy test files"). The whole run ends, before the file has started
// anything. A light file costs reading it and the helpers it imports; the slot is not looked at.
//
// It also keeps every test, and what a test starts with this environment, from the account
// switcher's files of whoever runs them (src/core/agent/limits-file.ts): the home they are looked
// for under is a folder that is not there. And from their screen: a server a test starts shows no
// system notification, as what it would show goes into a log nobody keeps
// (src/server/notice-sender.ts); a test that reads them names a log of its own.
//
// And it puts the whole environment back before each file of a run of several, as it is once the
// names above are set (tests/own-environment.ts). A preload's own `afterAll` would not do: Bun runs
// it once, after the last file.
import { devNull, tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { askSlot, heavyReason, ROOT, refusal } from './heavy.ts';
import { keepOwn } from './own-environment.ts';

process.env.VITRINE_SWITCHER_HOME = join(tmpdir(), 'vitrine-tests-no-switcher');
process.env.VITRINE_NOTIFY_LOG = devNull;

const TEST_FILE = /\.test\.tsx?$/;
let allowed = false;

/** Ends the run when `file` is heavy and may not run here. */
function check(file: string): void {
  if (allowed || !TEST_FILE.test(file)) return;
  let reason: ReturnType<typeof heavyReason>;
  try {
    reason = heavyReason(file);
  } catch {
    return; // Missing or not TypeScript: Bun says so when it loads it.
  }
  if (!reason) return;
  const { run, unreadable } = askSlot();
  allowed = run;
  if (allowed) return;
  console.error(`\n${refusal(relative(ROOT, file), reason, unreadable)}\n`);
  process.exit(1);
}

const putBack = keepOwn(process.env);

// The first file is known here; the others of a run of several as Bun resolves each, which is
// after the tests of the one before it and before its own code runs.
check(Bun.main);
Bun.plugin({
  name: 'test files',
  setup(build) {
    build.onResolve({ filter: TEST_FILE }, ({ path }) => {
      putBack();
      check(path);
      return undefined;
    });
  },
});
