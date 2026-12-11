# Hosted sessions

A hosted session is a Claude Code session that Vitrine runs itself, in a terminal owned by the session daemon. The terminal outlives the browser and the web server. The README's "Sessions in terminals" describes them for users, with the commands, limits and notifications.

| Part | Code | Owns |
|---|---|---|
| Record | `src/core/hosted.ts`, table `hosted_sessions` | What must outlive the daemon: folder, title, the Claude session to resume, state, order, how it was made and how it last ended. With no daemon running, `vitrine session list`, `rename`, `rm` and `import-herdr` work on the records alone |
| Daemon | `src/daemon/daemon.ts` | The processes and screens; the socket; status from Claude Code's live session files; notifications (`notify.ts`); saved screens in `<data>/terminals/screens/<id>.screen` |
| Terminal | `src/daemon/terminal.ts` | A PTY from `Bun.spawn`'s `terminal` option, a headless xterm.js with its scrollback, the viewers, the size policy and the flood limits |
| Launch | `src/daemon/launch.ts`, `shell-env.ts` | `claude` started straight, with the environment the owner's login shell builds (read without a terminal), so it has the terminal's own pid and the same PATH as a terminal window; the login shell on the terminal as before when that cannot be had; `$VITRINE_TERMINAL` and a stable `SSH_AUTH_SOCK` link. See "How a terminal starts" |
| Commands | `src/cli/session.ts` | `vitrine session list`, `new`, `attach`, `prompt`, `keys`, `wait`, `read`, `stop`, `wake`, `archive`, `unarchive`, `rename`, `rm`, `import-herdr`, `daemon` |
| Life cycle | `src/core/lifecycle.ts`, `src/server/lifecycle.ts`, `src/daemon/archive.ts`, `wake-queue.ts`, `restart.ts` | Sleep when long idle, archive, wake on open, the resume after a forced restart. See "Life cycle" |
| Bridge | `src/server/terminals.ts` | REST under `/api/hosted-sessions` and one WebSocket per open terminal, relayed to the socket |
| Board facts | `src/core/hosted-rows.ts` | What the server adds to each record as it answers: project, Claude's title, tickets, pull request, `activeAt`, `liveElsewhere` and `liveWhere` (where it runs, from `src/core/where-running.ts`). Read-only |
| Pages | `web/src/features/terminal/`, logic in `web/src/lib/` | The Sessions page, the terminal view, the New session and herdr dialogs, browser notifications |

## States

`state` is `running`, `exited` or `sleeping` (`HostedState` in `src/shared/types.ts`). `exitReason` says how the last process ended: `stopped`, `exited` (code 0), `crashed` (another code or a signal) or `untrusted` (Claude Code ended at its folder trust dialog).

| From | Event | To |
|---|---|---|
| (none) | `create` | `running` |
| `running` | Claude exits, or `stop` | `exited` |
| `running` | the daemon stops (a restart, a reboot) | `sleeping` |
| `running` | the idle rule, archiving (`stop`, then the record says why) | `sleeping`, with `sleptWhy` |
| `sleeping` | `wake`, `queueWake`, `prompt`, an open, the resume after a forced restart | `running`, with `claude --resume <id>` (a new claude when no id is known) |
| `exited` | `wake`, `queueWake`, `prompt`, an open | `running`, the same way |
| `sleeping` | `stop` | `exited` |
| any | `remove` (stops it first) | gone |

- `exited` and `sleeping` are one state for a person: Sleeping, with why (see "Life cycle").
- When the daemon starts, rows still marked `running` become `sleeping`; after a forced stop a few resume by themselves (rule C below).
- A session whose Claude session id runs in another process (a terminal window, tmux, herdr, an editor's terminal) is never woken; the daemon answers 409. Two processes on one session would corrupt it. The pages call that state Running elsewhere and say where (next section).

## Running elsewhere

A record that does not run here while Claude Code's live file names a process that runs for its Claude session is `liveElsewhere`. Where that process runs comes from `src/core/where-running.ts`, never from where the record came from:

- **What is read.** Claude Code's live file gives the pid and when the process started (`startedAt`); it holds no hint of its terminal (`kind` and `entrypoint` say only `interactive`, `cli`). One `ps -A -o pid=,ppid=,tty=,comm=` gives every process's parent, terminal device and program, through `runCommand` with a 2 s deadline. Nothing reads another process's environment.
- **The place.** Walking up from the Claude process, the nearest program a small general table knows names it: a terminal app (iTerm2, Terminal, WezTerm, kitty, GNOME Terminal and the like), a multiplexer (tmux, screen, Zellij, herdr), an editor's terminal (VS Code, Cursor, Zed, JetBrains IDEs, Neovim) or an SSH login. A program is known by its outermost app bundle on macOS, else its executable's name; a path is never shown. The next known program up the chain is what it runs inside ("in Neovim inside WezTerm"). A multiplexer's server runs detached, so what it runs inside is the one place all its clients run in, when one server runs and they agree. With no known program, the app at the top of the chain is named by its own name; with none and no terminal, it runs in the background.
- **When.** The web server reads every live session's process when Claude Code's live files change (`watchChanges` in `serve.ts`) and tells the pages once read. It keeps each by pid and start while the process lives. A list only reads what is kept (`whereOf`); a process not read yet is read in the background (`whereSoon`), so a slow or failing `ps` never holds a request, and after a failure no new read starts for 30 s from a list. Commands and the herdr import's plan, which wait anyway, wait for the read (`whereNow`).
- **Where it goes.** `liveWhere` on `HostedSession`, on a Resume tab session held as running, on a herdr import row with `live`, and on `SessionResponse` for the board's session page; `vitrine session list` (and `--json`), `import-herdr` and the helper's session answers say it in words (`whereLine`). The pages say it through `web/src/lib/where-running.ts`.
- **The words.** "Running elsewhere" alone when nothing was read. The row: "Running elsewhere: in kitty" (or "Running elsewhere: close it there first" when no place is known); the row's tooltip, the terminal's bar or card and the session's page: "Running elsewhere: in tmux inside iTerm2, since 10:02 (pid 4711, ttys003)", then to close it there first. herdr is named only when herdr holds the process now; a record imported from herdr says "Imported from herdr" apart, in its terminal's card.
- **Tests.** `VITRINE_PS_BIN` points `ps` at a fake (`tests/session-cli.test.ts`, the e2e server's `fake-ps`, which prints the table a spec writes to `ps-table` in its folder, else fails).
- The Claude session id comes from Vitrine's SessionStart hook (`reportHostedSession`). It is believed only when the hook's claude is the terminal's own process or its child and Claude's live file for that process names the same session, so a `claude -p` that a tool call runs inside the session never takes the record over. The daemon also reads it from the live file of the terminal's process, which covers `/clear`.
- Claude's status (`busy`, `waiting`, `idle`) comes from its live session file, never from the screen. `vitrine session wait` and `prompt --wait` follow it.
- Before Claude has a status, `dialog` says what waits on the owner: `trust` (Claude Code's folder trust dialog) or `shell` (the login shell, started on the terminal, shows something that waits, `dialogText` its last line). Both count as needing the owner. Older daemons send only `trust` and no `dialogText`.

## Life cycle

A person sees four states, one word each everywhere (`LIFECYCLE` in `web/src/lib/glossary-terminal.ts`):

| State | Means | Kept as |
|---|---|---|
| Running | Its claude runs in a terminal | `state` `running` |
| Sleeping | Its process is closed; opening it resumes it (`claude --resume`) where it was. However it stopped: the owner, a rule, archiving, a restart, Claude exiting | `state` `sleeping` or `exited`; why and when in `sleptWhy` and `sleptAt` (a rule or archiving), else `exitReason` and `exitedAt` |
| Archived | Out of the Sessions list, the board and the counts; nothing is deleted | `archivedAt`, `archivedWhy` (`owner`, `untouched`, `gone`) on `hosted_sessions` and on the board's `sessions` row of its Claude session |
| Removed | Gone (`vitrine session rm`, Remove) | no record |

```mermaid
stateDiagram-v2
  [*] --> Running: New session (owner)
  Running --> Sleeping: Stop (owner) / idle rule B / the daemon stops (deploy, crash, reboot)
  Sleeping --> Running: open, Wake, a prompt (owner) / resume after a forced restart (rule C)
  Running --> Archived: Done (owner), put to sleep first
  Sleeping --> Archived: Done (owner) / untouched, temporary folder gone (rule D)
  Archived --> Sleeping: Bring back, Undo, unarchive (owner)
  Archived --> Running: open (owner)
  Running --> [*]: Remove (owner)
  Sleeping --> [*]: Remove (owner)
  Archived --> [*]: Remove (owner)
```

The rows say why and since when ("Slept after 6 h idle · 3h ago", "Stopped · just now", "Archived after 30 days untouched"); the terminal's bar under a sleeping session says it in full. The rules are plain functions in `src/core/lifecycle.ts` and `src/daemon/restart.ts`, tested in `tests/lifecycle.test.ts`, `tests/restart.test.ts` and `tests/wake-queue.test.ts`; the page's in `web/src/lib/lifecycle.ts`.

### A: waking on open

Opening a session that does not run wakes it: a click or Enter on its row, a link to it, or the page loaded on it, in a tab that is visible (`features/terminal/use-wake-on-open.ts`, `wakeDelay`). `j`, `k` and `w` move the choice and show the last screen only; the session the choice rests on for 1.5 s wakes (`STEP_DWELL_MS`), so passing over rows wakes none, and while rows are chosen for Done no step wakes anything. A background tab wakes nothing until it shows. Each open asks once: a session that ran when it was opened and is stopped while open stays asleep. One the owner stopped wakes on open too; Wake in the bar and the menus stays as the explicit way.

`POST /api/hosted-sessions/:id/open` brings an archived one back and calls `queueWake`, which answers at once. Every start, whoever asks (`wake`, `queueWake`, `prompt`, an attach with `wake`, rule C), goes through one queue in the daemon (`src/daemon/wake-queue.ts`): one at a time, the next 2 s after the last one ended (`VITRINE_SESSIONS_WAKE_GAP_MS`), and a wake for a session already waiting or starting joins it. A view says `wakeAhead` (how many go first, 0 while it starts) and `wakeError` when a queued wake failed; viewers hear each move, so the page shows "Waking, 2 ahead". Ten tabs a browser restores start ten sessions one after another, and only the visible tab's at all. An older daemon answers `unknown method queueWake`, and the server wakes with `wake`, at once.

Opening an archived session's page (`/s/<id>`, from a link or a search) brings it back too, with Undo in the toast; that page has no terminal to wake.

### B: sleeping when long idle

The server's sweep (`lifecycleSweep` in `src/server/lifecycle.ts`, every 10 minutes from `serve.ts`) puts a running session to sleep when both the owner's last touch and its own last output are older than `sessionSleepAfterHours` (default 6, 0 for never):

- touch: a prompt (`promptedAt`), a key typed into its terminal (`inputAt`, from the daemon, this run), opening it (`lastAttachedAt`), its start;
- output: its transcript's last entry as the board read it (`activity.ended_at`), its last status change (`sessions.status_at`).

Never while it works, while something waits on the owner (a question, a dialog, the shell, no status yet), while its input box holds unsent text (`read` answers `draft`, from `promptDraft` in `src/core/hosted.ts`), while it has background work (what the Activity panel's State knows: background tasks, monitors, subagents and scheduled prompts or wakeups, `session-state.ts`; and any child of its claude that is one of Claude Code's shell commands, from `ps`, tool servers and `caffeinate` aside), or while the owner's Keep awake is on (`keepAwake`, the bar's and the row's menu, `POST .../:id/keep-awake`). It sleeps the way the daemon ends every session when it stops (`stop`, a SIGHUP), so it resumes where it was; the record then says `sleeping`, `sleptWhy: idle`.

It lives in the server rather than the daemon: what it needs besides the daemon's view (the transcript's times, the State's background work) is the server's, it works with no page open (the server runs as a service), and a change to it takes effect with a web deploy. It does need a daemon that reports the input box: with an older one the draft is unknown and nothing sleeps. `VITRINE_LIFECYCLE_SWEEP_MS` and `VITRINE_SESSIONS_SLEEP_AFTER_MS` shorten both for tests and checks.

### C: after a forced restart

The daemon keeps `<data>/terminals/lifecycle.json`: its pid, when it was last alive (every minute and whenever a session starts, ends or starts or stops working), the sessions running then and which were in the middle of a turn, and, when it stops, how. A stop is on purpose when `<data>/terminals/stop-intent` was written in the 10 minutes before it: by `install.sh` before it restarts or removes the daemon (the Ansible role runs `install.sh`), by `vitrine session daemon --stop`, and by Ctrl+C on a daemon run by hand. Anything else is forced: a crash, a `kill`, a power loss (no stop recorded at all; it was cut off when last alive), and the machine shutting down or restarting. On macOS a shutdown reaches the daemon as launchd's SIGTERM (then SIGKILL after its exit timeout), the very signal `launchctl bootout` sends for a deploy; only the intent tells them apart. A session the owner stopped, or that rule B or archiving put to sleep, is not running when the daemon goes, so it never resumes this way.

When a daemon starts after a forced stop (`planRestart` in `src/daemon/restart.ts`), it resumes, through the wake queue, the sessions that were running then, only those cut off less than `sessionRestartWithinHours` ago (default 12, never more than 24), still hosted, not archived nor stopped since, whose prompt cache is still alive (`sessionCaches`); those cut off in the middle of a turn first, then the caches that expire soonest; at most `sessionEagerResume` (default 3, 0 for none). Everything else sleeps until opened, and after a stop on purpose nothing resumes. The daemon logs what it decided for each.

A session resumed this way has `restartResumedAt` ("Resumed after a restart" on its row and bar); one cut off mid-turn also `cutBusy` ("Interrupted while working", with Continue in the bar: `POST .../:id/continue` sends `CONTINUE_PROMPT`). `cutBusy` clears once it works again or a prompt goes in. `sessionContinueAfterRestart` (default off) sends that prompt by itself once the session is ready.

### D: archive

Done (`E`, the bar's and the row's menu, or several rows chosen with Cmd or Ctrl click, Shift click or `x`) opens a dialog (`features/terminal/done-dialog.tsx`) listing what each session leaves open, as warnings that never block (`GET .../leftovers?ids=`, `leftovers` in `src/core/lifecycle.ts`): its pull request not merged, uncommitted changes in its folder (`git status --porcelain` through `runCommand`, read-only), its open questions and action items, a prompt cache still alive, that it works now. Archive (`POST .../archive`, `archiveSessions` in `src/daemon/archive.ts`) archives the hosted record and its Claude session's board row together, puts a running one to sleep first (`sleptWhy: archived`), and deletes nothing; the toast has Undo. Bring back (`archived: false`) leaves it asleep; opening it brings it back and wakes it.

The Sessions page's Archived toggle, beside its filter field, lists the archived sessions with why and since when; search and the project filter apply. The board's Archived switch (`?hidden`) lists its archived sessions only, the search applying; its cards say Archived, and the mark says why and when (by the owner, after the days untouched, its temporary folder gone; the date, from `archivedWhy` and `archivedAt`) in a tooltip on hover and while the card has keyboard focus, and in the card link's name; an archived session's page says it on a line of its own under its facts (`web/src/lib/archived.ts`, words in `ARCHIVED` of `glossary.ts`). Its Archive (`h`) on a card is the same archive, without the dialog, with Undo. A session only on the board (a plain terminal one) archives the same, minus the stopping.

The sweep archives by itself (`autoArchive`): what nobody touched (worked in, prompted, opened) for `sessionArchiveAfterDays` (default 30, 0 for never), except what runs, is pinned or has an open question or action item for the owner (`untouched`); and a session, hosted or only on the board, that has ended (not running), has no open question or action item for the owner and whose folder was a temporary one (`throwawayFolder`) and no longer exists, on the next sweep whatever its age (`gone`, "its temporary folder is gone"; at most 200 a sweep, so a first sweep with many such rows spreads them over the next ones). The helper and classifier folder rules stay as they are.

### What needs a daemon restart

The daemon part (the wake queue and `queueWake`, `draft` in `read`, `inputAt`, `lifecycle.json` and rule C, the life-cycle fields in its answers) runs once a daemon of this build starts; `PROTOCOL` is unchanged, so `install.sh --restart-sessions` does that, and rule C applies from the restart after (the first new daemon writes the record the next one reads). Before it, the server fills the life-cycle fields in from the store (`withLifecycle`), opening wakes at once with `wake`, archive, Keep awake and the archive rules work, and rule B sleeps nothing.

## The socket protocol

`src/daemon/protocol.ts` has the frame format, the calls and the messages; the README's "The daemon's protocol" summarises them. A connection either makes calls (`hello`, `list`, `get`, `create`, `wake`, `queueWake`, `stop`, `remove`, `rename`, `reorder`, `send`, `prompt`, `read`) or attaches to one session and streams it. `hello` answers `features` (`wake-queue`, `restart-resume`, `draft`) from daemons that have them.

The daemon keeps running the build it started with until it is restarted, and a restart puts every running session to sleep. `install.sh` restarts it when the running daemon's `PROTOCOL` differs from the newly built binary's, when its unit changed, when it is not running, or when asked with `--restart-sessions`. A newer web server and newer commands therefore talk to the previous daemon most of the time:

- Add, never change. New call parameters and new `HostedSession` fields are optional. A new method is answered `unknown method` by an older daemon, and the caller must handle that answer.
- Every field the daemon sends is read as possibly absent on the server and in the web app.
- Bump `PROTOCOL` only for a change an older peer cannot survive, and only with the install owner's agreement, since the next deploy then restarts the daemon.
- `vitrine session daemon --check` prints the running daemon's protocol, the Bun it was built with (absent from daemons built before it said), pid and session counts; `vitrine doctor` says when the daemon is older than the installed binary or was built with another Bun.

Tests: `tests/session-daemon.test.ts` (the daemon as a process), `tests/session-launch.test.ts` (how a terminal starts, with the fake login shell), `tests/session-cli.test.ts` (each command), `tests/terminal.test.ts` (one terminal in-process), `tests/hosted.test.ts` (records, the hook report, the launch environment and plan).

## The browser bridge

The endpoints and frames are documented in `src/shared/types.ts` under "hosted sessions". Typing into a terminal runs commands as the owner, so `TerminalBridge` refuses any request that fails one of these checks (`#refuse` in `src/server/terminals.ts`, tested in `tests/terminal-bridge.test.ts`):

1. The feature is off when the server listens beyond loopback and no board access token (`VITRINE_BOARD_TOKEN`) is configured.
2. The Host header names this server: a loopback name, the address it listens on, or the host of `VITRINE_URL`. This stops DNS rebinding.
3. Origin, when sent, is this server, and it is required on the WebSocket; a browser's `Sec-Fetch-Site` is `same-origin` or `none`.
4. The peer is loopback without proxy headers (`Forwarded`, `X-Forwarded-For`, `X-Real-IP`, Tailscale's), or the request carries the board access token.
5. The request carries the per-install terminal token (`X-Vitrine-Token`, or `?token=` on the WebSocket) from `<data>/terminals/token`, which only `GET /api/hosted-sessions/token` hands out.

A new hosted-sessions endpoint is added to the bridge's own Hono app (as `clone-routes.ts` is), so it gets the checks.

The WebSocket carries JSON text messages and binary frames: type 2 is terminal output (or keyboard input from the browser, relayed unchanged: which bytes a key makes is decided in the page, see "Keys around the terminal" in [web.md](web.md)), type 3 a snapshot (reset the terminal, resize it to the last `size`, write it). Close code 1012 means the daemon closed the terminal and the page connects again; 1001 means the server is stopping. A browser more than 1 MB behind gets no output until it drains, then a fresh snapshot. The browser side is `web/src/lib/terminal-protocol.ts` and `terminal-connection.ts`, both free of the DOM and tested.

A terminal has one size: that of the viewer that most recently attached, resized or typed. Opening someone's running session in another browser resizes it for them; live checks never attach to a session they did not create (see the `vitrine-live-check` skill).

The daemon tells only a session's own viewers when the folder trust dialog shows or the login shell waits. So while a session is starting (running, no status yet) and a page listens for events, `StartupWatch` reads the list every second and tells the pages when a dialog comes, goes or changes its line.

## How a terminal starts

A terminal runs `claude` (or `claude --resume <id>`, with the first prompt as an argument) as its own process, with the environment the owner's login shell builds in a terminal window. `planLaunch` (`src/daemon/launch.ts`) decides how; the daemon logs every start that goes another way, with why.

**The environment** (`src/daemon/shell-env.ts`). The login shell (from the password database, or `$VITRINE_SESSION_SHELL`; sh, bash, zsh, dash, ksh, mksh or yash, else `/bin/sh`: fish, for one, whose config is then not read, as before) runs as `<shell> -l -i -c <script>` in the session's folder, starting from the daemon's environment without what belongs to another terminal or to a Claude Code that started the daemon (`shellStartEnv`). Login and interactive, it reads the same start-up files as a terminal window: zsh `.zshenv`, `.zprofile`, `.zshrc`, `.zlogin` (under `$ZDOTDIR` when set); bash `.bash_profile` (or `.bash_login`, `.profile`), and `.bashrc` when that sources it; sh and dash `.profile` and `$ENV`. It runs through `runCommand` in a session of its own, so it has no controlling terminal: stdin is empty, stdout is a pipe, `/dev/tty` cannot be opened. Start-up code that asks only on a terminal stays quiet (oh-my-zsh's update check tests stdout; the powerlevel10k wizard and compinit's insecure-folder question look for a terminal), and code that reads the terminal anyway (zsh's `read -q`, `ssh-add`) fails at once. The script prints a marker, whether the claude command is an alias or a function there (one word, never the definition), `env -0` and an end marker; what the start-up files print around them is ignored. The environment is never logged, and the shell's standard error is not read.

- Kept per shell, folder and starting environment for 10 minutes, read again sooner when a start-up file in the home folder or `/etc` changes; starts at the same time share one read. A failed read is kept a minute, so a burst of starts does not each wait out the deadline.
- The deadline is 10 s (`VITRINE_SESSIONS_ENV_MS`, for tests).
- Claude gets that environment as the shell would hand it over: what the start-up files set passes as it is (a `CLAUDE_CODE_` variable, another `SSH_AUTH_SOCK`, `TERM`), without `SHLVL`, `_` and `OLDPWD`, with `PWD` and `$VITRINE_TERMINAL`. When `GPG_TTY` was set from `$(tty)` (which says "not a tty" without one), `/bin/sh -c` sets it to the terminal's device before it execs claude.
- `claude` is the program of that name on the PATH the start-up files set (or `$VITRINE_SESSION_CLAUDE`). An alias named `claude` is not used, as before: the shell's `exec` never expanded one. A function named `claude` in zsh, whose `exec` runs functions, keeps the shell launch below so it still runs; in other shells `exec` runs the program, as straight.
- Hooks that run only at a prompt (direnv, `chpwd`) never ran in either way.

**Through the shell, as before**, when the environment cannot be had: the start-up files fail or exit, take longer than the deadline, leave no PATH or no `claude` on it; claude is a zsh function there; or `VITRINE_SESSION_LAUNCH=shell` asks for it. The terminal then starts `<shell> -l -i -c 'exec "$0" "$@"' claude ...` on itself, with the starting environment and `$VITRINE_TERMINAL`; the shell runs its start-up files on the terminal and replaces itself with claude.

**A shell that waits.** Started that way, the start-up files may ask something on the terminal before Claude is up. While Claude has no status, the shell has had 3 s, has written text that is neither Claude Code's input box nor its trust dialog (`showsBeforeClaude`, on what this run wrote, below an earlier run's screen) and the screen has rested a second, the daemon asks `ps` whether the terminal's process still runs the launch script (claude's argv does not). If it does, the record's `dialog` is `shell` with the screen's last line in `dialogText`, shown as "Waiting in the shell before Claude starts" and counted under needs-you, until claude replaces the shell. Nothing answers it; the owner does, in the terminal. The trust watch keeps watching meanwhile (below), and the first prompt, an argument of claude, reaches Claude whenever it starts.

Daemon changes take effect when a daemon starts: one already running keeps launching through the shell and never reports `shell`, while the web server and commands of this build read its answers as before (no `dialogText`, `dialog` only `trust`).

## The folder trust dialog

Claude Code asks whether to trust a folder it has not seen. Claude Code 2.1 lists "No, exit" first and chooses it, without numbers; older versions listed "1. Yes, proceed" first. `readTrustDialog` (`src/core/hosted.ts`) recognises the dialog only by its own words and options: exactly one pointer, a Yes and a No. It is read only while Claude has no status of its own, because Claude writes none while the dialog shows.

`watchTrust` (`src/daemon/trust.ts`) answers only when asked (`vitrine session new --trust`, the dialog's "Trust this folder", `trust: true` on `POST /api/hosted-sessions`). It moves the pointer one arrow key at a time, reads the screen again after each, and presses Enter only once a read shows Yes chosen. If it cannot see that, it presses nothing more and the dialog waits for the owner. While the dialog waits the record's `dialog` is `trust`, which counts as needing the owner. A session that exits with code 1 at the dialog ends as `untrusted`.

It watches for 15 s. With an answer to give, it does not give up while the screen shows something before Claude is up (text that is not Claude Code's UI, read from the screen, so also with a daemon that does not report `shell`): it looks once a second, for a day at most, and answers the dialog once Claude shows it. Without one, it ends as `shell` when the daemon reports the shell waiting, and `vitrine session new` says so in one line.

The fake `claude` in `tests/sessions-env.ts` draws both wordings (a folder holding `.untrusted` or `.untrusted-numbered`). Any change to how Vitrine reads Claude Code's screen is also checked with the real Claude Code in a throwaway session, with the version noted.

## Answering questions from the board

The owner answers a session's questions where they show (To do, the session's page, the Activity panel's Waiting group, and the board: a card whose session recorded a question still open, or waits on Claude Code's question dialog, has an Answer button, and Answer in its menu, that open the same answer box over the card; `web/src/lib/board-answer.ts`, `features/board/card-answer.tsx`); the routes are the bridge's (`src/server/answer-routes.ts`, types under "answers" in `src/shared/types.ts`), so they get its checks, take a question's id or a dialog's call and the owner's text, and look the question and its session up themselves.

**Questions a session recorded** (`vitrine question`; the record and its delivery: [data-and-sync.md](data-and-sync.md)). Which ways the box offers comes from `answerChoice` (`src/shared/answers.ts`): a live prompt cache, Answer, sent now (a sleeping session is woken first); an expired or unknown one, Send with the next prompt (the default) or Send now and wake, with the tokens it re-reads; a session Vitrine does not run, or whose Claude session runs in another terminal, the next prompt only. Sending now goes through the daemon's `prompt` call (`promptSender` in `src/daemon/client.ts`), which wakes a sleeping session in its turn in the wake queue ("Life cycle") and waits until Claude takes input; a session at work queues it as typed input, and the hook marks it delivered when Claude Code submits it. It runs in the background of the request; the pages hear the end as a change event. `vitrine answer ID TEXT [--now | --next]` does the same from a terminal. An archived session's question says so in the box: sending now brings the session back to the lists first (it runs again), and an answer for the next prompt waits, the session staying archived, until the owner brings it back and prompts it.

**Claude Code's own question dialog** (`src/core/ask-dialog.ts`, `src/daemon/ask.ts`, checked with Claude Code 2.1.341):

| What | Found |
|---|---|
| While the dialog shows | live file `status` waiting, `waitingFor` "input needed"; the AskUserQuestion call is often not in the transcript yet (it is written with its answer), so the screen is read, and the transcript's call is used when it asks the same |
| The screen | "Ask · <header>" (several questions: "Ask  <tab>  <tab>  Submit"), the question, numbered options with the pointer and their descriptions under them, last "Type something else", then "↑/↓ to navigate · enter to select · esc to cancel"; long lines and the key line wrap on a narrow terminal |
| Keys | an option's number chooses it and, for one question taking one answer, sends it; the last number opens the free-text answer ("enter to submit"), typed text replaces its words, Enter sends; a question taking several answers draws "[ ]" and a Next line |
| After a sleep | the resumed session shows no dialog and its transcript has no call: the question is lost |

`GET /api/hosted-sessions/dialogs/:session` reads the dialog a running hosted session waits on and remembers it (24 h, in the server's memory); only a dialog read there is answered. The answer route reads the screen again and presses nothing unless it shows that question with those options in that order, nothing typed, one question taking one answer (`refusal`); it then presses the option's number, or the free-text option's number, the words as text (one line, control characters dropped, checked on the screen), and Enter, and reads the screen after each key. Anything else answers 409 "Open the session: why". A dialog the session lost when it slept or ended since it was read is answered as a prompt that quotes the question and its options (`lostDialogPrompt`). Permission prompts are listed with the tool and what it wants, and a way to the session; they are not answered from the board.

**A hook in place of the question dialog (not built).** A `PreToolUse` hook on `AskUserQuestion` may answer it: `permissionDecision: "allow"` with `updatedInput` holding the questions and `answers` (question text to answer) runs the tool with that answer and no dialog (checked with a project hook). A hook may run up to its `timeout` (600 s by default) while it waits for an answer from elsewhere; meanwhile the session shows as working ("running PreToolUse hook"), not waiting, and no dialog shows in its terminal. `"defer"` is honoured only with `claude -p`. A hook that only records the question and returns nothing would give Vitrine the dialog's question for every session, hosted or not.

## The Sessions page and New session

`/sessions` (`/terminals` redirects there) lists the hosted sessions on the left, grouped, filtered and ordered as the owner chose, and shows the chosen one's terminal. Only the terminal on screen holds a connection.

A row's menu (a right-click, the menu key, Shift+F10, a long press, or the row's "more" button; `features/terminal/session-menu.tsx`, its entries in `web/src/lib/session-menu.ts`) holds every action a session has anywhere on the page, for its state: open it, in a new tab, full window, its Activity panel, its session page and project; Answer when it needs the owner, Send answers now when answers wait; Wake or Stop, Continue after a restart, Compact (with an optional focus, while Claude is idle; [compaction.md](compaction.md#from-a-sessions-menu)), Keep awake; Rename, New session here, Mark as read, Choose, Done or Bring back; copy its last reply, a piece of a reply, its id, its resume command or its folder's path; and Remove, last. Each shows its key and runs what the key or button runs; one that cannot run now says why. With several rows chosen, the menu on one of them acts on all of them ("3 chosen"). The terminal bar's menu holds the same for the open session, with the copy settings, and the palette lists them under the session's title (see "Where an action lives" in [web.md](web.md)).

Each row, the terminal's bar, the board's cards and the session page show the session's prompt cache (`components/cache-mark.tsx`, its logic in `web/src/lib/cache.ts`; how it is derived: `docs/data-and-sync.md`): a ring that drains with the time left, blue while alive, the warning colour with the minutes left in its last ten minutes, red in its last three, a dashed grey ring once expired, nothing when nothing is known. Its words show on hover, to screen readers, in a tooltip that focus opens in the bar, and in full on the session page. It follows the page's clock (`useNow`), so it moves on without asking the server. The order "Cache: soonest to expire" puts live caches first by time left, then expired ones most recent first, then the rest, within each group; the Filters menu's Cache: Alive keeps the live ones.

| File | Does |
|---|---|
| `terminals-page.tsx` | The page, the resizable split, the phone layout |
| `session-list.tsx`, `list-controls.tsx`, `state-mark.tsx` | Rows, filters, grouping, order, drag order, state marks |
| `web/src/components/cache-mark.tsx`, `web/src/lib/cache.ts` | The cache mark (also on the board's cards and the session page), its state, words and order |
| `terminal-view.tsx`, `terminal.css` | xterm.js on the WebSocket, the terminal bar, full window, copy and paste |
| `copy-panel.tsx`, `clipboard.ts` | The Copy panel; putting text on the clipboard from a key or a click |
| `new-session-dialog.tsx`, `dialog-parts.tsx`, `github-source.tsx`, `new-session-button.tsx` | The New session dialog and the buttons that open it in place |
| `herdr-dialog.tsx` | The herdr import |
| `use-wake-on-open.ts`, `done-dialog.tsx`, `web/src/api/lifecycle.ts`, `web/src/lib/lifecycle.ts` | Wake on open, the Done dialog, their calls and logic (see "Life cycle"); `tests/e2e/lifecycle.e2e.ts` |
| `notifier.tsx`, `notify-host.tsx`, `notify-store.ts` | Browser notifications |
| `web/src/lib/terminal-list.ts`, `new-session.ts`, `hosted.ts` | The list's logic and the dialog's defaults, as plain data with tests |
| `tests/e2e/cache.e2e.ts` | The cache marks, their order and filter, on a moved clock |
| `web/src/lib/clean-copy.ts`, `reply-pieces.ts` | A selection copied clean or as shown; a reply split into its pieces, and as plain text |
| `activity-dock.tsx`, `features/activity/activity-panel.tsx`, `features/activity/state-section.tsx` | The Activity panel beside the terminal or in a sheet, with the State section on top (see "Activity" and "State") |
| `state-marks.tsx` | The marks of a running session's state on its row and the terminal bar |
| `web/src/lib/activity.ts`, `now.ts`, `session-state.ts` | Tool calls as lines, a subagent's under its Agent call, the browser's part; the now line and when the browser mark shows; the state as groups and marks |
| `web/src/features/chat/`, `web/src/lib/conversation.ts`, `chat-cards.ts` | The chat view beside the terminal (Chat \| Terminal, `T`), its prompt box and its cards; see [chat.md](chat.md) |

The New session dialog has the Project part on top (a known project, another folder with the server's folder completion, a GitHub repository cloned first, or on the Resume tab all projects) and two tabs under it that both follow it. New has Where (the folder, one of its repository's worktrees, or a new worktree) and What (an optional ticket, title, first prompt and trust); Resume lists sessions to resume. Switching tabs keeps the project. The dialog opens from the list, a project heading, a row, the command palette, a ticket's page and `?new` on `/sessions`. When the chosen worktree already has a session, opening that one is the primary action. Its server side is `src/core/start.ts` and `src/core/resumable.ts`: `GET .../start/:project`, `.../start/:project/tickets`, `.../place`, `.../base`, `.../folders`, `.../recent-folders`, `.../resumable` and `POST .../worktrees`. Tests: `tests/hosted-start.test.ts`, `tests/resumable.test.ts`, `web/src/lib/resume-list.test.ts` and `tests/e2e/new-session.e2e.ts`.

### Copying what Claude wrote

A selection of Claude Code's screen holds what it draws around Claude's words: the reply marker `⏺`, a bar `▎` on each line of a block quote, `⎿` before a tool's result, `❯` before a prompt, the boxes of panels and tables, the indentation of the reply, and a hard line break wherever it wrapped a paragraph or a list item at the terminal's width (with the next line under the bar or at the item's text). Claude Code 2.1's classic renderer writes those breaks itself, so xterm does not mark the rows as wrapped; its fullscreen renderer leaves a space at the end of a wrapped line and takes the mouse (Option-drag or Shift-drag still selects in the terminal; see "The mouse" in [web.md](web.md)).

- **The replies.** `GET /api/hosted-sessions/:id/replies` (`src/core/replies.ts`) reads the last 4 MB of the transcript of the Claude session the terminal runs now (Claude's live file for the terminal's process names it at once after `/clear`, a resume or a fork; else the record's id) and answers its latest replies, newest first: one per assistant message, its text blocks joined, with the prompt it answers. It does not wait for the indexer, and keeps what it read while the file stays the same. The page asks again on every change event while it shows the session, and when Claude's status changes (at once and 1.5 s later), so a reply is there within a second or so of Claude writing it. A session removed while its page is open (from another tab, the command or the helper) is asked for once more, since the change event makes its replies stale before the list says it is gone: the answer is then `gone: true` with no replies, never a 404, and the page shows it removed.
- **A selection copied clean** (⌘C, Ctrl+C elsewhere with a selection, the browser's Copy): `cleanSelection` in `web/src/lib/clean-copy.ts`. First the selection's letters and digits are looked for in the latest replies' Markdown (fence lines left out, and links' addresses too when not found with them); found in exactly one form, that span of the Markdown is copied, widened over the punctuation and emphasis marks at its edges, its `>` marks taken off when all of it sits in a quote, a fence kept only whole. Otherwise the screen's text is cleaned by rules: markers off, the shared indentation off, the bars off when every line with text has one (a selection running out of a quote keeps it as `> `), boxes off (a table drawn with boxes becomes a Markdown table), trailing spaces off, and lines rejoined where the next line's first word would not have fit on the one before it and the next line starts no item of its own. Rows xterm wrapped are always joined. ⌘⇧C (Ctrl+Shift+C) copies as the screen shows it; the bar's menu makes either the default (kept in the browser). A note over the terminal says which was used.
- **The Copy panel** (`copy-panel.tsx`, pieces from `web/src/lib/reply-pieces.ts`) and **Copy reply** take the Markdown from the replies, never from the screen. Plain text takes the marks out (emphasis, code marks, headings' `#`, quote marks, fences; a link as "text (address)", a table as cells separated by tabs).
- **The clipboard** (`clipboard.ts`): the browser's copy command first, whose copy event carries the text within the gesture in every browser; the asynchronous Clipboard API when it fires no event; a ClipboardItem that waits when the reply is still being read. A refusal is said in the note and in the panel.
- Nothing is typed into the session: Claude Code's own `/copy` would go through its input box, wait while it works, and put the text on the clipboard of the machine the daemon runs on, not the browser's.

Tests: `tests/hosted-replies.test.ts`, `web/src/lib/clean-copy.test.ts` (screens read off Claude Code 2.1.337), `web/src/lib/reply-pieces.test.ts`, and the copy journey in `tests/e2e/terminal.e2e.ts`, where the fake `claude`'s `quote` draws a reply as Claude Code does and writes its transcript; the same spec removes a session while its page is open and expects nothing logged.

### Activity: what a session does

The Activity panel shows a session's tool calls as they happen, for any session whose transcript is on this machine, hosted or not: on the Sessions page beside the terminal (`a`, or the bar's button), and in a session page's Activity row. Running sessions also say what they do now, and wear "Using a browser" while they drive one.

- **Source.** Claude Code appends each tool call (an assistant line's `tool_use` block) and its result (a user line's `tool_result`) to the session's transcript as they happen, and a subagent's to `<session>/subagents/agent-<id>.jsonl`, whose `agent-<id>.meta.json` names the Agent call that started it (`toolUseId`); an Agent call's own result names its subagent too (`toolUseResult.agentId`). `src/core/calls.ts` reads them; the header has the shapes.
- **Reading.** Nothing is stored. A session asked about keeps, in the server's memory, a cursor per file and its newest 300 calls; each request reads only the bytes written since the last one, skipping internal lines by their type. The first read takes the last 4 MB of the session's transcript and the last 1 MB of each of its 24 most recently written subagents' transcripts that wrote during that span, so a 285 MB transcript opens in about 50 ms; what came before is "left out". A line over 8 MB (a pasted image) is only glanced at for the call it closes. Sessions nobody asked about for 5 minutes are let go, 12 at most are kept. A file that shrank or whose first bytes changed is read again from its end.
- **Transport.** Polling with the cursor: `GET /api/sessions/:id/calls?after=<seq>` answers the calls new or changed since, or all of them (`reset`) when the cursor is not this state's (after a server restart). The page asks every 1.5 s while the session runs, the panel shows and the tab is in view, every 15 s otherwise. `GET /api/calls/now` answers for every session Claude Code runs now (its live session file names a running process); one poller per page asks every 3 s while the page shows a session that runs (on the Sessions page) or works (on the board and a session's page), and rows, cards and bars read what it holds.
- **State.** A call without a result is running while the session runs, and has no result once it ends; a result marked as an error failed; one refused or interrupted has no result. An Agent call whose subagent goes on in the background (`async_launched`) runs until the subagent's meta says `finished`.
- **What a line says.** One line per call: what it did and on what (the command, the file from the session's folder, the address, the search, the subagent's task), never its raw input; its input as indented JSON and the start of its result open under it. Inputs and results are redacted as the index's text is (`src/core/redact.ts`), clipped (input 3,000 characters, result 2,000) and shown as text, never as HTML.
- **Now.** From the session's own newest call still running, else its newest call for 15 s after it ended: running a command, editing files, reading files, searching the code, searching the web, reading a web page, waiting for a subagent, using a browser, planning, asking you, using a skill, using a tool (`DOING` in `glossary.ts`, `lib/now.ts`). Between calls (thinking, writing) it says nothing.
- **Images.** `GET /api/sessions/:id/calls/:call/images/:n` serves the n-th image of a call's result: the request names only the session, the call and the number. The reader noted which of the session's own transcript files and which byte range holds the result; that file's real path must be under `<claude dir>/projects`, the line is read again, and only a base64 PNG, JPEG, GIF or WebP is sent, with `nosniff` and a sandboxing Content-Security-Policy.
- **Checks.** Every endpoint is a GET and refuses a request whose Host is not this server's name, whose Origin is another site, or that the browser marks cross-site, as the Skills page's reads do.

**What counts as using a browser** (`src/core/browser-use.ts`, tested in `tests/calls.test.ts`):

- A tool of an MCP server named for a browser: chrome, chromium, devtools, playwright, puppeteer, selenium, webdriver, browserbase, stagehand, browser-use, or "browser" as a word of the server's name (`Claude_Browser`). Only the server's part of the name counts, so a GitHub or Datadog tool that mentions a browser does not.
- A shell command that, past wrappers (environment assignments, `timeout`, `nice`, `npx`, `bunx`, `pnpm exec`, a script given by a path outside the system's bin folders), runs `vitrine shot` or `vitrine record`, Playwright (not `playwright install`), Puppeteer, Chrome or Chromium, chrome-headless-shell, agent-browser, shot-scraper or Lighthouse; or node, bun, deno, tsx or python on a script named for a browser (playwright, puppeteer, chromium, headless, browser, screenshot) or on Vitrine's `capture/run.mjs`, or with inline code (`-e`, `-c`, a heredoc) that launches or connects to a browser. Commands that only mention one (`grep playwright`, `cat playwright.config.ts`, `git commit -m`, `echo`, `bun add`, a heredoc written to a file) do not count.
- Calls of the session's subagents count for the session.
- The mark shows while a browser call runs and for 60 s after the newest one ended (`BROWSER_QUIET_MS`), so the pauses between steps keep it. A step's words: opened (the address), clicked or typed into (the element's name from the call, or from the newest page snapshot for an id like chrome-devtools' `uid`), pressed (the key), took a screenshot, read the page, ran a script; never the text typed. Captures are the images browser calls brought back and the image files the session read.

**A live picture of the browser** is not built. Attaching to the browser a session drives needs a DevTools endpoint, and the usual setups have none: chrome-devtools-mcp (1.11) and Playwright (its MCP server and `vitrine shot`/`record`) launch Chrome over a pipe, with no debugging port and no `DevToolsActivePort` file; claude-in-chrome is the owner's own Chrome. Where a port exists (Puppeteer's default launch, or an MCP server pointed at a Chrome started with `--remote-debugging-port`), a second client could find it through the session's process tree and the profile's `DevToolsActivePort` and stream `Page.startScreencast` frames, but a DevTools client can do anything to that browser, screencasting keeps a background page rendering, and the agent's own client would share its pages: it cannot be made view-only or kept from disturbing the session. What would be sound: `vitrine record` streaming frames of the browser Vitrine itself runs, and the captures above, which show each screenshot within about 1.5 s.

### State: what Claude Code keeps for a session

The State section opens the Activity panel and a session page's Activity row: what Claude Code itself keeps track of for the session, one line per group that opens onto its details, groups the session lacks left out. Order: Waiting, Goal, Plan, Tasks, Background, Scheduled, Mode, Context, Environment. Labels are `STATE` and its neighbours in `glossary-activity.ts`, in Claude Code's words where it has them (Manual, Accept edits, Plan mode, Auto, Bypass permissions; Goal achieved, cleared).

- **Reading.** `src/core/session-state.ts`, fed by the calls reader (`calls.ts`) from the same lines of the session's own transcript, never a subagent's: lines whose first key names a kind it wants (`permission-mode`, titles, `worktree-state`, `cost-state`, `queue-operation`), attachments and system lines picked by their kind in the first kilobyte before parsing, reply lines read without parsing (model, usage, effort, version from the end of the line), and the tool calls the reader already parses. Nothing is stored. The view is made again only when a line read may have changed it, a call changed, the live session file says something else (running, what it waits on, its folder) or 10 s passed; the cursor moves only when the view says something new, and `GET /api/sessions/:id/calls` carries `state` only then (and with every reset). Like the calls, it starts from the transcript's last 4 MB: counts (compactions, rewind points) are of the part read, and the page says "at least" when earlier lines were left out. Claude Code writes most state again at every turn's end (permission mode, titles, worktree) or with every turn (a goal's verdict, the model), so a cut transcript still says them.
- **Marks.** `GET /api/calls/now` adds `marks` to each live session: an active goal's condition, plan mode on, bypass permissions, how many things are scheduled and the soonest next time, how much runs in the background. Rows and the terminal bar on the Sessions page show them as small icons with their words on hover and for screen readers (`features/terminal/state-marks.tsx`, `lib/session-state.ts`). The everyday modes (manual, accept edits, auto), the model, effort and context stay in the section: on most rows they would always show.
- **Files.** Two of Claude Code's own files are read, each confined: the plan file while plan mode drafts (its name comes from the transcript's `plan_mode` attachment; its real path must sit under `<claude dir>/plans`, 256 KB at most), and the context windows from its cached model list (`<claude dir>/cache/model-catalog/*.json`, `runtime.max_input_tokens` by model id, read at most once a minute; a `[1m]` model id is 1M). Goals, plans, prompts and labels are redacted and clipped (condition 4,000 characters, plan 20,000, prompts 300 to 500) and shown as text; a plan as sanitised Markdown.
- **Tasks** come from the board's own reader (`GET /api/sessions/:id/plan`, `src/core/plan.ts`), not from these lines.
- **Self-compaction.** Each compaction also shows among the tool calls, with who started it (Claude through `vitrine compact`, someone typing `/compact`, Claude Code by itself), its focus and a link to its handoff, and the Context group adds a scheduled compaction, where Claude Code compacts by itself and the reminders sent; `selfCompact` on every calls answer carries them. See [compaction.md](compaction.md).

What Claude Code keeps, where Vitrine reads it (shapes as Claude Code 2.1.341 writes them), and what is built:

| Feature | What Claude Code shows | Where Vitrine reads it | Fresh | Built |
|---|---|---|---|---|
| Goal (`/goal`) | `◎ /goal active`, `Goal achieved (7s · 1 turn · 876 tokens)`, `Goal cleared:` | `goal_status` attachment: `sentinel` and not `met` = set; neither = a verdict with `reason`; `met` = achieved with `iterations`, `durationMs`, `tokens`; `met` and `sentinel` = cleared. An error that clears it is a system line starting `Goal cleared after an unrecoverable error`. An impossible verdict's entry was not seen; `impossible` or `failed` on it is read as failed | each turn | yes |
| Plan mode | `⏸ plan mode on`; the plan and "Would you like to proceed?" | `plan_mode` attachment (with the plan file's path) at the prompt, a prompt line's `permissionMode`, `ExitPlanMode` input `{plan, planFilePath}`, its result "User has approved…" or a refusal, `plan_mode_exit` | at once | yes |
| Permission mode | `⏸ manual mode on`, `⏵⏵ accept edits on`, `⏵⏵ auto mode on`… | `permission-mode` line at each turn's end, a prompt's `permissionMode`; hooks get `permission_mode` too | prompt or turn end (cycling with Shift+Tab alone writes nothing) | yes |
| Task list (Ctrl+T) | the checklist | the board's reader: TaskCreate/TaskUpdate/TodoWrite calls, `<claude dir>/tasks/` | as the board | reused |
| Background commands, monitors (`/tasks`) | `N background tasks`, a notice when one ends | Bash `run_in_background` with `toolUseResult.backgroundTaskId`, Monitor's `taskId`, `task_status` attachments; the end from a `<task-notification>` with a `<status>` (a monitor's events come without one), TaskStop, or a monitor's `timeoutMs` passing, which often goes unsaid | at once | yes |
| Workflows | the workflow view | Workflow's `toolUseResult.taskId`; ends like a background command | at once | yes |
| Subagents, agent teams | `/tasks`, teammates' panes | the calls reader's Agent calls (`async_launched`, `teammate_spawned`) and subagent meta files; `team_context` attachment for the team | at once | yes |
| Scheduled prompts, `/loop` | `Scheduled 713d1e7b (…, next run 2:27 PM)` | CronCreate's `toolUseResult` `{id, humanSchedule, recurring, durable, nextFireAt}`, CronDelete, `scheduled_task_fire`, `session_cron_carry` after a resume | at once; a recurring task's next time is unknown after it fires | yes |
| Wakeups (self-paced loop) | the delay and its reason | ScheduleWakeup's `scheduledFor`; `stop`; a prompt with `wakeupSource` fires it | at once | yes |
| Queued prompts | gray entries under the prompt | `queue-operation` enqueue, dequeue (oldest), remove, popAll; Claude Code's own notifications left out | at once | yes |
| Waiting for the owner | the permission prompt, a dialog | the live session file's `waitingFor` while `status` is `waiting` | at once | yes |
| Model, effort | the model and `◐ medium · /effort` | each reply's `message.model` and `effort`; `model` attachment for its name | each reply | yes |
| Fast mode | the fast mode mark | each reply's `usage.speed` (`fast`); only `standard` was seen | each reply | yes |
| Output style | `/output-style` | `output_style` attachment | each turn | yes |
| Context | `/context`, the status line's percentage | the newest reply's input, cache-write and cache-read tokens; the window from Claude Code's model list | each reply | yes |
| Compaction | `Conversation compacted` | `compact_boundary` with `trigger`, `preTokens`, `postTokens`; after a manual one, the `/compact` line's `<command-args>` (its focus); who started it and its handoff from Vitrine's own records ([compaction.md](compaction.md)) | at once | yes |
| Checkpoints (`/rewind`) | the rewind menu | `file-history-snapshot` lines that are not updates | at once | yes (a count) |
| Cost | `/usage` | `cost-state` (total cost, lines added and removed), written when Claude Code saves it, mostly as the session stops | when saved | yes |
| Working folder, added folders | the folder; `/add-dir` | `environment` attachment, the live file's `cwd` | at changes | yes |
| Worktree | the worktree's name | `worktree-state` | each turn | yes |
| Session name | the prompt bar's name | `custom-title`, else `ai-title` | each turn | yes |
| MCP servers | `/mcp`, "failed to connect" | tool names `mcp__<server>__…` of the calls; `deferred_tools_delta` `failedMcpServers`, `needsAuthMcpServers` | at changes | yes |
| Skills, memory files | `/skills`, `/memory` | Skill calls, `invoked_skills`; `instructions` and `nested_memory` attachments | at changes | yes |
| Version | `/status` | each reply's `version` | each reply | yes |
| Thinking | the status line's `thinking.enabled` | not in the transcript as a setting (thinking blocks only) | | no |
| Usage limits | `/usage`, the status line's `rate_limits` | only the status line's input, which Vitrine does not receive; replies carry `quotaLimits`, empty when seen | | not readable |
| Remote Control | the `/remote-control` notice | nothing written for it was found in transcripts or live session files | | not readable |
| Background sessions (`claude --bg`), agent view | `claude agents` | the live file's `kind`, not read yet | | no |
| Vim mode, focus view, side questions (`/btw`) | the prompt | not in the transcript (a `mode` line always said `normal`) | | not readable |
| Recap, pull request | the recap; the PR badge | `away_summary`, `pr-link` | | already on the board |
| Hook inputs | | Vitrine's own hooks get `permission_mode` and `effort`; the transcript says the same, so they are not kept | | not needed |

Tests: `tests/session-state.test.ts` (invented transcripts and files), `web/src/lib/session-state.test.ts`, and the State journey in `tests/e2e/tool-calls.e2e.ts`.

### What Resume lists

Resume lists the sessions `claude --resume` finds on this machine: every transcript under `<claude dir>/projects/<folder>/<id>.jsonl`, whether the board imported it or not (`src/core/resumable.ts`). The board only has the sessions it saw running or imported with `vitrine import-history`, so it is not the list's source; it adds what it knows (title, ticket, project, archived, prompt counts). Sessions of Vitrine's own folders (`vitrine-classifier`, and `vitrine-helper` where the helper works) are not listed at all.

- A transcript is read at its head, up to the first prompt a person typed, and its last 128 KiB, where Claude Code writes the session's titles, folder and worktree state again after each turn. What was read is kept per file until its size or time changes. Prompt counts come from the board's index, else from Claude Code's prompt history, `<claude dir>/history.jsonl`. Nothing is written.
- Where it resumes: the folder it last worked in while that is there. When it worked in a worktree that was removed (under `.claude/worktrees`, or elsewhere when the board knew it as a project's worktree), it resumes in the folder its transcript moved to (a `relocated` line) or in its repository's checkout. Claude Code finds a session by id from any folder and resumes one whose worktree is gone in the folder it is started in, so this is what `claude --resume <id>` from the checkout does. The row and the note under the list say so before Resume is pressed, with the branch the checkout has checked out (`git symbolic-ref`), since that is what the session will find there rather than its own branch.
- When the branch that worktree had is still in the repository (its own, or origin's) and checked out nowhere, a choice offers a new worktree of the same name on that branch instead (`POST .../worktrees` with `branch`: `git worktree add <path> <branch>`, or `--track -b` from origin's); the session then resumes in it. The repository's branches are read with `git for-each-ref` and `git worktree list`, at most every 30 s per repository.
- Held back, each with its reason (`HostedResumableHeld` in `src/shared/types.ts`): one open in a Vitrine terminal (Enter opens it; the note says whether it runs there, sleeps or has ended), one whose Claude runs in another terminal now, one archived on the board, one that ran in a temporary folder or a subagent's worktree, one nobody typed in, one made by `claude -p`, the Agent SDK or a `/loop` (Claude Code's own picker leaves those out too), and one whose folder is gone with no checkout here to resume in. Running in another terminal wins over a Vitrine record of it that is not running (asleep or ended): the note says to close it there first, and a link opens that record's page, which shows its last screen and does not wake it. An archived one whose folder is gone says both. The list says once how many of its sessions are held back and why, a search how many of its matches, and "Show them" lists them; an archived one can be resumed from there, with the same choices as any other.
- The list is the chosen project's, every project's grouped by project, or, for another folder, the sessions that worked in it or its worktrees. Under every project, each heading counts all that project's sessions for the search typed, listed or not (the search's answer carries per-project `counts`), and "Show N more of M" says what the next step lists. When the chosen project has no match for a search, matches in other projects are offered under their own heading. A pasted id, or its first eight characters or more, chooses that session in any project, held back or not, and says why when it cannot be resumed. A session chosen stays chosen while the list has it and is let go once a search it does not match is typed; when its row is scrolled out of view, a line under the list names it. Keys typed on the Resume tab, chosen by a click or the arrow keys, go to its search.
- The search (`src/core/resume-search.ts`, `GET .../resumable/search`) goes through the board's full-text index, `search.db` (`src/core/search.ts`), where each session of the list has documents of kind `resume`: its names; its ticket key, worktree, folder and branches; every report the board read from it, or, for a session the board never read, the last substantial reply in its transcript's tail; its summary and recaps; its pull requests' titles; and the prompts typed in it, from Claude Code's prompt history. They are written only where they changed, at most every 2 s, and the board's own search leaves them out. Every word must be found, in any of a session's documents; a "quoted phrase" as typed; the last word as the start of one while it is typed. An exact ticket key or id comes first, then titles, folders and branches, then reports, summaries and pull requests, then prompts, the latest worked in first within each. A row found by what it said rather than by its title shows where ("In its report:") and the words around them, marked: the server reads the index's snippet as words (`plainSnippet`: Markdown's table rules, emphasis, code ticks, heading, quote and list marks and link syntax dropped; a link's address kept only while a word found is in it) and cuts it at spaces to two lines (`src/shared/snippet.ts`, shorter on a phone). The dialog asks once typing rests for 150 ms and lists the rows' own matches until the answer comes; 50 results at first, more on request.
- Each row shows the title (the fullest name known; one made from the folder's name gives way to the summary or the first prompt), the ticket key, the project when it is not the one chosen, the worktree or folder (marked gone when it is), the prompts typed and when it was last worked in; on a phone the title may take two lines. The latest worked in come first. The dialog's actions sit at its foot, outside the part that scrolls, so no field is ever under them. The logic is `web/src/lib/resume-list.ts`.
- Resuming goes through `POST /api/hosted-sessions` with `resume`; the daemon still refuses a session hosted already or running elsewhere.

### Chat: a second view of the session

The pane shows the session's terminal or its chat, switched with Chat | Terminal in the bar or `T`; the terminal keeps running under the chat with its size, screen and scroll. The chat is the conversation from the transcript, the reply's lines as Claude Code draws them (a `MessageDisplay` hook), the cards for what Claude asks (a held `PermissionRequest` hook, racing the terminal's own dialog), and a prompt box that types into the terminal through the daemon's `prompt` call; nothing in the daemon changes. How it works and what it cannot do: [chat.md](chat.md).

## Worktrees

A new worktree is made the way Claude Code 2.1's `claude --worktree <name>` makes one, so both kinds sit side by side:

```sh
git worktree add --no-track -b worktree-<name> <checkout>/.claude/worktrees/<name> <base>
```

The base is the default branch on `origin` (fetched first when the last fetch is older than a day, for at most 5 s), else the checkout's HEAD. Unlike Claude Code, an existing name is refused (the dialog offers that worktree instead), and so is a name with a slash. Worktrees are made only in the main checkout of a git repository on this machine; bare repositories, submodules, repositories in temporary folders and the home folder's own repository are refused, and git is never asked to look above the home folder. git always runs with argument lists, never through a shell.

## Cloning from GitHub

`src/core/clone.ts`, `repositories.ts`, `forge-cli.ts` and `src/server/clone-routes.ts`, behind the same checks as every hosted-sessions endpoint. A typed repository is reduced to host, owner and name by strict patterns before anything runs, and the host must be one the GitHub CLI is logged in to. The destination is checked (not inside another repository, not in a temporary folder, empty or new). `gh repo clone` writes into a hidden folder beside the destination, `.<name>.vitrine-clone-<id>`, which is renamed only once the clone finished, so a failed, cancelled or interrupted clone leaves nothing at the destination. `<data>/clones` notes each clone in progress, so the next server start removes what an interrupted one left. Listing repositories uses the provider sync's GitHub login, read-only; Vitrine never asks for, prints or stores a token. The clone streams NDJSON events, and closing the stream cancels it. Tests: `tests/clone.test.ts` and `tests/e2e/clone.e2e.ts`, both with the fake `gh` from `tests/github-stub.ts`.

## The herdr import

`src/daemon/herdr.ts` reads herdr's panes through `herdr pane list`, read-only, and adds a sleeping record for each Claude pane not hosted yet. It never asks herdr to change anything. A pane whose Claude session still runs wakes in Vitrine only once it is closed there (the duplicate guard above); the plan and the dialog say where it runs, which may no longer be herdr (see "Running elsewhere"). Tests point `VITRINE_HERDR_BIN` at a fake that answers `pane list` and records anything else it is asked (`tests/session-cli.test.ts`), or at a missing file, as the e2e server does.
