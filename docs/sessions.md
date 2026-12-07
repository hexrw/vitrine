# Hosted sessions

A hosted session is a Claude Code session that Vitrine runs itself, in a terminal owned by the session daemon. The terminal outlives the browser and the web server. The README's "Sessions in terminals" describes them for users, with the commands, limits and notifications.

| Part | Code | Owns |
|---|---|---|
| Record | `src/core/hosted.ts`, table `hosted_sessions` | What must outlive the daemon: folder, title, the Claude session to resume, state, order, how it was made and how it last ended. With no daemon running, `vitrine session list`, `rename`, `rm` and `import-herdr` work on the records alone |
| Daemon | `src/daemon/daemon.ts` | The processes and screens; the socket; status from Claude Code's live session files; notifications (`notify.ts`); saved screens in `<data>/terminals/screens/<id>.screen` |
| Terminal | `src/daemon/terminal.ts` | A PTY from `Bun.spawn`'s `terminal` option, a headless xterm.js with its scrollback, the viewers, the size policy and the flood limits |
| Launch | `src/daemon/launch.ts` | The owner's login shell started with `-l -i -c 'exec "$0" "$@"' claude ...`, so `claude` gets the terminal's own pid and the same PATH as a terminal window; the environment, `$VITRINE_TERMINAL`, and a stable `SSH_AUTH_SOCK` link |
| Commands | `src/cli/session.ts` | `vitrine session list`, `new`, `attach`, `prompt`, `keys`, `wait`, `read`, `stop`, `wake`, `rename`, `rm`, `import-herdr`, `daemon` |
| Bridge | `src/server/terminals.ts` | REST under `/api/hosted-sessions` and one WebSocket per open terminal, relayed to the socket |
| Board facts | `src/core/hosted-rows.ts` | What the server adds to each record as it answers: project, Claude's title, tickets, pull request, `activeAt`, `liveElsewhere`. Read-only |
| Pages | `web/src/features/terminal/`, logic in `web/src/lib/` | The Sessions page, the terminal view, the New session and herdr dialogs, browser notifications |

## States

`state` is `running`, `exited` or `sleeping` (`HostedState` in `src/shared/types.ts`). `exitReason` says how the last process ended: `stopped`, `exited` (code 0), `crashed` (another code or a signal) or `untrusted` (Claude Code ended at its folder trust dialog).

| From | Event | To |
|---|---|---|
| (none) | `create` | `running` |
| `running` | Claude exits, or `stop` | `exited` |
| `running` | the daemon stops (a restart, a reboot) | `sleeping` |
| `sleeping` | `wake`, `prompt`, eager resume | `running`, with `claude --resume <id>` (a new claude when no id is known) |
| `exited` | `wake`, `prompt` | `running`, the same way |
| `sleeping` | `stop` | `exited` |
| any | `remove` (stops it first) | gone |

- When the daemon starts, rows still marked `running` become `sleeping`; the `sessionEagerResume` setting wakes the most recently opened few, one every 20 s.
- A session whose Claude session id runs in another process (herdr, another terminal) is never woken; the daemon answers 409. Two processes on one session would corrupt it.
- The Claude session id comes from Vitrine's SessionStart hook (`reportHostedSession`). It is believed only when the hook's claude is the terminal's own process or its child and Claude's live file for that process names the same session, so a `claude -p` that a tool call runs inside the session never takes the record over. The daemon also reads it from the live file of the terminal's process, which covers `/clear`.
- Claude's status (`busy`, `waiting`, `idle`) comes from its live session file, never from the screen. `vitrine session wait` and `prompt --wait` follow it.

## The socket protocol

`src/daemon/protocol.ts` has the frame format, the calls and the messages; the README's "The daemon's protocol" summarises them. A connection either makes calls (`hello`, `list`, `get`, `create`, `wake`, `stop`, `remove`, `rename`, `reorder`, `send`, `prompt`, `read`) or attaches to one session and streams it.

The daemon keeps running the build it started with until it is restarted, and a restart puts every running session to sleep. `install.sh` restarts it when the running daemon's `PROTOCOL` differs from the newly built binary's, when its unit changed, when it is not running, or when asked with `--restart-sessions`. A newer web server and newer commands therefore talk to the previous daemon most of the time:

- Add, never change. New call parameters and new `HostedSession` fields are optional. A new method is answered `unknown method` by an older daemon, and the caller must handle that answer.
- Every field the daemon sends is read as possibly absent on the server and in the web app.
- Bump `PROTOCOL` only for a change an older peer cannot survive, and only with the install owner's agreement, since the next deploy then restarts the daemon.
- `vitrine session daemon --check` prints the running daemon's protocol, the Bun it was built with (absent from daemons built before it said), pid and session counts; `vitrine doctor` says when the daemon is older than the installed binary or was built with another Bun.

Tests: `tests/session-daemon.test.ts` (the daemon as a process), `tests/session-cli.test.ts` (each command), `tests/terminal.test.ts` (one terminal in-process), `tests/hosted.test.ts` (records, the hook report, the launch environment).

## The browser bridge

The endpoints and frames are documented in `src/shared/types.ts` under "hosted sessions". Typing into a terminal runs commands as the owner, so `TerminalBridge` refuses any request that fails one of these checks (`#refuse` in `src/server/terminals.ts`, tested in `tests/terminal-bridge.test.ts`):

1. The feature is off when the server listens beyond loopback and no board access token (`VITRINE_BOARD_TOKEN`) is configured.
2. The Host header names this server: a loopback name, the address it listens on, or the host of `VITRINE_URL`. This stops DNS rebinding.
3. Origin, when sent, is this server, and it is required on the WebSocket; a browser's `Sec-Fetch-Site` is `same-origin` or `none`.
4. The peer is loopback without proxy headers (`Forwarded`, `X-Forwarded-For`, `X-Real-IP`, Tailscale's), or the request carries the board access token.
5. The request carries the per-install terminal token (`X-Vitrine-Token`, or `?token=` on the WebSocket) from `<data>/terminals/token`, which only `GET /api/hosted-sessions/token` hands out.

A new hosted-sessions endpoint is added to the bridge's own Hono app (as `clone-routes.ts` is), so it gets the checks.

The WebSocket carries JSON text messages and binary frames: type 2 is terminal output (or keyboard input from the browser), type 3 a snapshot (reset the terminal, resize it to the last `size`, write it). Close code 1012 means the daemon closed the terminal and the page connects again; 1001 means the server is stopping. A browser more than 1 MB behind gets no output until it drains, then a fresh snapshot. The browser side is `web/src/lib/terminal-protocol.ts` and `terminal-connection.ts`, both free of the DOM and tested.

A terminal has one size: that of the viewer that most recently attached, resized or typed. Opening someone's running session in another browser resizes it for them; live checks never attach to a session they did not create (see the `vitrine-live-check` skill).

The daemon tells only a session's own viewers when the folder trust dialog shows. So while a session is starting (running, no status yet) and a page listens for events, `StartupWatch` reads the list every second and tells the pages when a dialog comes or goes.

## The folder trust dialog

Claude Code asks whether to trust a folder it has not seen. Claude Code 2.1 lists "No, exit" first and chooses it, without numbers; older versions listed "1. Yes, proceed" first. `readTrustDialog` (`src/core/hosted.ts`) recognises the dialog only by its own words and options: exactly one pointer, a Yes and a No. It is read only while Claude has no status of its own, because Claude writes none while the dialog shows.

`watchTrust` (`src/daemon/trust.ts`) answers only when asked (`vitrine session new --trust`, the dialog's "Trust this folder", `trust: true` on `POST /api/hosted-sessions`). It moves the pointer one arrow key at a time, reads the screen again after each, and presses Enter only once a read shows Yes chosen. If it cannot see that, it presses nothing more and the dialog waits for the owner. While the dialog waits the record's `dialog` is `trust`, which counts as needing the owner. A session that exits with code 1 at the dialog ends as `untrusted`.

The fake `claude` in `tests/sessions-env.ts` draws both wordings (a folder holding `.untrusted` or `.untrusted-numbered`). Any change to how Vitrine reads Claude Code's screen is also checked with the real Claude Code in a throwaway session, with the version noted.

## The Sessions page and New session

`/sessions` (`/terminals` redirects there) lists the hosted sessions on the left, grouped, filtered and ordered as the owner chose, and shows the chosen one's terminal. Only the terminal on screen holds a connection.

| File | Does |
|---|---|
| `terminals-page.tsx` | The page, the resizable split, the phone layout |
| `session-list.tsx`, `list-controls.tsx`, `state-mark.tsx` | Rows, filters, grouping, order, drag order, state marks |
| `terminal-view.tsx`, `terminal.css` | xterm.js on the WebSocket, the terminal bar, full window, copy and paste |
| `new-session-dialog.tsx`, `dialog-parts.tsx`, `github-source.tsx`, `new-session-button.tsx` | The New session dialog and the buttons that open it in place |
| `herdr-dialog.tsx` | The herdr import |
| `notifier.tsx`, `notify-host.tsx`, `notify-store.ts` | Browser notifications |
| `web/src/lib/terminal-list.ts`, `new-session.ts`, `hosted.ts` | The list's logic and the dialog's defaults, as plain data with tests |

The New session dialog has three parts: Project (a known project, another folder with the server's folder completion, or a GitHub repository cloned first), Where (the folder, one of its repository's worktrees, or a new worktree), and What (an optional ticket, title, first prompt and trust). It opens from the list, a project heading, a row, the command palette, a ticket's page and `?new` on `/sessions`. When the chosen worktree already has a session, opening that one is the primary action. Its server side is `src/core/start.ts`: `GET .../start/:project`, `.../start/:project/tickets`, `.../place`, `.../base`, `.../folders`, `.../recent-folders`, `.../resumable` and `POST .../worktrees`. Tests: `tests/hosted-start.test.ts` and `tests/e2e/new-session.e2e.ts`.

## Worktrees

A new worktree is made the way Claude Code 2.1's `claude --worktree <name>` makes one, so both kinds sit side by side:

```sh
git worktree add --no-track -b worktree-<name> <checkout>/.claude/worktrees/<name> <base>
```

The base is the default branch on `origin` (fetched first when the last fetch is older than a day, for at most 5 s), else the checkout's HEAD. Unlike Claude Code, an existing name is refused (the dialog offers that worktree instead), and so is a name with a slash. Worktrees are made only in the main checkout of a git repository on this machine; bare repositories, submodules, repositories in temporary folders and the home folder's own repository are refused, and git is never asked to look above the home folder. git always runs with argument lists, never through a shell.

## Cloning from GitHub

`src/core/clone.ts`, `repositories.ts`, `forge-cli.ts` and `src/server/clone-routes.ts`, behind the same checks as every hosted-sessions endpoint. A typed repository is reduced to host, owner and name by strict patterns before anything runs, and the host must be one the GitHub CLI is logged in to. The destination is checked (not inside another repository, not in a temporary folder, empty or new). `gh repo clone` writes into a hidden folder beside the destination, `.<name>.vitrine-clone-<id>`, which is renamed only once the clone finished, so a failed, cancelled or interrupted clone leaves nothing at the destination. `<data>/clones` notes each clone in progress, so the next server start removes what an interrupted one left. Listing repositories uses the provider sync's GitHub login, read-only; Vitrine never asks for, prints or stores a token. The clone streams NDJSON events, and closing the stream cancels it. Tests: `tests/clone.test.ts` and `tests/e2e/clone.e2e.ts`, both with the fake `gh` from `tests/github-stub.ts`.

## The herdr import

`src/daemon/herdr.ts` reads herdr's panes through `herdr pane list`, read-only, and adds a sleeping record for each Claude pane not hosted yet. It never asks herdr to change anything. A pane whose Claude session still runs in herdr wakes in Vitrine only once it is closed there (the duplicate guard above). Tests point `VITRINE_HERDR_BIN` at a fake that answers `pane list` and records anything else it is asked (`tests/session-cli.test.ts`), or at a missing file, as the e2e server does.
