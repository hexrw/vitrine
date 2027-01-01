---
name: vitrine-release
description: Use when deploying merged Vitrine changes to an install with ./deploy or ./install.sh, when a release may migrate the store or restart the session daemon, or when rolling a deploy back.
---

# Releasing Vitrine to an install

A deploy rebuilds and restarts the web server and leaves the session daemon, with every running session, on the build it started with. So: back up the store, deploy, then prove the daemon and every running session kept their processes. What restarts when, and why: `docs/releasing.md`.

## Before

1. Everything in the release is merged to `main` and CI is green there: `gh run list --branch main --workflow ci.yml --limit 1`.
2. List what the release brings and read those pull requests' descriptions: does any change the schema, the session daemon, or `PROTOCOL`?
   ```sh
   git -C <install checkout> fetch origin
   git -C <install checkout> log --oneline HEAD..origin/main
   git -C <install checkout> diff HEAD origin/main -- src/daemon/protocol.ts   # a PROTOCOL change shows here
   git -C <install checkout> diff HEAD origin/main -- package.json             # a new Bun pin shows under devDependencies
   ```
3. A daemon restart puts every running session to sleep, so it needs the install owner's yes, asked with how many sessions run and what the restart brings. If `PROTOCOL` changed, the deploy restarts the daemon by itself: without a yes, do not deploy. A daemon change without a `PROTOCOL` bump deploys safely and takes effect at the next daemon restart.
4. Note the processes:
   ```sh
   vitrine session daemon --check
   vitrine session list --json | jq -r '.sessions[] | select(.state == "running") | "\(.id) \(.pid)"' > <scratch>/before.txt
   ```
5. Back up the store, outside the checkout:
   ```sh
   sqlite3 <install checkout>/data/vitrine.db ".backup '<backup folder>/vitrine-before-<what>-<YYYY-MM-DD>.db'"
   ```

## Deploy

```sh
cd <install checkout> && git pull --ff-only && ./deploy
```

Use `./install.sh --yes` where there is no Ansible (without a terminal and without `--yes` it stops with exit 2 before changing anything outside the checkout). To see what would change, run `./deploy --check --diff` after the pull and before `./deploy`; it builds nothing, so it cannot show a daemon restart that a `PROTOCOL` change brings (step 2 of Before finds that). Pull and deploy together: the skills are links into the checkout, so the pull changes what every Claude Code session reads at once.

Read the output. Each `changed:` line names a change; `./deploy` lists them under the task "What install.sh changed", and skips that task when nothing changed (`./install.sh` prints `nothing to change`). A `session daemon restart ... because ...` line means running sessions just went to sleep: if that was not agreed, report it at once.

## Confirm

```sh
vitrine session daemon --check            # same pid as before
vitrine session list --json | jq -r '.sessions[] | select(.state == "running") | "\(.id) \(.pid)"' | diff <scratch>/before.txt -
vitrine --version                         # built with Bun <the pin>
(cd <install checkout> && scripts/pinned-bun --pin)   # the pin
vitrine doctor                            # server up, web ui built, daemon up, no NOT
curl -s <url>/ | grep -o 'assets/index-[^"]*'   # the same entry as in web/dist/index.html
```

`<url>` is the install's address, as `vitrine doctor` prints it on its `server` line. Doctor's `bun` line names the pinned Bun with no warning under it; a warning there means `dist/vitrine` was not rebuilt with the pin, and `./install.sh --rebuild --yes` builds it again. After a deploy that built, one daemon line is expected while the daemon is not restarted: that it started before the binary was built, or that it was built with another Bun than the binary (or does not say which, when it predates the check). The daemon keeps the build it started from, its Bun included, until it is restarted; that line alone is no reason to restart it. An empty `diff` means every session kept its process; a session that ended on its own during the deploy also shows up there, so look at its `exitReason` before calling it a failure. Then check the change itself, view-only, with the `vitrine-live-check` skill.

## Restarting the daemon

When the release changes the daemon, ask for the restart at a quiet moment, unless the owner said not to. It waits until no session works, the owner is told who asked, and can call it off:

```sh
vitrine daemon restart --when-idle            # --by 12h for an earlier latest moment
vitrine daemon status                         # what it waits for, or how it ended
```

At once, which ends what works now, only when agreed:

```sh
./deploy -e vitrine_restart_sessions=true     # or ./install.sh --restart-sessions --yes
```

Afterwards `vitrine session daemon --check` shows a new pid and the sessions are `sleeping`; they resume when opened, and the `sessionEagerResume` setting wakes the most recently opened few, one every 20 s. `vitrine doctor` no longer says the daemon runs older code or another Bun, and `vitrine session daemon --check` names the pinned Bun.

## Roll back

- Code: revert the pull request on `main` and deploy. If it cannot wait: `git checkout <previous commit> && ./deploy` in the install's checkout, and `git checkout main && git pull --ff-only` once the revert is merged.
- The store needs nothing for a code rollback: a previous build runs on a newer schema. The installer keeps a copy of the database in `data/backups/` before an update that migrates it.
- Putting the backup back loses everything written since and needs both the server and the daemon stopped, which ends every hosted session: only with the owner's yes. Steps: `docs/releasing.md`, "Rolling back".

## Common mistakes

| Mistake | Instead |
|---|---|
| Deploying without a fresh backup | Back up first, every time |
| `--restart-sessions` "to be safe" | Only with the owner's yes, for a reason |
| Pulling `main` without deploying | Pull and deploy in one go |
| Calling the deploy done on `changed=0` alone | Compare the pids and run `vitrine doctor` |
| Trusting `--check` to show every daemon restart | Read `git diff HEAD origin/main -- src/daemon/protocol.ts` before deploying |
| Restoring the database while the services run | Stop both, remove the `-wal` and `-shm` files, then copy |
