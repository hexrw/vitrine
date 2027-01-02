# The heavy slot

Only a few heavy commands run at once, so the computer keeps enough memory. How to, step by step, and what to do when it does not work: [The heavy slot](../guide/slot/the-heavy-slot.md).

## How it works

A limited number of heavy processes at a time on this machine, across every Claude Code session: a dev server, an end-to-end run, a test run, a build or an install. Up to the count's number of sessions each hold a slot while they run one (one on a small machine); the others wait their turn in one queue instead of starting theirs alongside. Off by default.

| Path | Owns |
|---|---|
| `src/core/slot-config.ts` | What counts as heavy and whether the slot is on: `<data>/slot/config.json`, the default patterns, matching a shell line (read as the shell reads it: `shell-line.ts`; wrapper scripts given by path: `wrapper-script.ts`, both in `src/shared/`, which the never-run list reads with too) |
| `src/shared/command-forms.ts` | One command in its plain forms, those the patterns name: through package managers, runtimes, docker, cargo, make |
| `src/shared/shell-variables.ts` | The variables and loops of a line: what `$f` stands for |
| `src/core/repo-scripts.ts` | What a package script or a shell script of the repository runs, read from its file |
| `src/core/heavy-tests.ts` | The test files and scripts a repository says are heavy (`.vitrine/heavy-tests.txt`): finding the list, whether a command runs one |
| `src/core/slot.ts` | The coordinator: the state file and its upgrade, grant and refuse, the queue, release, keep, the reaper, what a hold recorded and stopping it |
| `src/core/slot-wait.ts` | How `vitrine slot acquire` waits: its loop |
| `src/core/rest.ts` | How a command waits between two looks: a rest that a wake from hibernation does not stretch |
| `src/core/slot-count.ts` | How many at once: the automatic rule, reading what the machine has (sysctl, sysfs), the count's words |
| `src/core/slot-view.ts` | The state as the page and `vitrine slot status` show it, each session under the name Vitrine knows |
| `src/cli/slot-hook.ts` | `vitrine hook pre-tool` and `vitrine hook session-end`; `src/cli/main.ts` loads only this module for them |
| `src/cli/slot.ts` | `vitrine slot status, queue, acquire, release, keep, unkeep, count, on, off` |
| `src/server/slot-routes.ts` | The routes for the Sessions page, the reaper on a timer, the change signal |
| `web/src/lib/slot.ts`, `features/terminal/slot-*.tsx`, `features/settings/slot-section.tsx` | The rail's mark (shown while one is held or waited for, else reached from its More), the rows' marks, the panel, the count's control (`slot-count.tsx`), the Settings group |

## Turning it on

Settings, Heavy commands, "Coordinate heavy commands" (or `vitrine slot on`), then `vitrine hooks install`: with the setting on, it adds two command hooks to Claude Code's `settings.json` beside Vitrine's other hooks, `PreToolUse` on `Bash` and `Monitor` (`vitrine hook pre-tool`) and `SessionEnd` (`vitrine hook session-end`). While the question tool is on, the same `PreToolUse` group's matcher is `Bash|Monitor|AskUserQuestion` ([questions.md](questions.md)). With the setting off, `vitrine hooks install` takes them out, but for `PreToolUse` on them while the never-run list has a line; `vitrine hooks remove` takes out every Vitrine hook. `install.sh` runs `vitrine hooks install`, so it follows the setting too. `vitrine doctor` says whether the slot is on and whether its hooks are installed. The hooks do nothing while the setting is off, so turning it off takes effect at once. The installed instructions block has one line about the slot only while it is on; switching it (on the page or with `vitrine slot on|off`) writes a block already in `~/.claude/CLAUDE.md` again at once (`src/hooks/follow-settings.ts`).

## How many at once

`count` in `<data>/slot/config.json`: `"auto"` (the default) or a whole number from 1 to 8. `vitrine slot count` shows it and how it was worked out, `vitrine slot count 2` or `vitrine slot count auto` sets it; so do "At once" on the slot's panel and "Heavy commands at once" in Settings, Heavy commands, both a select between automatic (with what it gives on this machine) and 1 to 8, with what a higher number risks. The helper does not change it: the slot's configuration is not in the settings registry, so none of its tools reach it. A count that is missing or bad in the file reads as automatic.

Automatic is **one slot per 16 GB of memory and per 4 performance cores, whichever gives fewer, at least 1 and at most 4.** It is worked out from what the machine has in total, never from its load of the moment, so it does not move from one minute to the next:

- memory as sold: what the system reports (`os.totalmem()`), rounded up to an even number of GB, since Linux keeps a little for itself (a 32 GB machine reports about 31.3);
- performance cores: on macOS `hw.perflevel0.physicalcpu` (every core, `hw.physicalcpu`, on an Intel Mac); on Linux the physical cores of `/sys/devices/system/cpu` (the processors sharing `core_cpus_list` are one core) that the kernel does not mark as efficiency cores (listed in `/sys/devices/cpu_atom/cpus` on Intel's hybrid processors, or of lower `cpu_capacity` on ARM); elsewhere every processor (`os.availableParallelism()`).

The machine is measured once (one `sysctl` through `runCommand` on macOS, found by `systemCommand` in `src/core/run.ts` because the PATH launchd gives the server has no `/usr/sbin`; a few small files on Linux) and kept in the state's `meta` table: by the first heavy command's hook, again each time the server starts, and by `vitrine slot status` and `vitrine slot count`. Until something has measured it, automatic gives one. `VITRINE_SLOT_MACHINE=<GB>,<performance cores>,<efficiency cores>` stands for the machine in tests.

| Memory | Performance cores | By memory | By cores | Slots |
|---|---|---|---|---|
| 8 GB | 4 | 0 | 1 | 1 |
| 16 GB | 4 | 1 | 1 | 1 |
| 16 GB | 8 | 1 | 2 | 1 |
| 32 GB | 8 | 2 | 2 | 2 |
| 32 GB | 12 | 2 | 3 | 2 |
| 64 GB | 12 | 4 | 3 | 3 |
| 64 GB | 16 | 4 | 4 | 4 |
| 128 GB | 12 | 8 | 3 | 3 |
| 128 GB | 16 or more | 8 | 4 or more | 4 |

What the numbers rest on: one run of each kind of heavy command of this repository, once each and one at a time, its whole process tree sampled with `ps` every half second and timed with `/usr/bin/time -l`, on a 16 GB laptop with 4 performance cores:

| Run | Time | Peak memory of the process tree | Cores busy at the peak (over 1 s) | On average |
|---|---|---|---|---|
| A build (`bun run build:web`) | 8 s | 1.5 GB (its largest process 1.8 GB) | 2.5 | 1.9 |
| A test file (`tests/slot-cli.test.ts`, which starts the command as child processes) | 5 s | 0.4 GB | 0.6 | 1.8 |
| An end-to-end spec (`tests/e2e/slot.e2e.ts` with its server and Chromium) | 5 s | 1.2 GB | 1.2 | 1.0 |

Before any of them ran, the system, a browser and a few Claude Code sessions already kept 12 GB of the 16 in use (active, wired and compressed pages in `vm_stat`) and the swap was nearly full. One heavy run fits in what is left; two at once, up to 3.6 GB more, push the machine into swap, which is how such a laptop gets brought down. Hence a slot per 16 GB: the first 16 GB carry the base load and one heavy run, and a larger machine is given one more slot per further 16 GB, which also holds the heavier runs of a larger project. Hence a slot per 4 performance cores: a build keeps 2 to 2.5 cores busy at its peak, and the sessions themselves and the browser need the rest. Efficiency cores are not counted: they are the slower ones, and they keep the rest of the machine responsive while the performance cores are busy. The ceiling of 4 keeps the automatic count conservative on the largest machines; a number set by hand goes to 8.

Lowering the count stops nobody: the holds there are run on and end by their own rules, and no hold is granted until fewer sessions hold one than the count. Raising it lets the sessions waiting in `vitrine slot acquire` take the new slots within 2 s.

The count has no guard on memory pressure (what holds a new slot while the machine is critical is [Under load](#under-load), which goes by the load and takes memory's word only as a further reason). macOS has a pressure level of its own (`kern.memorystatus_vm_pressure_level`), but it reads "normal" well past the point that matters: in the measurements above it stayed at 1 with 12 of 16 GB in use and the swap almost full. Linux has no level at all: pressure stall information (`/proc/pressure/memory`) is a share of time lost waiting for memory, the threshold would be a guess, and some kernels and containers do not have it. A guard that holds on one system and guesses on the other is left out; the count, from the machine's totals, is the guard.

## What counts as heavy

`<data>/slot/config.json`, edited on the Settings page or by hand:

```json
{
  "enabled": true,
  "count": "auto",
  "kinds": {
    "server": { "on": true, "patterns": null },
    "build": { "on": true, "patterns": ["^make( |$)", "^(npm|pnpm) run build( |$)"] }
  },
  "limits": { "capMinutes": 180, "idleServerMinutes": 15, "idleEmptyMinutes": 5, "keepMinutes": 120 }
}
```

Six kinds: dev servers, end-to-end runs, test runs, builds, installs, deploys. A project's own scripts count by their common names, wherever they live: an install script (`install.sh`, `setup.sh`, `bootstrap.sh`, `script/bootstrap`, `script/setup`, `make install`) is an install, a deploy script (`./deploy`, `deploy.sh`, `npm run deploy`, `make deploy`, `ansible-playbook`) a deploy, a build script (`desktop/build`, `build.sh`) a build. `patterns: null` means the defaults in `slot-config.ts` (common Node, Python, Ruby, Rust, Go, Swift, JVM and Docker commands), so a newer release's defaults reach a kind the owner never edited. Each pattern is a regular expression tested against each simple command of the shell line, after:

- the line is read as the shell reads it (`shell-line.ts`) into simple commands, split at `&&`, `||`, `;`, `|`, `&`, newlines and parentheses outside quotes; quotes are taken off each word, redirections (`> log`, `2>&1`) and comments are left out, and a command inside `$(...)` or backticks is a simple command of its own wherever it stands;
- only the word in a command's place is a program. A script named anywhere else is data: as another program's argument (`grep -n launchctl install.sh`, `sed -n 1,40p install.sh`, `wc -l install.sh`, `cp`, `shellcheck`, an editor), inside single quotes, or inside double quotes but for their `$(...)` and backticks; quoted text with a space in it is one word no pattern matches (`echo "npm run build"` is light), one quoted word is read as the word (`"$S/run-locked"`);
- a here-document is the input of its command. With a quoted delimiter (`<<'EOF'`, `<<"EOF"`, `<<\EOF`) the shell expands nothing in it, so nothing in it is a command, even text that names a script in backticks or in a `sh -c` example; with an unquoted one only its `$(...)` and backticks run (`cat <<EOF` with `` `./install.sh` `` in it runs the script). Fed to a shell (`sh <<EOF`, `bash -s <<'EOF'`, `bash <<< "..."`), a here-document or here-string is that shell's script and is read as a line of its own;
- a shell's `-c` text is read as a line of its own, wherever the shell stands in the command (`find . -exec sh -c '...' \;`), but not past an `ssh`; so are `eval`'s words. A shell given `-n` checks the syntax and runs nothing (`sh -n install.sh`, `bash -n -c '...'` are light). A shell's script is the command after it (`bash ./setup.sh --yes` is `setup.sh --yes`). A line given as one word to a program that has a shell run it is read too: `tmux send-keys -t 1 'npm ci' Enter`, `watch 'npm run build'`, `flock x.lock -c './deploy'`, `env -S 'A=1 npm ci'` (`textsOf`). So is what `find -exec` starts. Reserved words before a command (`if`, `then`, `do`, `{`, `!`, `function name`) are dropped;
- variables the line sets itself (`S=/opt/locks;`, `export S=/opt/locks &&`) are put in where a later command uses them (`$S`, `${S}`), as the shell would expand them; a variable that stands alone is several words when its value is (`CMD="bun run build"; $CMD`), and so is an array's. A loop's variable takes each of its words in turn: `for f in a b; do bun test tests/$f.test.ts; done` is read once for each file. `$HOME` and `$PWD` are known;
- leading `VAR=value` words, wrappers by name or by path (`nohup`, `time`, `env`, `/usr/bin/env`, `nice`, `caffeinate`, `xargs`, `npx`, `bunx`, `sudo`, `timeout 600`, `flock FILE`, `stdbuf`, `xcrun`, `uv run`, `bundle exec`, `mise exec --`, `vitrine vault run <login> --` ...) and their options with those options' values (`env -u NAME`, `timeout -s KILL`, `nice -n 10`, `xargs -I {}`) are dropped, the program's folder is dropped (`./node_modules/.bin/vite` is `vite`), and `--prefix DIR`, `-C DIR`, `--cwd DIR`, `--filter X` are taken out;
- a program that takes options before what it does, or runs another, is also read in its plain form (`command-forms.ts`): `npm --silent run build` and `yarn workspace web build` are a build, `docker compose -f x.yml up` is `docker compose up`, `cargo +nightly build` is `cargo build`, `./gradlew :app:assembleDebug` is `gradlew assembleDebug`; `bun run playwright test`, `pnpm exec playwright test`, `bun x`, `node node_modules/vite/bin/vite.js build` and `python3 -m pytest` are the program they start;
- a program given by a path outside the operating system's own folders (`/bin`, `/usr/bin`, `/sbin`, `/usr/sbin`) may be a wrapper script (a lock, a pinned runtime), in `/usr/local/bin` and `/opt/homebrew/bin` too: the patterns see the command as it stands and then what follows it, past the script's own options and, where one may take a value, past that word too, so `/opt/tools/with-lock npm ci` and `/opt/tools/with-lock --name web npm ci` are `npm ci`. A program whose name ends in a runtime after a separator is that runtime (`scripts/pinned-bun run build` is `bun run build`; bun, node, npm, pnpm, yarn, deno, python, cargo, go), and what it runs decides as it would without the wrapper (`wrapper-script.ts`, shared with the browser-use rule). A wrapper never changes how a command is counted: `scripts/pinned-bun test tests/x.test.ts` is light as `bun test tests/x.test.ts` is (one unit test file), `scripts/pinned-bun run build` heavy as `bun run build` is;
- a program taken from a variable the line does not set (`$LOCK`, `$S/one-at-a-time`, set earlier in the shell) cannot be known, so each run of words after it is tested as a command of its own: `$S/one-at-a-time bun run build:web` is a build, `"$LOCK" --wait 30 npm run dev` a dev server, `$EDITOR notes.md` light. When only its folder is unknown its name counts too (`$(pwd)/node_modules/.bin/vite build` is a build). The hook sees only the command's text; this is what it does where the text alone cannot say;
- a line that cannot be read to its end (lines in lines past 4, or more to read than `Room` in `shell-line.ts` allows) counts for what was read of it;
- a command asking for `--help` or `--version` is light, and so is one that only asks: `xcodebuild -version` and `-list`, `playwright test --list`, `make -n`, `command -v make`;
- a command that only lists tests is light, by its runner's own option (`onlyLists` in `heavy-tests.ts`): `pytest --collect-only`, `jest --listTests`, `vitest list`, `mocha --dry-run`, `go test -list`, `gradle test --dry-run`, and the same option handed to a package script (`npm test -- --listTests`). `bun test`, `node --test` and `cypress run` have no such option. `cargo test -- --list` and `swift test list` compile the project first, so they stay heavy.

In short: every command of a chain is checked through its leading wrappers, so `cd web && nice -n 10 /opt/locks/one-at-a-time bun run build:web` is a build, and a heavy command only named (`echo bun run build`, `git log --grep "bun test"`) is not.

### A repository's own scripts

`npm run check` says nothing of what it starts, so the hook reads it (`repo-scripts.ts`):

- **a package script** (`npm run check`, `yarn check`, with its `pre` and `post` script): its text in the nearest `package.json` above the folder the command runs in, with the command's own arguments after it, read as a line of its own;
- **a shell script given by its path or to a shell** (`scripts/all.sh`, `sh scripts/all`): its file, when its first line names a shell or it ends in `.sh`. What a `case` on its arguments chooses is left out, since a command in one branch says nothing of the others. A script that hands its arguments on (`exec "$@"`) is decided by them, as any wrapper is.

Both hold for scripts in scripts, four deep and 12 files at most. A script over 32 kB and one in another language are not read: list those as heavy, below. A script's common name counts without reading it (`./deploy`, `npm run build`).

What the hook cannot see: a command typed into a container or another machine (`docker exec`, `ssh`), a process that a program in another language starts, a script sourced into the shell. `VITRINE_SLOT=heavy` marks such a call.

### A repository's own heavy tests

A test runner's command names a file and not what the file starts, so its text cannot tell a unit test from one that starts servers. A repository can say so itself in `.vitrine/heavy-tests.txt`, at its root: one path from there a line, `#` for a comment. A command that runs a listed file is then a test run (`src/core/heavy-tests.ts`):

- the runners read are the package managers' and runtimes' `test` (`bun test`, `npm test`, `node --test`), `vitest`, `jest`, `mocha` and `pytest`, through the same wrappers and nested shells as any command;
- a listed script that is no test counts when it is run: by its path, or by a runtime (`bun scripts/seed.ts`, `"$ROOT/scripts/load"`);
- a test run counts when it names a listed file, when a folder, a filter or a glob of it takes one in (`bun test tests`, `bun test gate`, `tests/link-*.test.ts`), or when it names none and a listed file is below the folder it runs in. A name that cannot be known (`while read f; do bun test "$f"`, `bun test $(git diff --name-only)`) is taken for any of them;
- the list is looked for from the folder the command runs in, followed through the line's own `cd`, `--cwd` and `--prefix`, up to the repository's root. For a folder the line does not say (`cd "$X"`) it is looked for from the one before; for a file named by its whole path, from that file's folder too;
- it holds for the kind `tests`: with that kind off, no list is read. It holds paths and no patterns, so a repository can have a command wait for the slot and nothing else. A list over 256 kB is not read.

Reading a command costs 0.02 to 0.3 ms, most of it the files it has to look at; one that names no script and runs no tests reads none.

Vitrine's own list is written from its test files ([testing.md](testing.md#heavy-test-files)).

### One call

`VITRINE_SLOT=light <command>` makes one call light (a false match); `VITRINE_SLOT=heavy <command>` makes one call heavy. A file that is missing or not JSON reads as the defaults with the slot off; a bad field falls back to its default, so a hand edit gone wrong never blocks a command. A pattern that does not compile is skipped. The Settings page refuses it with the reason.

## The state and concurrency

`<data>/slot/slot.db`, a SQLite file of its own (WAL, 5 s busy timeout), not the store: the hook, the command and the server use it with or without a server running, and it never needs a store migration. Its tables: `holds` (one row per slot held, keyed by the slot's number from 1, one per session: who, since when, kept until, the command that took it), `hold_runs` (each hold's heavy commands, by slot, and the process groups found for them), `waiters` (the queue, in id order, each with when it last asked), `events` (the last day: granted, refused, waiting, dropped, released, reaped, kept, unkept), `notices` (a note for a session whose hold the reaper ended, told once on its next request), `meta` (when the reaper last ran, what the machine has, the time somebody looked at the queue).

Every change is one `BEGIN IMMEDIATE` transaction, which takes SQLite's write lock before reading, so two processes never both count a slot free and both take it, and the lock goes with a process that dies. A grant takes the lowest slot number not held. A file that is not a database is moved aside (`slot.db.corrupt-<time>`, said in `<data>/hooks/errors.log`) and started afresh. Reading the state through the server never creates the file.

### Its versions, and an older build on a newer file

The file's version is its `PRAGMA user_version`. Version 1 held one hold: `hold` (one row, `id = 1`) and `runs`. Version 2 is the one above. Opening a file older than the build's version upgrades it in place, in the transaction that also checks the version again, so two processes opening it at once upgrade it once: the one hold of version 1 becomes slot 1's, its runs with it (their ids kept), so a hold running through a deploy carries on, keeps its recorded processes and is still stopped by its release. A missing file is made as version 1 and upgraded at once, so every file takes the same path. Version 3 adds `waiters.seen`, when a waiter last asked; an older build leaves it empty, and its waiters are dropped only when their process ends, since that build never queues again one that was dropped.

Under the old names, version 2 keeps `hold` and `runs` as views of slot 1, with `INSTEAD OF` triggers that send their writes to slot 1's rows. A build of version 1 (a hook still running the previous binary for a moment during a deploy, or a build rolled back to) opens the file without touching its schema, since its version is past 1, and then works on slot 1 as if it were the only slot:

- it sees the hold in slot 1, or the slot free when slot 1 is; it never sees slots 2 and up, and leaves them, their runs and their holders alone, also when it frees slot 1 (its `DELETE FROM runs` deletes slot 1's runs only);
- a session that holds slot 1 goes on through it; another session is refused while slot 1 is held, even if a higher slot is free, and gets slot 1 when it is free and nobody waits ahead (the queue is the same table); with a count of 1 this is exactly what the new build does;
- a session that holds a higher slot is refused by it while slot 1 is held by another session: `vitrine slot acquire`, which the refusal asks for, returns at once from the new build, which knows the session holds a slot. Given slot 1 while it holds another, the session moves to slot 1 with its runs: a session never holds two;
- it counts no further slots, so with a count above 1 it may grant slot 1 while the count is already reached only after the count was lowered below what holds; the new build then grants nothing until fewer hold.

An older server reads the same views: its page shows slot 1's hold, and a change it saves to the configuration drops `count`, which then reads as automatic.

## Who

A holder or waiter is a Claude Code session, and a session holds at most one slot: its id is the hook's `session_id`, or `$CLAUDE_CODE_SESSION_ID` (`--session` for `vitrine slot`). Subagents run under their session's id, so they share its hold; only the session releases it. Typed in a plain terminal, `vitrine slot acquire` holds for `manual-<pid of the shell>`, and the shell's end ends that hold. The session's claude process is found in Claude Code's live session files (`<claude>/sessions/<pid>.json`); its end ends the hold. Messages call a session by Claude's name for it, else its folder; the page and `vitrine slot status` use the name Vitrine knows: its hosted session's title, its name in the store, else that.

## The hook

Before anything of the slot's, and with the slot off too, the same hook asks the guard of long-living sessions ([long-living.md](long-living.md#the-guard)), for which an install also writes it on Bash and Monitor.

`vitrine hook pre-tool` reads the event on stdin (Claude Code's PreToolUse input: `session_id`, `cwd`, `tool_name`, `tool_input.command`, `agent_id` for a subagent) and always exits 0:

- first, whether the slot is on or not, a command on the never-run list is refused ([chat.md](chat.md), "The never-run list");
- neither Bash nor Monitor, an empty command, the slot off, or a light command: no output, no state touched (two small files, a match and, for a test run, the repository's list, nothing else);
- heavy, and this session holds a slot: recorded on its hold, no output, the command runs;
- heavy, and more slots are free than sessions wait ahead of this one: granted. Output `{"hookSpecificOutput": {"hookEventName": "PreToolUse", "additionalContext": "..."}}`, no `permissionDecision`, so Claude Code's own permission rules still apply; the context says to release as soon as the work is done, to start a dev server with `run_in_background: true`, the reaper's limits, keep and unkeep, and that subagents never release;
- heavy otherwise (every slot held by other sessions, or the free ones go to sessions waiting ahead): `"permissionDecision": "deny"` with a `permissionDecisionReason` that Claude reads: how many slots there are ("this machine's one heavy slot", "one of this machine's 3 heavy slots"), who holds each and for how long, the session's place in the queue ("would be 3rd"), and what to do: run `vitrine slot acquire` with `run_in_background: true`, carry on with light work, rerun the command once that exits, never skip it or start it another way, `VITRINE_SLOT=light` only for a false match. With a count of 1 the words are the one slot's, as before.

Before answering it runs a pass of the reaper when one is due and another session holds a slot, so a hold that ended while no server ran is not kept. With the count automatic and the machine never measured, it measures it first (once: then it is kept). It starts nothing. Anything that goes wrong (a state folder it cannot open, a lock held past 5 s) goes to `<data>/hooks/errors.log` and the command runs: the hook stands before every command of every session, so a broken file must not stop all work. `vitrine hook session-end` frees the ending session's hold unless kept (not on `/clear`), stopping what it recorded, and drops its waiters.

Time, measured on the built binary on a laptop: about 26 ms for the process to start and read its input, 28 ms for a light command, 33 to 36 ms for a heavy one (granted, recorded or refused). `main.ts` loads only `slot-hook.ts` for the hook; the whole command takes 36 ms to start.

## Acquire and the queue

`vitrine slot acquire` adds a waiter (its own pid), then tries every 2 s: its session holds a slot already (done), more slots free than sessions waiting ahead of it (granted, done), or waiting (a line a minute says on whom). It exits 0 once its session holds a slot; `--no-wait` exits 3 when none is free for it now. A waiter whose process ended is dropped; Ctrl-C or SIGTERM takes it out of the queue within a quarter of a second. Waiters are served in the order they came, one per freed slot: each try counts the holds in its own transaction, so when one slot comes free exactly one waiter gets it, whichever tries first; the hook does not jump the queue.

### A waiter that stopped asking

A process can live and ask no more, and the slot would then stay free for nobody. So each try notes when it was (`waiters.seen`), and every look at the queue (a try of another waiter, the hook, `vitrine slot status`, a pass of the server) drops a waiter that did not ask for 30 s (`SILENT_MS`). It is an event of the history (`dropped`), and `vitrine slot status` says it for an hour, "dropped: api (session 1a2b3c4d), stopped asking 5m ago", until that session waits or holds again. A dropped waiter that asks after all queues again, at the end.

The 30 s are counted in watched time (`#watched`, kept in `meta`): it runs while somebody looks at the queue, one look adding 10 s at most, and stands still while nobody does. After a night's sleep of the computer every waiter's last try is hours old; counted by the clock, the first to ask would drop all the others. This way each is heard again within seconds and keeps its place.

### Waiting through a sleep

The loop is `waitTurn` in `src/core/slot-wait.ts`. Between two tries it waits with `rest`, never with `Bun.sleep` or a timer. As a Mac wakes from hibernation (not from an ordinary sleep) its clocks read, for a moment, the time the image was written; Bun works out how long to wait for its next timer from that reading, so a timer of 2 s pending then was seen waiting for 10 hours (the timeout of its `kevent64`). Anything else that happens on the event loop would end that wait, and a command that only waits has nothing else. `rest` blocks in the system's own relative wait, 250 ms at a time, and gives the event loop a turn in between, so that signals are heard. It is in `src/core/rest.ts`, and every loop of a command that does nothing but wait uses it: `vitrine session wait`, `session new --wait`, `session move`, `session daemon stop`, `mail code --wait`, `doctor --server`, the one that compacts a session, and what releases or reaps a hold while it waits for the processes it stopped (`commandDeps`; the server has `systemDeps`). `tests/rest.test.ts` refuses a `Bun.sleep` in `src/cli/` and `src/hooks/`, a single pause aside. The server and the session daemon keep Bun's timers: their event loop has other events, each of which ends a late one.

A try more than 60 s after the one before means the computer slept: the waiter says so and asks at once.

## Under load

While this machine is critical ([machine.md](machine.md#its-load)) no session is given a slot it does not hold, though one may be free: the hook refuses with the load as the reason, and `acquire` keeps its place in the queue and gets the slot once the machine has room (`gate` of `SlotDeps`, [scheduling.md](scheduling.md#held-while-the-machine-is-under-load)). A session that holds one goes on. A person's own shell is not held.

While it is strained or critical the hook's answer, granted or refused, ends with the state and what to do: "The machine is strained (load 14): run one test file, wait before starting agents." `vitrine slot status` ends with the state and its numbers. Both read the small file the server writes; with no server running, or a file older than a minute, nothing is said and nothing is held.

## Release, and what a hold stops

`vitrine slot release` frees this session's slot (`--session <id>`: that session's; `--force`: every hold, whoever holds it; Release on the page: the hold it is under) and stops what was recorded for that hold. Nothing else is ever stopped, and nothing is matched by name:

- When the hook lets a heavy command through, it records the command's text. The shell Claude Code then starts for it is a child of the session's claude process, leads a process group of its own and holds the command in its command line (`eval '<command>'`). The next pass of the reaper, or the release, finds that shell in one `ps` and records its group, with the pid and start time of each process in it. The text is compared as ps prints it (`holdsCommand`): under `LC_ALL=C` macOS writes a line's end as `\012` and a letter past ASCII as `M-C`, Linux one character for each such byte, so a command of several lines stands there in other characters than it was written in.
- While the session's claude process is not known (no live file names it), nothing says whose a shell is: one that runs the command keeps the hold, and is not recorded or stopped.
- A recorded group is stopped (SIGTERM to the group, SIGKILL after 3 s) only while a process recorded in it is alive with the same start time: while one lives, the group id cannot have been reused.
- A command run in the foreground that leaves a server behind with `nohup ... &` loses its shell before any pass can find it: nothing is recorded, and a release stops nothing of it. Hence the advice to start dev servers with `run_in_background: true`, which keeps the shell.

## The reaper

Each hold by its own rules: a hold that is not kept ends when it reached the cap (180 min), when its session's claude process is gone, when its dev server used no CPU (under 1 % of a core between passes) for 15 minutes, or when nothing recorded ran for 5 minutes. Each heavy command the holder starts begins the 5 minutes again, and so does the pass that finds the last one ended: it may have ended just before, however long nobody looked. So a session that runs one file after another keeps its hold. Ending it stops what it recorded and leaves a note for the session; the other holds go on. The server runs a pass every 30 s while the slot is on or held; `vitrine slot status` runs one every time, and the hook and `acquire` run one when the last is 30 s old, so a slot never stays held because no server runs. `vitrine slot keep [minutes|forever]` (default 120 minutes) pauses the reaper and the cap for this session's hold (or the only hold there is; `--session <id>` names another); `unkeep` resumes them.

## On the page

The Sessions page's bar shows the slot (hidden while it is off and free): over an open session its icon and count alone ("1/2", `slotCount`), the rest in its name and tooltip; with none open in words: free, held by whom, or kept, with how many wait; with a count above 1, "2 of 3 held" and each holder in its label. A row's details (its tooltip) say that its session holds one, or waits and in what place. The indicator opens a panel: the holder, or with several slots each slot in turn, held or free; for a hold its session, how long, what it took the slot for, its command, what is recorded, Release (asked once more in place: it stops processes), Keep for 2 or 4 hours or until released, or Unkeep, each sent with the hold's session; the queue in order; "At once", the count's control, with how it came about, what a higher number risks and, when more hold than the count, that nobody is stopped; the last day's history; the reaper's limits. With a count of 1 it reads as it always did. The panel is a chunk of its own. The routes are on the terminal bridge (`/api/hosted-sessions/slot`), behind its checks, since a release stops processes; one without a session acts on the first hold, as an older page asks. The configuration, the count with it, is `/api/slot/config`. The server tells the pages when the hook or the command changed what they show (a signature of the hold, the queue and the last event, read every second while a browser listens, and once as the server starts, so a change before any page asked is one too; the hold that first makes the state file counts too), as a change of the slot alone (`only: ["slot"]` on the change event, with `sessions: null` for a page older than that field); the page then asks for the slot again and nothing else (`slot` in `web/src/lib/live.ts`), and an unchanged answer comes back as 304 with no body. What bounds the delay: the second between reads (0 to 1 s), the change event's 200 ms burst, the slot's answer (a few ms of its own) and a render, about 1.4 s at most on a quiet server. On a busy one the answer waits behind whatever the server is doing: requests are served one after another, and the board or the hosted sessions' list can take seconds there (measured on an install with many sessions at work: the board 1.9 s, the hosted sessions up to 7.6 s, the slot's answer 4.5 to 5.3 s while they ran). A slot's change once made the page ask every answer it shows again at once, so the slot's answer queued behind the board's it had itself asked for (seen as 2.3 to 2.6 s); it asks the slot alone now. Only the Sessions page shows the holds (the bar, the panel, the rows' marks); Settings shows the configuration.
