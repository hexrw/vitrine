---
name: vitrine-change
description: Use when making any code change in the Vitrine repository (a feature, a fix, a refactor, a migration, a UI change, a test), from the first read to the merged pull request, and when a CI job fails on a test the change did not touch.
---

# Taking a Vitrine change to a merged pull request

Every change gets its own worktree, branch and pull request, with tests for what it changes. Local checks stay narrow (the touched area's tests, lint of the touched files, the diff read for known type errors); CI runs everything.

## 1. Workspace

```sh
git -C <main checkout> fetch origin
git -C <main checkout> worktree add -b <branch> <worktrees folder>/<name> origin/main
ln -s <main checkout>/node_modules <worktrees folder>/<name>/node_modules
ln -s <main checkout>/web/node_modules <worktrees folder>/<name>/web/node_modules
```

The links reuse the main checkout's packages. `.gitignore` covers them; still read `git status` before each commit. A package added from the worktree (`bun add`, `bunx shadcn@latest add <name>` in `web/`) lands in the shared folders: commit `bun.lock` or `web/bun.lock` with it, since CI installs with `--frozen-lockfile`. The pinned Bun lives there too: moving the pin from a worktree swaps it for every checkout sharing those folders, and `scripts/pinned-bun` fails in the ones that still pin the old version. `CLAUDE.local.md`, when present, names this machine's folders.

## 2. Read first

- `CLAUDE.md`: the map and the rules.
- The page of `docs/` for the area, and `docs/testing.md` for where its tests are.
- `src/shared/types.ts` for anything that crosses from server to web app.
- The code to change and its tests, before deciding how.

## 3. Tests

| Change | Test |
|---|---|
| Core or server logic | `tests/<area>.test.ts` on a temporary store |
| A command | child-process tests through `makeCli(...).run` or `child()` (`tests/run-cli.ts`) |
| Daemon, terminals | the `tests/sessions-env.ts` sandbox and fake `claude`; extend the fake only as the real Claude Code behaves |
| Schema | a new `MIGRATIONS` entry, `schema.ts`, and an upgrade case in `tests/model.test.ts` |
| Web logic | a pure module in `web/src/lib/` with its `*.test.ts`, plain data only |
| A label | the entry in `web/src/lib/glossary.ts`, `glossary-shell.ts` or `glossary-terminal.ts`; e2e specs find elements by their words, so `grep -rn '<old words>' tests/e2e` and change the specs that look for them |
| A UI journey | the area's spec in `tests/e2e/`, roles and visible words, data from `seed.ts` and `fixture.ts`; a new spec file has `test.beforeAll(resetState)` at its top (`tests/e2e/reset.ts`) |
| Providers | fakes shaped like the real API's answers; never the network |

Prove each new test red once: run it before the fix (or with the fix reverted) and see it fail for the reason you expect.

## 4. Run only what covers the change

One test file per command, one after another, with `scripts/pinned-bun test <file>` (the same Bun as CI). One e2e spec per command with `--project=chromium --workers=1`, after `bun run build:web`. No full suite, no test directory, no whole-project `tsc`. Commands: `CLAUDE.md`. Where `CLAUDE.local.md` says how heavy commands run on the machine (builds, tests, servers), run them that way.

## 5. Before pushing

1. Lint the changed files (command in `CLAUDE.md`; `--write` fixes formatting).
2. Read the diff for the type errors CI has caught before:
   - a generic component wrapped in `lazy()` loses its type parameter: type the wrapper;
   - a loosely typed test helper compared with `expect(...).toEqual(...)`: type the helper's result;
   - a union, an optional field or an indexed read (`noUncheckedIndexedAccess`) used without narrowing;
   - a `string` search param passed where a union is expected: parse it in the route's `validateSearch`;
   - an assignment through a generic key (`obj[key] = value` with `key: K`);
   - web: unused imports, locals or parameters; a type imported without `import type`; DOM types in `web/src/lib/` or its tests;
   - e2e specs run in Node and their page callbacks in the browser (`tests/e2e/tsconfig.json`).
3. After a web change: build, and read what each page weighs, which the build prints (`CLAUDE.md`); each stays under its limit.
4. Labels come from the glossary; no native form controls; nothing from a real data folder in the diff.
5. A UI change offers each action where a person looks for it (the row's menu and its "more" button, a visible button for a main action, the palette, a key), one function and one name behind all of them: the checklist in `docs/web.md`, "Where an action lives".
6. Only what someone else could reuse (`CLAUDE.md`): no notice, branch or default for one machine's setup, and invented names in examples and test data, never a real person, host, project or ticket.

## 6. Pull request

- Commits and the description describe the change, never how the work went. Description sections: What changes, Why, How to test (the test files and one step by hand), Rollback. Say whether the schema changes (which migration) and whether the session daemon changes.
- `gh pr create`, then `gh pr checks <number> --watch` until `server`, `web` and `e2e` are done.
- Merge only with all three green: `gh pr merge <number> --squash`.
- Clean up from the main checkout: `git -C <main checkout> worktree remove <path>`, `git -C <main checkout> branch -D <branch>` (a squash merge leaves it unmerged in git's eyes, so `-d` refuses), and `git -C <main checkout> push origin --delete <branch>`.

## When CI fails on a test the change did not touch

1. Read it: `gh run view <run-id> --log-failed`; for e2e, `gh run download <run-id> -n playwright-report`.
2. Ask whether the change reaches it (shared helpers, the seed, labels a spec looks for, timing, first-load chunks). If it does, it is this change's failure.
3. Otherwise run that one file locally once and compare with "Known causes of flaky tests" in `docs/testing.md`.
4. `gh run rerun <run-id> --failed` once. Green: a flake; name it in the pull request and fix it in a separate tests-only pull request, adding the cause to `docs/testing.md`. Red again: treat it as real.

## Common mistakes

| Mistake | Instead |
|---|---|
| Editing a shipped migration | Append a new one |
| Removing or renaming a field in `types.ts` or the daemon protocol | Add an optional one; read old ones as absent |
| Trusting the fake `claude` for a screen-reading change | Check with the real Claude Code (`vitrine-live-check`) |
| A synchronous spawn (`Bun.spawnSync`, `execSync`) anywhere | `runCommand` in `src/`, `child()` or `makeCli(...).run` in tests |
| Plain `bun test`, on the machine's Bun | `scripts/pinned-bun test` |
| A label typed into a component | Add it to the glossary |
| Merging on a red or pending job, or loosening a test to pass | Fix the cause; rerun only to tell a flake |
| Docs left behind | Update `docs/` and `CLAUDE.md` in the same pull request when the change alters what they say |
