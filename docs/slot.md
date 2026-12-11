# The heavy slot

One heavy process at a time on this machine, across every Claude Code session: a dev server, an end-to-end run, a test run, a build or an install. A session holds the slot while it runs one; the others wait their turn instead of starting theirs alongside. Off by default.

| Path | Owns |
|---|---|
| `src/core/slot-config.ts` | What counts as heavy and whether the slot is on: `<data>/slot/config.json`, the default patterns, matching a shell line (wrapper scripts given by path: `wrapper-script.ts`) |
| `src/core/slot.ts` | The coordinator: the state file, grant and refuse, the queue, release, keep, the reaper, what a hold recorded and stopping it |
| `src/core/slot-view.ts` | The state as the page and `vitrine slot status` show it, each session under the name Vitrine knows |
| `src/cli/slot-hook.ts` | `vitrine hook pre-tool` and `vitrine hook session-end`; `src/cli/main.ts` loads only this module for them |
| `src/cli/slot.ts` | `vitrine slot status, queue, acquire, release, keep, unkeep, on, off` |
| `src/server/slot-routes.ts` | The routes for the Sessions page, the reaper on a timer, the change signal |
| `web/src/lib/slot.ts`, `features/terminal/slot-*.tsx`, `features/settings/slot-section.tsx` | The bar's indicator, the rows' marks, the panel, the Settings group |

## Turning it on

Settings, Heavy commands, "Coordinate heavy commands" (or `vitrine slot on`), then `vitrine hooks install`: with the setting on, it adds two command hooks to Claude Code's `settings.json` beside Vitrine's other four, `PreToolUse` on `Bash` (`vitrine hook pre-tool`) and `SessionEnd` (`vitrine hook session-end`). With the setting off, `vitrine hooks install` takes them out; `vitrine hooks remove` takes out every Vitrine hook. `install.sh` runs `vitrine hooks install`, so it follows the setting too. `vitrine doctor` says whether the slot is on and whether its hooks are installed. The hooks do nothing while the setting is off, so turning it off takes effect at once.

## What counts as heavy

`<data>/slot/config.json`, edited on the Settings page or by hand:

```json
{
  "enabled": true,
  "kinds": {
    "server": { "on": true, "patterns": null },
    "build": { "on": true, "patterns": ["^make( |$)", "^(npm|pnpm) run build( |$)"] }
  },
  "limits": { "capMinutes": 180, "idleServerMinutes": 15, "idleEmptyMinutes": 5, "keepMinutes": 120 }
}
```

Five kinds: dev servers, end-to-end runs, test runs, builds, installs. `patterns: null` means the defaults in `slot-config.ts` (common Node, Python, Ruby, Rust, Go, Swift, JVM and Docker commands), so a newer release's defaults reach a kind the owner never edited. Each pattern is a regular expression tested against each simple command of the shell line, after:

- here-documents and quoted text are left out (`echo "npm run build"` is light), and `bash -c '...'` strings are looked into (not over `ssh`);
- the line is split at `&&`, `||`, `;`, `|`, `&`, `$(`, backticks and parentheses;
- leading `VAR=value` words, wrappers (`nohup`, `time`, `env`, `npx`, `bunx`, `timeout 600` ...) and their options are dropped, the program's folder is dropped (`./node_modules/.bin/vite` is `vite`), and `--prefix DIR`, `-C DIR`, `--cwd DIR`, `--filter X` are taken out;
- a program given by a path outside the system's bin folders may be a wrapper script (a lock, a pinned runtime): the patterns see the command as it stands and then what follows it, so `/opt/tools/with-lock npm ci` is `npm ci`. A program whose name ends in a runtime after a separator is that runtime (`scripts/pinned-bun run build` is `bun run build`; bun, node, npm, pnpm, yarn, deno, python, cargo, go), and what it runs decides as it would without the wrapper (`wrapper-script.ts`, shared with the browser-use rule). A wrapper never changes how a command is counted: `scripts/pinned-bun test tests/x.test.ts` is light as `bun test tests/x.test.ts` is (one unit test file), `scripts/pinned-bun run build` heavy as `bun run build` is;
- a command asking for `--help` or `--version` is light.

`VITRINE_SLOT=light <command>` makes one call light (a false match); `VITRINE_SLOT=heavy <command>` makes one call heavy. A file that is missing or not JSON reads as the defaults with the slot off; a bad field falls back to its default, so a hand edit gone wrong never blocks a command. A pattern that does not compile is skipped. The Settings page refuses it with the reason.

## The state and concurrency

`<data>/slot/slot.db`, a SQLite file of its own (WAL, 5 s busy timeout), not the store: the hook, the command and the server use it with or without a server running, and it never needs a store migration. Its tables: `hold` (one row: who, since when, kept until, the command that took it), `runs` (the hold's heavy commands and the process groups found for them), `waiters` (the queue, in id order), `events` (the last day: granted, refused, waiting, released, reaped, kept, unkept), `notices` (a note for a session whose hold the reaper ended, told once on its next request), `meta` (when the reaper last ran).

Every change is one `BEGIN IMMEDIATE` transaction, which takes SQLite's write lock before reading, so two processes never both read the slot free and both take it, and the lock goes with a process that dies. A file that is not a database is moved aside (`slot.db.corrupt-<time>`, said in `<data>/hooks/errors.log`) and started afresh. Reading the state through the server never creates the file.

## Who

A holder or waiter is a Claude Code session: its id is the hook's `session_id`, or `$CLAUDE_CODE_SESSION_ID` (`--session` for `vitrine slot`). Subagents run under their session's id, so they share its hold; only the session releases it. Typed in a plain terminal, `vitrine slot acquire` holds for `manual-<pid of the shell>`, and the shell's end ends that hold. The session's claude process is found in Claude Code's live session files (`<claude>/sessions/<pid>.json`); its end ends the hold. Messages call a session by Claude's name for it, else its folder; the page and `vitrine slot status` use the name Vitrine knows: its hosted session's title, its name in the store, else that.

## The hook

`vitrine hook pre-tool` reads the event on stdin (Claude Code's PreToolUse input: `session_id`, `cwd`, `tool_name`, `tool_input.command`, `agent_id` for a subagent) and always exits 0:

- not Bash, an empty command, the slot off, or a light command: no output, no state touched (the configuration file and a match, nothing else);
- heavy, and this session holds the slot: recorded, no output, the command runs;
- heavy and the slot free with nobody waiting ahead: granted. Output `{"hookSpecificOutput": {"hookEventName": "PreToolUse", "additionalContext": "..."}}`, no `permissionDecision`, so Claude Code's own permission rules still apply; the context says to release as soon as the work is done, to start a dev server with `run_in_background: true`, the reaper's limits, keep and unkeep, and that subagents never release;
- heavy and held by another session (or the first waiter is another session): `"permissionDecision": "deny"` with a `permissionDecisionReason` that Claude reads: what holds it and for how long, how many wait, and what to do: run `vitrine slot acquire` with `run_in_background: true`, carry on with light work, rerun the command once that exits, never skip it or start it another way, `VITRINE_SLOT=light` only for a false match.

Before answering a refusal it runs a pass of the reaper when one is due, so a hold that ended while no server ran is not kept. It starts nothing. Anything that goes wrong (a state folder it cannot open, a lock held past 5 s) goes to `<data>/hooks/errors.log` and the command runs. `vitrine hook session-end` frees the ending session's hold unless kept (not on `/clear`), stopping what it recorded, and drops its waiters.

Time, measured on the built binary on a laptop: about 26 ms for the process to start and read its input, 28 ms for a light command, 33 to 36 ms for a heavy one (granted, recorded or refused). `main.ts` loads only `slot-hook.ts` for the hook; the whole command takes 36 ms to start.

## Acquire and the queue

`vitrine slot acquire` adds a waiter (its own pid), then tries every 2 s: held by its session already (done), its turn and the slot free (granted, done), or waiting (a line a minute says on whom). It exits 0 once its session holds the slot; `--no-wait` exits 3 when the slot is not free now. A waiter whose process ended is dropped; Ctrl-C or SIGTERM takes it out of the queue. Waiters are served in the order they came; the hook does not jump the queue.

## Release, and what a hold stops

`vitrine slot release` frees the slot when this session holds it (`--force`, or Release on the page: whoever holds it) and stops what was recorded for the hold. Nothing else is ever stopped, and nothing is matched by name:

- When the hook lets a heavy command through, it records the command's text. The shell Claude Code then starts for it is a child of the session's claude process, leads a process group of its own and holds the command in its command line (`eval '<command>'`). The next pass of the reaper, or the release, finds that shell in one `ps` and records its group, with the pid and start time of each process in it.
- A recorded group is stopped (SIGTERM to the group, SIGKILL after 3 s) only while a process recorded in it is alive with the same start time: while one lives, the group id cannot have been reused.
- A command run in the foreground that leaves a server behind with `nohup ... &` loses its shell before any pass can find it: nothing is recorded, and a release stops nothing of it. Hence the advice to start dev servers with `run_in_background: true`, which keeps the shell.

## The reaper

A hold that is not kept ends when it reached the cap (180 min), when its session's claude process is gone, when its dev server used no CPU (under 1 % of a core between passes) for 15 minutes, or when nothing recorded ran for 5 minutes. Ending it stops what it recorded and leaves a note for the session. The server runs a pass every 30 s while the slot is on or held; `vitrine slot status` runs one every time, and the hook and `acquire` run one when the last is 30 s old, so a slot never stays held because no server runs. `vitrine slot keep [minutes|forever]` (default 120 minutes) pauses the reaper and the cap; `unkeep` resumes them.

## On the page

The Sessions page's bar shows the slot (hidden while it is off and free): free, held by whom, or kept, with how many wait. On a row, "Slot" marks the hosted session that holds it and "Waits n" one that waits. The indicator opens a panel: the holder (its session, how long, what it took the slot for, its command, what is recorded), Release (asked once more in place: it stops processes), Keep for 2 or 4 hours or until released, or Unkeep; the queue in order; the last day's history; the reaper's limits. The panel is a chunk of its own. The routes are on the terminal bridge (`/api/hosted-sessions/slot`), behind its checks, since a release stops processes; the configuration is `/api/slot/config`. The server tells the pages when the hook or the command changed what they show (a signature of the hold, the queue and the last event, read every second while a browser listens).
