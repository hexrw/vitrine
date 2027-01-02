# Recipes for working on Vitrine

One recipe per kind of change, for whoever changes this repository. The rules every change keeps are in [`CLAUDE.md`](../../CLAUDE.md); this folder says which files a change touches, in which order, and which test fails when one is forgotten. The app never shows these pages: people read [`guide/`](../../guide/README.md).

| Recipe | For |
|---|---|
| [migration.md](migration.md) | A new table or column in the store |
| [api-route.md](api-route.md) | A new endpoint, and who may call it |
| [page.md](page.md) | A new page of the web app, or an action on one |
| [cli-command.md](cli-command.md) | A new `vitrine` command or option |
| [setting.md](setting.md) | A new app setting |
| [claude-setup.md](claude-setup.md) | A hook, a skill, an allow rule or an instruction line the installer writes |
| [browser-spec.md](browser-spec.md) | An end-to-end spec, and what makes one flaky |
| [daemon.md](daemon.md) | The session daemon, which a deploy does not restart |
| [desktop.md](desktop.md) | The desktop app (and the iPhone app) |
| [release.md](release.md) | A version, a deploy, a rollback |
| [release-workflow.md](release-workflow.md) | A proposal: building the archives of a version on GitHub's machines |
| [ci.md](ci.md) | Starting CI and reading a red run |
| [linux.md](linux.md) | Running one test file on Linux, from a Mac |

What each recipe leans on:

| Page | Holds |
|---|---|
| [../architecture.md](../architecture.md) | Processes, the gate, the data folder, the store |
| [../testing.md](../testing.md) | The CI jobs, which test covers what, the fakes, the seeded server, known causes of flaky tests |
| [../releasing.md](../releasing.md) | `install.sh`, what a deploy restarts, backups, rolling back |
| [../web.md](../web.md) | Routes, the design system, the glossary, where an action lives, the first load's budget |
| [../slot.md](../slot.md) | The heavy slot, which decides whose build or browser run goes next |

`tests/docs-links.test.ts` fails on a link or a heading that is gone, here, in `guide/`, in `README.md` and in `CLAUDE.md`. The other pages of `docs/` each describe one feature; `ls docs` names them, and `CLAUDE.md` says which matter most.

To find the file that owns something, read first lines: nearly every file of `src/` and `web/src/lib/` opens with a comment saying what it holds and which page of `docs/` describes it.

```sh
awk 'FNR==1{print FILENAME": "$0}' src/core/*.ts | grep -i 'cache'   # by what it does
grep -rl 'docs/inbox.md' src web/src tests                          # by the page that describes it
```

## Setting up

```sh
bun install && (cd web && bun install)     # from the main checkout, on any Bun from 1.3; fetches the pinned one
git fetch origin && git worktree add -b <branch> <folder> origin/main
ln -s <main checkout>/node_modules <folder>/node_modules
ln -s <main checkout>/web/node_modules <folder>/web/node_modules
```

- `scripts/pinned-bun` runs the Bun that `package.json` pins, and exits 1 naming the fix until an install has fetched it. `--ignore-scripts` skips the step that links it.
- Volta refuses inside the checkout before that first install: `(cd / && bun install --cwd "$OLDPWD")`.
- A worktree shares the main checkout's packages through the links, so one that needs another version of a package, or of Bun, gets its own `bun install` instead.

The examples name a commit by its subject. To see one: `git log --oneline --grep '<subject>'`, then `git show --stat <commit>`.
