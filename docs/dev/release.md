# Release and deploy

Merging to `main` changes no install. An install is a checkout of this repository, or a release unpacked by `get.sh`; its owner updates it.

## A version

Most updates move no number. When one does:

1. One commit moves `version` in `package.json` and `web/package.json` and turns `## Unreleased` of `CHANGELOG.md` into a section headed with the number (`tests/changelog.test.ts`). With new migrations in it, the same commit pins them ([migration.md](migration.md#at-a-release)).
2. A full run of CI is green on that commit ([ci.md](ci.md)). What CI cannot run is checked by hand on a Mac: the installer, launchd, the macOS binary, the desktop app.
3. The commit gets the tag `v<number>`.

Between versions, each change a person can see adds its line under `## Unreleased`, in their words.

The docs site shows the guide and the changelog, and nothing deploys it by itself: build and deploy it after a version ([releasing.md](../releasing.md#the-docs-site)).

## Archives of a version

`scripts/release` makes them from the tagged commit, on a Mac, and prints the `gh release create` line that publishes them; `get.sh` installs one. A build, so it takes the heavy slot: `bun run build:release`. Its steps, and how to try one before and after: [releasing.md](../releasing.md#a-release). What the program reads from its own folder at run time (a new folder beside `guide/` or `skills/`) must be named in `ARCHIVED` in `scripts/release-lib.ts`, or a release lacks it.

## A deploy

Only with the install owner's agreement, from the install's own checkout. The steps, with every command, are in the `vitrine-release` skill; [releasing.md](../releasing.md) says why.

1. Read what the release brings: a migration, a daemon change, a new Bun pin, a changed `PROTOCOL`.
   ```sh
   git diff HEAD origin/main -- src/core/db.ts src/daemon/protocol.ts package.json
   ```
2. Note the running sessions and the daemon's pid (`vitrine session list --json`, `vitrine session daemon --check`).
3. Copy the database outside the checkout.
4. `git pull --ff-only && ./install.sh --yes`, or `./deploy` where Ansible manages the install. Pull and install together: the skills are links into the checkout, the command is the built binary.
5. The daemon's pid is the same as before, every session still runs, `vitrine doctor` is content, and the served page is the one just built.

| Changed | Live after |
|---|---|
| `src/server/`, `src/cli/`, `src/hooks/`, `web/` | the deploy |
| `src/daemon/` and what it imports | the daemon's restart, which the owner decides |
| `skills/`, `guide/`, `instructions*.md` | the pull; the instructions in each session that starts after it |
| `install.sh` | the install |
| `desktop/` | the install, where the app was asked for |

## Back

Revert on `main` and deploy, or check out the commit before in the install's checkout and install. The database needs nothing: migrations only go forward, and an older build runs on a newer store, which is why every migration keeps it readable. Putting a backup back loses what was written since and stops every session, so it is the owner's decision: [releasing.md](../releasing.md#rolling-back).

Example: "Version 0.3.1: installer fixes found on Linux, two test fixes".
