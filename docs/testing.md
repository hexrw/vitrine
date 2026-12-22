# Testing

## The CI jobs

`.github/workflows/ci.yml` runs three jobs on every pull request and every push to `main`, on Ubuntu. Each job first reads `devDependencies.bun` from `package.json` and sets up that Bun with `oven-sh/setup-bun`, so plain `bun` in CI is the pinned one. In the `server` and `web` jobs each check runs even when an earlier one failed, so one run reports every failure; the `e2e` job stops at its first failing step.

| Job | Runs |
|---|---|
| `server` | `ansible/check-vault.sh` (the vault is encrypted), Playwright's Chromium and ffmpeg (for `tests/capture-video.test.ts`), `bunx biome check src tests`, `bunx tsc --noEmit -p .`, `bun test tests`, `scripts/build-bin "$RUNNER_TEMP/vitrine"` (fails unless the binary says the pinned Bun built it) |
| `web` | `bun run typecheck` (`tsconfig.app.json`, then `tsconfig.node.json`), `bun test src/lib`, `bun run build`, then the board's first load measured as `CLAUDE.md` does (fails above 200 kB) |
| `e2e` | ffmpeg (the seeded store's recording, poster and length), `bunx tsc --noEmit -p tests/e2e`, the UI build, `bunx playwright test --project=chromium --workers=1`. On failure the Playwright report and traces are kept as the `playwright-report` artifact for 14 days |

ffmpeg is installed in `server` and `e2e` only (`web` needs none), from apt through a cache of the packages keyed on the runner's system release (`awalsh128/cache-apt-pkgs-action`), so the mirror is asked only when that cache misses. The install has 6 minutes; a try that stalls is cut off and made once more straight from apt, with apt's own retries and a 30 s network timeout. Bump the `-1` in the cache's version to refill it.

CI is the only place the full typecheck and the full suites run. It starts by hand for now (`gh workflow run CI --ref <branch>`), not on pushes or pull requests, until a self-hosted pool runs its jobs; `smoke.yml` is that pool's first check, also started by hand. Locally, run the files that cover the change. One check in `tests/bun-pin.test.ts` runs only in CI: the Bun running the tests and `scripts/pinned-bun --version` both report the pin.

## Running one file

| Kind | Command | Notes |
|---|---|---|
| Server, store, command, hooks, daemon | `scripts/pinned-bun test tests/<name>.test.ts` | The media checks are skipped without `ffmpeg` |
| Web logic | `cd web && ../scripts/pinned-bun test src/lib/<name>.test.ts` | Plain data, no DOM |
| End-to-end | `bun run build:web`, then `bunx playwright test tests/e2e/<name>.e2e.ts --project=chromium --workers=1` | Chromium once: `bunx playwright install chromium` |

`scripts/pinned-bun` runs the same Bun as CI. Plain `bun test` runs the machine's Bun, which may be one that hangs at startup (see the table of flaky tests below).

The e2e specs end in `.e2e.ts`, not `.spec.ts`, because `bun test tests` would pick up a `.spec.ts` as a Bun test.

## Where a change gets its test

| Change | Test |
|---|---|
| Store, migration | `tests/model.test.ts` (schema drift, upgrades), `tests/store.test.ts` |
| Transcript reading | `tests/transcript.test.ts`, `activity.test.ts`, `work-time.test.ts`, with lines from `tests/transcript-lines.ts` |
| Work model, providers | `tests/projects.test.ts`, `backfill.test.ts`, `providers.test.ts`, `sync.test.ts`, `issue-keys.test.ts` |
| API | `tests/api.test.ts`, `server.test.ts`, `data.test.ts`, `backup.test.ts`; an unexpected failure's answer and log line: `server-errors.test.ts`; the gate every request meets first, through the real server, every registered route with a foreign Host: `gate.test.ts` |
| App settings (the registry's checks, the API and who may write, `vitrine settings`) | `tests/settings.test.ts`; the web side in `web/src/lib/appearance.test.ts`, `sidebar.test.ts`, `terminal-settings.test.ts`, `settings-page.test.ts` |
| Records, action items, To do (versions, keys, expiry on a set clock, the API) | `tests/records.test.ts`, `human-records.test.ts`, `todo.test.ts` |
| Tool calls (`src/core/calls.ts`: a growing transcript, running, failed and stopped calls, subagents, the cursor, a tail read; the browser rule on browser calls and look-alikes; the endpoints and the confined image read) | `tests/calls.test.ts` |
| Session state (`src/core/session-state.ts` through the calls reader: a goal set, judged, met, cleared and failed; plan mode, a plan proposed, approved and refused; modes, context, a compaction, checkpoints and cost; background commands started, finished and stopped; scheduled prompts and wakeups fired; the queue; the environment; the cursor without a re-read; unknown kinds; the confined plan file read; the marks and the endpoints) | `tests/session-state.test.ts`; the groups and marks in words: `web/src/lib/session-state.test.ts` |
| Skills (finding them in a temporary Claude folder, projects and a plugin, the hints, the confined file read, uses from a transcript, the API's checks) | `tests/skills.test.ts` |
| Command | `tests/cli.test.ts`, `records-cli.test.ts`, `actions-cli.test.ts`, `batch.test.ts`, `capture.test.ts` (against a fake runner) |
| What a recording shows (the band, the marks, callouts, the off switches; the real runner and Chromium on pages the test serves, frames read back with ffmpeg) | `tests/capture-video.test.ts`, skipped without node, ffmpeg or Playwright's Chromium |
| Hooks | `tests/hook.test.ts`, `rules.test.ts`, `hook-settings.test.ts`, `classify.test.ts`, `card.test.ts`, `wake-hook.test.ts` |
| Scheduling and wake-ups (the rules and the time parser, the command, the clock against a fake daemon and a moved clock, the routes; [scheduling.md](scheduling.md)) | `tests/schedule.test.ts`, `wake-command.test.ts`, `scheduler.test.ts`; the pages' words in `web/src/lib/wake-ups.test.ts` |
| The heavy slot (what is heavy, one slot's rules on a test clock; the hook, the command and real processes; the routes; several slots and the count: the automatic rule on a table of machines, sysctl and sysfs read, grants up to N, the queue, a lowered count, the state's upgrade and an older build on it) | `tests/slot.test.ts`, `slot-cli.test.ts`, `slot-server.test.ts`, `slot-count.test.ts`, `slot-count-cli.test.ts`; the page's words in `web/src/lib/slot.test.ts` |
| Hosted sessions | `tests/session-daemon.test.ts`, `session-launch.test.ts`, `session-cli.test.ts`, `terminal.test.ts`, `hosted.test.ts`, `hosted-rows.test.ts`, `hosted-start.test.ts`, `terminal-bridge.test.ts`, `clone.test.ts` |
| The Inbox (raising, folding, expiry, what sessions and the API send, the rate limit, each kind raised by its event, the routes' checks, `vitrine notify`) | `tests/inbox.test.ts`; the list's logic in `web/src/lib/inbox.test.ts` |
| The usage history (what a transcript adds, read again, pruned; the price table; the heavy-use flag, its steps and its notification) | `tests/usage-history.test.ts`, `prices.test.ts`, `heavy.test.ts`; the page's figures in words: `web/src/lib/usage-history.test.ts` |
| The helper | `tests/helper.test.ts` (its tools, the conversation with a fake Agent SDK, its endpoints' checks, its folder kept off the board, the sweep) |
| Web logic | `web/src/lib/<module>.test.ts` |
| A journey through the UI | `tests/e2e/app.e2e.ts` (board, session page, editing, search, day view, usage, projects, settings, data, storage, keys), `new-session.e2e.ts`, `slot.e2e.ts` (the heavy slot: two seeded holds of a count of 2, the count lowered from the panel stopping nobody, each hold released from its slot, the count back to automatic), `terminal.e2e.ts`, `cache.e2e.ts` (cache marks on sessions resumed from transcripts it writes, on a moved clock; it removes them after), `clone.e2e.ts`, `inbox.e2e.ts` (the Inbox: the seed's heavy-use notification, notifications sent through its API, the sidebar's count after each action, read, dismiss, dismiss read, mute, the keys to an empty Inbox, a new warning as a toast, on its card and as its session's strip, 390 px; it leaves the Inbox empty), `helper.e2e.ts` (the helper's panel: its key, a streamed answer and a row opened, a setting changed and undone, a proposal opening New session filled in, a reload, 390 px; it leaves every setting at its default), `settings.e2e.ts` (appearance at once, before first paint and in another tab, contrast on every accent, an open terminal's font, the sidebar, the start page, the search, reset, the group index by mouse, key and on a phone, 390 px; it leaves every setting at its default), `skills.e2e.ts` (the Skills page on the seeded skills, at 390 px too), `todo.e2e.ts` (closes a seeded action item), `usage.e2e.ts` (the Usage page on the seeded history: a slow cold load with no console error, ranges, the split, the most expensive sessions, one session's part; the seeded flagged session's mark and notice, 390 px), `errors.e2e.ts` (where Vitrine says something failed: a page whose code breaks and every way out of its error page, Copy details, a server failure's error id, not found, a part whose file is gone, a page an update left behind, the server away and back with and without a newer build, 390 px; it changes requests in the browser only), `tool-calls.e2e.ts` (the Activity panel on a hosted session whose transcript the spec writes as it goes, the browser mark, a capture, the State section and the row and bar marks following a goal, plan mode and a background command, 390 px; the cart session's page with its subagent's browser steps; runs after `terminal.e2e.ts`, since the session it starts stays on the board) |

## Helpers and fakes

- Each test file points `VITRINE_HOME` and `CLAUDE_CONFIG_DIR` at a temporary folder of its own at its top, before it opens a store, and removes it afterwards.
- `tests/run-cli.ts`: `child(cmd, opts)` runs a command through `runCommand` as an awaited child. When its deadline passes (20 s, or `deadlineMs`), it stops the command and everything it started and throws, naming the command. `makeCli(prefix, sid).run(args)` runs `vitrine` that way against a temporary store and Claude folder. `stubClaude` writes a stand-in `claude` for the classifier, so no test calls a model. `tests/no-blocking-spawn.test.ts` fails when a synchronous spawn appears under `src/` or `tests/` (Playwright specs, which run in Node, are left out).
- `tests/sessions-env.ts`: `sandbox()` (temporary home, store and Claude folder, the fake login shell), `startDaemon()`, `until()` (waits for a condition and, on timeout, says how far it got), the fake login shell and the fake `claude`. The fake shell (`sh` in the sandbox, so the daemon takes it) logs each start to `shell.log` in the session's folder, with or without a terminal, puts the sandbox's `bin` (a `claude` that is the fake) first on PATH and exports `FAKE_SHELL_VAR` and `FAKE_SHELL_SECRET`; marker files there make its start-up noisy, slow, fail without a terminal, ask on a terminal only (as oh-my-zsh does) or on `/dev/tty` always, or define an alias or a function named `claude`. The comment above `FAKE_SHELL` is the full list. The fake `claude` writes its live session file, runs Vitrine's SessionStart hook and answers lines: `/exit`, `/clear`, `busy N`, `ask`, `slow N`, `flood N`, `crash`, `nested`, anything else gets `reply: <line>`. Marker files in its folder change it: `.untrusted` (Claude Code 2.1.353's trust dialog, "Trust this folder?"), `.untrusted-2.1` (2.1's earlier words), `.untrusted-numbered` (the older one), `.slow-start`, `.box` (input box and status line under each reply), `.deaf`. The comment above `FAKE_CLAUDE` is the full list. `claude plugin ...` goes to `tests/fake-claude-plugin.ts`, which does to the Claude folder what Claude Code 2.1.341 does for plugins kept in a local marketplace (install, update, uninstall, `marketplace update`, with `--json` result lines) and logs each run to `$FAKE_PLUGIN_LOG`.
- `tests/github-stub.ts`: `writeFakeGh()` writes a fake `gh` that answers `gh auth status` and clones from bare repositories on disk with git's real progress output; files beside it make it slow, fail midway or hang. `stubGitHub()` answers GitHub's API calls (with `issues`, the Ticket field's searches and numbers too), and `stubCredentials()` gives a token that must never appear in an answer or a log.
- `tests/jira-stub.ts`: `startFakeJira()` is a small Jira Cloud on this machine (`myself`, `search/jql`, `issue/{key}`, shaped as Atlassian's REST v3 documents them), recording each request and whether it carried the login; `fail` makes it answer 401, 500 or slowly, and a search for "boom" fails. The e2e server connects it in the store's `connections.json`. `run()` runs a command through `child()` and throws when it exits non-zero.
- The helper's Agent SDK is faked, never the model: `tests/helper.test.ts` scripts each answer (it calls the tools through the in-process server it is handed and answers with the SDK's own messages), and `tests/e2e/helper-sdk.ts` answers the e2e server's helper with a few rules on the owner's words while the tools run for real.
- The fake `claude` and the fake `gh` copy the real tools only where Vitrine looks. When the real tool changes, change the fake to match it, after checking the real one.

## The e2e server and seed

`playwright.config.ts` finds a free port and starts `bun tests/e2e/server.ts` with the `bun` on `PATH` (the pinned one in CI). The server:

- seeds a store in a temporary folder with `tests/e2e/seed.ts`: sessions in every board state, every item and record kind, tickets and pull requests, transcripts and a git repository, and invented skills (personal ones in the seeded Claude folder, one reached through a link, the shop's own, a plugin's, two of them used); the names the specs look for are in `tests/e2e/fixture.ts`, with the settings the seed sets (`SEEDED_SETTINGS`: among them Advanced mode, so the specs see every page as an install in use does; `simple-mode.e2e.ts` resets it to its default, a new install's, and puts it back);
- points `HOME` into that folder and turns off the provider sync, the token helpers and the classifier, so nothing reads the real `~/.claude`, git settings or logins;
- runs a session daemon on that store whose terminals run the fake `claude`, with `/bin/sh` as the login shell, with notifications written to a file and herdr pointed at a missing binary;
- ticks the scheduler every 500 ms (`VITRINE_SCHEDULER_TICK_MS`) on a clock a spec moves forward by writing milliseconds to `clock-skew` in its folder (`VITRINE_TEST_CLOCK`), so a due wake-up is reached without waiting (`wake-ups.e2e.ts` writes it back to 0);
- puts the fake `gh` first on `PATH` and stubs GitHub's API answers;
- serves icon sets from the stand-in CDN of `tests/fake-icon-cdn.ts` (`VITRINE_ICON_CDN`), so no spec reaches esm.sh;
- hands the helper the stand-in Agent SDK of `tests/e2e/helper-sdk.ts` (`serve({ helper })`), so no `claude` runs for it;
- on SIGTERM stops the server and the daemon, waiting at most 3 s for each (the server's stop does not settle after a terminal WebSocket was open), and removes the folder.

All specs share the one server and run one file after another on one worker, the tests of a file in order, so a test must leave the data as later ones expect (`app.e2e.ts`'s header says what must come first). Selectors are roles and visible words. The tests in `app.e2e.ts` fail on a console error or a failed request they did not expect, and those in `terminal.e2e.ts` on a console or page error.

`bun run demo-seed <dir>` (or `scripts/pinned-bun tests/e2e/seed.ts <dir>`) writes the same store into a folder and prints the command that serves it. It is the way to look at a UI change on realistic data without touching a real store. The server serves `web/dist`, so build it first (`bun run build:web`), and add `VITRINE_PROVIDER_SYNC=off` to the printed command so the demo's made-up pull requests and tickets are not looked up with your provider logins.

## Known causes of flaky tests

| Symptom | Cause | Fix in place |
|---|---|---|
| A test that runs the command fails with `... had not exited after 20000 ms` | Bun 1.3.8 hangs now and then as a process starts: a transpiler thread spins in mimalloc. Measured in CI at 2.7 per 1,000 CLI starts; none on the pinned Bun | The pin (`devDependencies.bun`), which CI runs and `scripts/pinned-bun` runs locally. `tests/bun-pin.test.ts` fails when the pin is a release known to hang (`HANGS_AT_STARTUP` in `src/core/bun-version.ts`) |
| The whole run freezes and no timeout fires | Bun 1.3's synchronous spawn can lose a child's exit and then block the process for good | No synchronous spawn: `runCommand`, `child()`, `makeCli().run`, guarded by `tests/no-blocking-spawn.test.ts` |
| Later sessions' hooks act as nested sessions | A daemon test left the live session file it wrote, so a later process looked like a child of a running Claude | Tests remove the live session files they write |
| A read right after `wait --until idle` misses the last line | The fake `claude` reported idle before printing its reply | The fake prints first and reports idle after, as Claude Code does |
| Timeouts on CI only | CI machines are slower | Deadlines with headroom; `until()` says how far the session got when it times out |
| The e2e job hangs at the end | The server's stop does not settle after a terminal WebSocket | The e2e server caps each wait at 3 s |
| A test that starts Playwright passes alone and fails in `bun test tests` with `Executable doesn't exist at /tmp/.../home/.cache/ms-playwright/...` | Other test files set `process.env.HOME` for the rest of the run; a child given a copy of `process.env` gets that folder, and Playwright looks for its browsers under HOME. `Bun.spawn` without `env` keeps the original HOME, so a probe run that way still passes | Children that start a browser get the user's HOME back (`childEnv()` in `tests/capture-video.test.ts`) |
| A key pressed right after an arrow key in a toggle or radio group acts on the item that had the focus | Radix's roving focus moves the focus in a `setTimeout`, and Chromium may handle the next key before that timer | The spec waits for the next item to have the focus (`toBeFocused`) before the next key. People press keys that fast too: the Chat \| Terminal switch moves the focus itself at once (`rovingStep` in `web/src/lib/keys.ts`), and `chat.e2e.ts` sends an arrow and Space without a pause |
| CI green, feature broken with the real Claude Code | The fake showed an older trust dialog wording | The fake draws both wordings; screen reading is also checked with the real Claude Code |
| `lifecycle.e2e.ts`: a session opened from the Archived view stays `exited`, the open answering 500 `database is locked` | The open unarchives in a transaction that read before it wrote; the session daemon, a process of its own, wrote the store in between (it was stopping another session), so the write failed at once on a stale snapshot, which the busy timeout does not cover | Transactions that write take the write lock as they begin (`atomic` in `src/core/db.ts`, and the direct ones in `activity.ts`, `sessions.ts`, `store.ts`: BEGIN IMMEDIATE); `tests/store.test.ts` writes from another connection in the middle of one |
| `settings.e2e.ts` (any spec that tracks console errors and removes a hosted session in `finally` with its page still open): `Failed to load resource: ... 404` | The removal's change event made the page's replies stale and the page asked for them again before its list said the session was gone; the server answered that request 404, which the browser logs | A session that is gone is an answer: `GET /api/hosted-sessions/:id/replies` gives `gone: true` and no replies (`repliesOf` in `src/core/replies.ts`); `terminal.e2e.ts` removes a session while its page is open and expects nothing logged |
| In `bun test tests`, tests of unrelated files fail with `RangeError: Cannot use a closed database` at `src/server/master/watches.ts`, or with `no answer to tools/call`, and later tests of the same files fail on each other's leftovers (`# Unhandled error between tests`); each file passes alone | A file left a timer or a promise running after its `afterAll` closed its store: every master `tests/master.test.ts` made (each watch ticks every 60 s), the cancelled call in `tests/mcp.test.ts` (it gives up after 6 s). All files share one process, so the error lands in whatever test runs then; that test fails, and its body runs on beside the next one | A file closes what it made before its store (`made` in `tests/master.test.ts`) and catches a promise it leaves on purpose. To see such a leak with one file, run it with a `--preload` whose `afterAll` sleeps past the timer |
| `media > the thumbnail size worked out for older items` is 2 px off on Ubuntu 24.04 arm64 | ffmpeg 6.1's lavfi input there hands out yuv420p, where the `color` source rounds an odd size down, so the fixture was not the size the test asked for | The fixture is RGB from the source (`color=...,format=rgb24`), and the test checks its size first |

A new cause goes into this table with its fix.

## Proving a test red

A new test proves something only when it has failed for the right reason once. Run it before writing the fix, or with the fix reverted, and see it fail with the message you expect; then run it with the fix and see it pass. Once is enough.

## When CI fails on a test the change did not touch

1. Read the failing step: `gh run view <run-id> --log-failed`. For e2e, `gh run download <run-id> -n playwright-report` and open the trace.
2. Decide whether the change can reach it: shared helpers, the seed, labels a spec looks for, timing on a slower path, the first-load chunks. If it can, the failure is the change's.
3. If it cannot, run that one file locally once and compare the failure with the table above.
4. Rerun only the failed jobs once: `gh run rerun <run-id> --failed`. If it passes, it is a flake: say so in the pull request and fix the flake in its own tests-only pull request, adding the cause to the table. If it fails again, treat it as real.
5. Never merge on red, and never skip or loosen a test to get green.
