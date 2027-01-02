# CI: start it, read it, fix it

`.github/workflows/ci.yml` has three jobs, on GitHub's own machines (`ubuntu-latest`). CI is the only place that runs everything: the whole typecheck, every test, every spec.

| Job | Runs | Often fails with |
|---|---|---|
| `server` | the vault check, Biome on `src tests`, `tsc -p .`, `bun test tests`, the binary | formatting, a type error in a test, a route nobody decided on (`gate.test.ts`) |
| `web` | `tsc` twice (the app, then the tests without DOM or JSX), `bun test src/lib`, the build, the weight of the first load and the most used pages | an unused import, TS6142 (a `lib` test that reaches a `.tsx`), a page over its limit (`web/bundle/page-weight.ts`) |
| `e2e` | `tsc` on the specs, the UI build, every spec in Chromium | a label a spec looks for, a page slower than its spec |

`server` and `web` go on after a failed check, so one run lists every failure; `e2e` stops at its first failing step.

## Start a run

The workflow starts by itself on a pull request and on a push to `main`, and by hand on any pushed branch. A first pull request from a fork waits until a maintainer lets it run:

```sh
gh workflow run CI --ref <branch>
gh run list --workflow CI --branch <branch> --limit 1
gh run watch <run-id> --exit-status
```

`gh workflow list --all` says whether it is switched off on GitHub; then nothing starts, by itself or by hand. A new run on the same branch cancels the one before.

## Before pushing

Lint the changed files (the command in `CLAUDE.md`), then read the diff for what only the typecheck finds: the list in `.claude/skills/vitrine-change/SKILL.md`, step 5. A round of CI takes up to an hour, most of it `e2e`.

## Read a red run

```sh
gh run view <run-id>                                   # which job, which step
gh run view <run-id> --log-failed | grep -nE 'error|\(fail\)|✘|TS[0-9]+' | head -40
gh run download <run-id> -n playwright-report          # e2e: the report with its traces
```

1. **Can the change reach it?** Shared helpers, the seed, a label, timing, a module the first load takes. If so, it is this change's failure, however unrelated the file looks.
2. **Run that one file locally**, once, with `scripts/pinned-bun`.
   - It fails: fix it.
   - It passes alone and fails in the whole run: `bun test tests` runs all files in one process, so look for what another file left behind (an environment variable, a spy, a timer, the closed store).
   - It passes here and times out there: CI has two shared cores. A case that runs the command several times takes `forRuns(n)` for its limit (`tests/run-cli.ts`); a page needs the sign to wait for, not more time.
3. **Compare** with [known causes of flaky tests](../testing.md#known-causes-of-flaky-tests).
4. **Rerun the failed jobs once:** `gh run rerun <run-id> --failed`. Green means a flake: name it in the pull request and fix it in one of its own. Red again means real.

A spec that passes on its second try is listed as `flaky` at the end of the `e2e` log while the job is green: a bug to fix all the same. Never merge on red, and never loosen or skip a test to get green.

**What CI does not see:** macOS (`install.sh` with launchd, the Keychain, macOS `lsof`), the desktop app, the iPhone app, the real Claude Code. Say in the pull request what of these was not checked.

Example: "Fix six type errors in the caller trace, the gate and four tests".
