// Loaded by `bun test` before the test files (bunfig.toml): a heavy one is refused unless this
// session holds the machine's heavy slot (tests/heavy.ts says which are heavy and who may run
// them; docs/testing.md, "Heavy test files"). The whole run ends, before the file has started
// anything. A light file costs reading it and the helpers it imports; the slot is not looked at.
//
// It also keeps every test, and what a test starts with this environment, from the account
// switcher's files of whoever runs them (src/core/agent/limits-file.ts): the home they are looked
// for under is a folder that is not there.
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { heavyReason, mayRunHeavy, ROOT, refusal } from './heavy.ts';

process.env.VITRINE_SWITCHER_HOME = join(tmpdir(), 'vitrine-tests-no-switcher');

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
  allowed = mayRunHeavy();
  if (allowed) return;
  console.error(`\n${refusal(relative(ROOT, file), reason)}\n`);
  process.exit(1);
}

// The first file is known here; the others of a run of several as Bun resolves each.
check(Bun.main);
if (!allowed) {
  Bun.plugin({
    name: 'heavy test files',
    setup(build) {
      build.onResolve({ filter: TEST_FILE }, ({ path }) => {
        check(path);
        return undefined;
      });
    },
  });
}
