# Releasing

An install is a checkout of this repository with a built `dist/vitrine` and `web/dist`, two services and a data folder. Releasing means updating the checkout and running `install.sh`, directly or through Ansible. The step-by-step procedure is the `vitrine-release` skill.

## install.sh

`./install.sh` is safe to run again: it changes only what differs and prints one `changed:` line per change (`would change:` with `--dry-run`). `./install.sh --help` and the README's "Install on a machine" list its flags. In order, it:

1. Builds when the sources changed since the last build: a SHA-256 of `package.json` (which holds the Bun pin), `bun.lock`, `tsconfig.json`, `scripts/`, `src/` and `web/` (without `node_modules` and `dist`), compared with `dist/.built-from`. A build runs the machine's Bun, started from `/`, for `bun install --frozen-lockfile` in the root and in `web/`; the root install fetches the pinned Bun, and runs once more with `--force` when that Bun is still missing (Bun does not repeat a package's script that an earlier install stopped in). Without a Node on the `PATH` these steps get a `node` that is a link to the Bun at work, in a temporary folder of the account's own (`stand_in_node`), because Bun's own stand-in in `/tmp` is shared by a machine's accounts and works only for the first one. Then `scripts/pinned-bun run build` builds the UI, and `scripts/build-bin` compiles `dist/vitrine` with the pinned Bun and deletes it again unless `dist/vitrine --version` names that Bun. The binary carries the checkout's short commit (`+changes` when the tree is not clean), which `vitrine --version` and the first line of `vitrine doctor` print. A missing or different pinned Bun fails the build; the machine's Bun never builds the binary.
2. Lists what steps 4 to 6 would write outside the checkout, from a run of them that changes nothing (the hooks and rules from `vitrine hooks install --plan`, which makes no hook secret), and a restart of the session daemon while it runs, since that ends its terminals; then asks `Continue? [y/N]`. Nothing is written outside the checkout before the answer, and nothing in the data folder but the copy of the database an update with a new schema needs ("Backups"). An update lists only what changes and asks nothing when nothing there does; `--yes` (or `VITRINE_INSTALL_YES=1`) skips the question, and without a terminal and without `--yes` it stops with exit 2. `--dry-run` never asks.
3. Writes `<data>/config.json` (host, port, URL, classifier model).
4. Links `vitrine` into `~/.local/bin` and each folder of `skills/` into `~/.claude/skills`, and writes the marked block into `~/.claude/CLAUDE.md` in the form the `instructions` setting names (`full` from `instructions.md`, `short` from `instructions-short.md`, `off`: none, and one that is there is taken out; `--no-instructions` turns the setting off; `formText`), without the lines of the features that are off (the vault, the heavy slot, improvements, the question tool; `src/hooks/instructions.ts`). Switching one of them, or the form, later writes the block again (`src/hooks/follow-settings.ts`). A block taken out by hand comes back with the next install while the setting is `full` or `short`; a feature's switch does not bring it back.
5. Adds Vitrine's hooks and allow rules to `~/.claude/settings.json`, keeping everything else in the file, and registers `ask_owner` (the README's "What it changes on your machine" lists them).
6. Writes the services (launchd agents on macOS, systemd user units on Linux) and starts them, or restarts what needs it (below); the lines it prints name a unit that was there as rewritten, and warn that running sessions end only when a session daemon runs. Where neither is there, or `systemctl --user show-environment` does not answer (a container, a login without a session), it writes none and says to run `vitrine serve` yourself; this is asked before anything is written. On Linux, while lingering is off for the account (no `/var/lib/systemd/linger/<name>`), it says that the services stop at logout and prints the one command that turns it on; it never runs that itself. Both run at normal priority: the server's launchd agent is `ProcessType` `Standard` like the session daemon's (an agent an older install wrote with `Background` is rewritten and registered again, because under `Background` a busy Mac gave the server no CPU for minutes and requests were lost).
7. Asks the server's own address until a Vitrine answers, for up to 15 seconds (`vitrine doctor --server`, `src/core/server-answers.ts`: `GET /api/desktop/status`, or the session list of an older server; another program's answer does not count). It asks on every run with a service, not only after a restart, since a service manager starts a server that cannot listen again and again without a word. No answer: one paragraph with the commonest causes and exit 3, which fails the Ansible task and which `vitrine update` reports as installed but down.

On Linux the units go to `${XDG_CONFIG_HOME:-~/.config}/systemd/user` (a deploy passes the variable when the role's `vitrine_xdg_config_home` is set); one an older install left in `~/.config` moves, `--uninstall` looks in both, and when the user's service manager does not look there itself (the variable is set only in the shell's files, or only for the manager) it is given a link (`systemctl --user link`). Their `PATH` is built from the shell that runs the install (`service_path`): the folders of the tools the server runs, as they are on disk, and the usual ones of snap, Linuxbrew and the person's own; never the whole `PATH`, nor a folder that everybody may write to or that lies in one. A unit whose `PATH` alone changed restarts the server but not the session daemon, which gets it at its next start. On macOS the list is only `bun`, `node` and `ffmpeg`, as before.

The skills are links into the checkout, so updating the checkout changes what every Claude Code session on the machine reads at once, before any build. The hooks call the installed binary, so a build changes what they do. Update the checkout and run the install together.

## A version

The number lives in `package.json`; `vitrine --version`, a backup's record and the desktop app read it there. `web/package.json` carries the same number, and `CHANGELOG.md` has a section headed with it (`tests/changelog.test.ts` checks both). Most updates move no number: the commit in `vitrine --version` tells two builds apart.

1. One commit moves the number in both files and gives the changelog its section: what changed for a person, the changes they may notice, the known limits.
2. A full run of the checks is green on that commit ([testing.md](testing.md)).
3. That commit gets the tag `v<number>`, such as `v0.3.0`.

To install a given version: `git checkout v<number> && ./install.sh`. A checkout at a tag is on no branch, so `vitrine update` refuses there; run `git switch main` first.

## Ansible

`./deploy` runs `ansible/site.yml` against inventory host `local` (this checkout, never cloned or updated) unless `-l` names another host; other options go to `ansible-playbook`. The `vitrine` role installs Bun when none is found, at the pinned version (`vitrine_bun_version` reads `devDependencies.bun`); that Bun only runs `install.sh`. It clones or updates the checkout on other hosts at `vitrine_version`, writes `<data>/secrets.env` from the encrypted vault (`no_log`), sets up `tailscale serve` when asked, turns lingering on and marks the computer as a server where `vitrine_kind` is `server`, installs a nightly backup's timer when asked, and runs `install.sh --yes` with flags taken from role variables. Each `changed:` line of `install.sh` makes the task changed, and `--check` runs it with `--dry-run`. A second run with nothing new reports `changed=0`. Variables, vault commands and the steps for a server without a screen: `ansible/README.md`.

| Want | Run |
|---|---|
| See what would change | `./deploy --check --diff` (it builds nothing, so it cannot show the daemon restart a `PROTOCOL` change brings) |
| Deploy this machine | `./deploy` |
| Deploy another host | `./deploy -l <host>` |
| Restart the session daemon on this run | `./deploy -e vitrine_restart_sessions=true` (or `./install.sh --restart-sessions`) |

## What a deploy restarts

| What changed | Web server | Session daemon |
|---|---|---|
| Sources, so a build ran | Restarted | Keeps running the build it started with; `install.sh` prints a note |
| `config.json` or the server's unit | Restarted | Untouched |
| The daemon's unit | Untouched | Restarted; on Linux not for its `PATH` alone |
| `PROTOCOL` in `src/daemon/protocol.ts` | Restarted (it was rebuilt) | Restarted |
| A service is not running | Started | Started |
| `--restart-sessions`, `vitrine_restart_sessions=true` | Untouched | Restarted |

A daemon restart ends every terminal; running sessions come back sleeping and resume (`claude --resume`) when opened or prompted. So a change in the daemon's code, including the parts of `src/core/` it runs, reaches users only when the install's owner chooses to restart it.

Every stop `install.sh` makes (a restart, `--uninstall`) is on purpose: it writes `<data>/terminals/stop-intent` just before, so the daemon records the stop as asked for and the next one resumes nothing by itself. A stop without that note (a crash, a `kill`, the machine shutting down or restarting, a power loss) is forced, and the next daemon resumes a few of the sessions that ran, those whose prompt cache is alive (`docs/sessions.md`, "Life cycle", C). To stop the daemon by hand on purpose, use `vitrine session daemon --stop` rather than `launchctl bootout` or `kill`: those leave no note and count as forced. Its log says how the last daemon stopped and which sessions it resumed. `vitrine doctor` reports a daemon that runs older code than the installed binary, speaks another protocol, or was built with another Bun.

The server restarts in well under a second. Pages show "The Vitrine server is not answering" meanwhile, and open terminals reconnect on their own.

## Which Bun an install runs

| Command | Says |
|---|---|
| `vitrine --version` | `vitrine <version>, built with Bun <bun>`; from source, `vitrine <version> from source, run by Bun <bun>` |
| `scripts/pinned-bun --pin`, in the checkout | The Bun the build must use |
| `vitrine session daemon --check` | `running: protocol N, Bun B, pid P, ...`; a daemon built before it reported its Bun leaves `Bun B` out |
| `vitrine doctor`, `bun` line | Which Bun built this vitrine; a warning, with its fix, when that Bun is known to hang at startup (1.3.8) or differs from the pin; then the Bun on `PATH` |
| `vitrine doctor`, under `daemon` | When the daemon was built with another Bun than `dist/vitrine`, or does not say which: `./install.sh --restart-sessions moves it on`. This line replaces the one saying the daemon started before the binary was built |

The daemon keeps the build it was started from, its Bun included, until it is restarted. So the first deploy built with a new pin leaves the daemon on the old Bun, and doctor's daemon line stays until the owner agrees to a restart. The hang happens only while a process starts, which a running daemon is past, and the hooks in its sessions run the installed binary. The line alone is no reason to restart the daemon.

## Backups

The store holds what exists nowhere else (see [data-and-sync.md](data-and-sync.md)), and the new server migrates it on its first start. Before an update that migrates it, `install.sh` copies the database into `data/backups/` (`vitrine backup --before-update`; the last three copies are kept, named by the schema they have), and stops when the copy fails. Before each deploy, copy the database outside the checkout:

```sh
sqlite3 data/vitrine.db ".backup '<backup folder>/vitrine-before-<what>-<date>.db'"
```

`.backup` uses SQLite's backup API and is safe while the server and the daemon run. `vitrine backup <file>` writes a full archive (database, every stored file, the projects' folders with the project sections' instructions, and the vault's file as it is on disk, encrypted) when the files matter too, such as before moving an install. `vitrine backup --into <folder> --keep <number>` names the archive itself and then removes this computer's older ones there (`pruneBackups` in `src/core/backup.ts`); the Ansible role runs it every night where `vitrine_backup_nightly` is true. `systemctl --user list-timers vitrine-backup.timer` says when it runs next, `journalctl --user -u vitrine-backup.service` how it went: nothing in Vitrine tells of one that failed. The `.backup` above copies the database only: the instructions in `data/projects/` and the vault in `data/vault/` are files, kept by the archive or a copy of the folder.

## Checking afterwards

| Check | Expect |
|---|---|
| `install.sh`'s output (under `./deploy`, the task "What install.sh changed") | A `changed:` line for each part that changed; no `session daemon restart` line unless one was intended |
| `vitrine session daemon --check` | `running: protocol N, Bun B, pid P, ...` with the same pid as before the deploy |
| `vitrine --version` | `built with Bun` the version `scripts/pinned-bun --pin` prints in the checkout |
| `vitrine session list --json` | Every session that was running still runs with the same pid |
| `vitrine doctor` | Server up, web UI built, daemon up; no `NOT` and no protocol mismatch; the `bun` line names the pinned Bun with no warning under it. After a deploy that built, one daemon line is expected until a restart: that the daemon started before the binary was built, or that it was built with another Bun (or does not say which) |
| `curl -s <url>/api/sessions` | A JSON answer |
| `curl -s <url>/` | The same `assets/index-*.js` as `web/dist/index.html` |
| `data/server.log`, `data/sessions.log` (macOS), `journalctl --user -u vitrine.service -u vitrine-sessions.service` (Linux) | No new errors |

Then check the change itself on the install, view-only (`vitrine-live-check` skill).

## Rolling back

- Code: revert the pull request on `main` and deploy. For an immediate rollback, check out the previous commit in the install's checkout and deploy, then go back to `main` once the revert is merged.
- Schema: migrations only go forward. A previous build runs on a newer store, because new columns are nullable or have defaults and it ignores what it does not know, so rolling back code needs no database change. `vitrine doctor` warns while it does. The copy `install.sh` kept before the update ("Backups") is only for putting the data itself back.
- Data: putting a backup back replaces everything written since. The server and the daemon both hold the store open, so both must stop first, which ends every hosted session; that is the install owner's decision. Stop them with `launchctl bootout gui/$(id -u)/com.vitrine.server` and `launchctl bootout gui/$(id -u)/com.vitrine.sessions` on macOS, or `systemctl --user stop vitrine.service vitrine-sessions.service` on Linux. With both stopped: remove `data/vitrine.db-wal` and `data/vitrine.db-shm`, copy the backup to `data/vitrine.db`, then run `./install.sh` (or `./deploy`), which starts the services that are not running. An archive from `vitrine backup` goes back with `vitrine restore <file> --force`, which keeps the current store in `data/before-restore-<time>/`. An archive holding a vault puts its file back locked (the current `data/vault/` joins the kept store); one without leaves `data/vault/` as it is.

## The docs site

https://vitrine.hexrw.com is a homepage, `guide/` and `CHANGELOG.md` as plain files, on Cloudflare Pages (the project `vitrine-docs`). `site/build.ts` writes them to `site/dist/` in about a second and fails on a link that leads nowhere:

```sh
scripts/pinned-bun site/build.ts
bunx wrangler pages deploy site/dist --project-name vitrine-docs --branch preview   # a preview address
bunx wrangler pages deploy site/dist --project-name vitrine-docs --branch main      # the site itself
```

Wrangler reads `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Nothing deploys the site by itself: build and deploy it after a release, or after a change to the guide that readers need.

- **A new guide page needs no change here.** Pages, their order and sections come from `src/core/guide.ts`, a link's target from `web/src/lib/guide.ts`, the colours from `web/src/styles/app.css`, and the search runs `searchGuide`, so the site and the app's Guide agree. `site/lib.ts` holds the site's own rules (`tests/site.test.ts`): a link to a page of the app becomes words, one to a file of the repository leads to GitHub.
- **The first page** is `site/landing.ts`: what it says stands in the guide or `README.md`, and a page of the guide it names has to be there. One shape runs through the site, the slanted cut of Vitrine's mark (`--cut` in `site/site.css`): the tab of a case, a button, a picture's frame. The sessions in its first screen can be answered; without the script the page still reads whole. The header, the foot and the typeface (`site/fonts/`, served by the site itself) are the same on every page. The licence's name is one constant, `LICENSE_NAME` in `site/lib.ts`.
- **Its pictures** show invented sessions, from the end-to-end tests' server. `site/pictures/take.mjs` takes them again, with the silent clip of the phone, and says how at its top; look at each before it is published. It needs a fresh `web/dist`, `cwebp` and `ffmpeg`. `vitrine.webp` is an old photograph ([THIRD-PARTY-NOTICES.md](../THIRD-PARTY-NOTICES.md)). `og.png`, the picture a shared link shows, is the first screen of the built page (`site/pictures/og.mjs`).
- The site asks nothing of any other host: no tracking, no cookies, no font or script from elsewhere. `_headers` sets the policy that keeps it so.
