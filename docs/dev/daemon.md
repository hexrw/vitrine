# Work on the session daemon

Two services run on an install. The web server restarts on every deploy. The session daemon holds the terminals of people's running Claude Code sessions, so it is restarted only when its owner agrees: a restart puts every running session to sleep. Until then it runs the build it was started with, for days or weeks.

**What is the daemon's:** `src/daemon/`, and whatever of `src/core/` and `src/shared/` it imports: `grep -rhoE "from '\.\./(core|shared)/[^']+'" src/daemon | sort -u` names the direct ones. The store (`db.ts`, `schema.ts`, `hosted.ts`), the settings and the transcript readers are among them. A change there reaches the server and the commands with the deploy, and the daemon only after a restart.

`src/daemon/` also has parts that run elsewhere: `client.ts` is how the server, the command and the hooks talk to the daemon, `service.ts` stops and restarts it from outside, and `protocol.ts` is what both sides agree on.

## The two builds must work together

1. **A new server meets an old daemon** after every deploy. Add optional fields and new methods to `src/daemon/protocol.ts`; never change what an existing message means. An older daemon answers `unknown method <name>`, and ignores a field it does not know.
2. **Say what a daemon can do.** Something the server must know beforehand gets a name in `FEATURES` (`src/daemon/daemon.ts`), which the daemon sends in its hello. The server asks for it and, when it is missing, refuses in words that say a restart is needed (`RESTART_FIRST` in `src/shared/start-options.ts`), or does without.
3. **Leave `PROTOCOL` alone.** Raising it makes the next `install.sh` restart the daemon. That needs the install owner's agreement, so it is never part of an ordinary change.
4. **The store stays readable to the old build:** nothing the daemon reads is rebuilt or renamed ([migration.md](migration.md)).
5. **Prefer the server.** What can live in the web server reaches people at once.

## Tests

`tests/sessions-env.ts` gives a sandbox: a temporary home, store and Claude folder, a fake login shell and a fake `claude`; `startDaemon()` runs a real daemon on it. These files start processes, so they are heavy runs, one per command:

```sh
scripts/pinned-bun test tests/session-daemon.test.ts     # the daemon as a process
scripts/pinned-bun test tests/session-cli.test.ts        # the commands against it
scripts/pinned-bun test tests/terminal-bridge.test.ts    # the server's side
scripts/pinned-bun test tests/sdk-sessions.test.ts       # Agent SDK sessions, without a process
```

- The fake shows only what someone once saw. Whatever reads Claude Code's screen (the trust dialog, a question, readiness) is also checked against the real one, in a throwaway session (`vitrine-live-check` skill).
- A test removes the live session files it writes, or later files' hooks take themselves for nested sessions.
- Wait with `until()`, which says how far the session got when it times out; never with a sleep.

## In the pull request

Say that the daemon changes, what works before its restart and what only after. On an install, `vitrine session daemon --check` prints the pid, the protocol and the Bun of the daemon that runs. An install's owner restarts it with `./install.sh --restart-sessions`, or once nothing works with `vitrine daemon restart --when-idle` ([sessions.md](../sessions.md#restarting-the-daemon-when-nothing-works)); [release.md](release.md) has the steps.

Example: "Start options for new sessions: permission mode, effort and extra folders": a feature name in the hello, new optional fields, and a refusal while the running daemon is older. Everything else about the daemon: [sessions.md](../sessions.md#the-socket-protocol).
