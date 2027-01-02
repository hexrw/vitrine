# Architecture

Vitrine is one Bun program (`src/cli/main.ts`, compiled to `dist/vitrine` by `scripts/build-bin` with the Bun `package.json` pins) that runs in several roles, and a React app that the web server hands out from `web/dist`. `scripts/pinned-bun` runs that Bun from `node_modules`; `src/core/bun-version.ts` works out what `vitrine --version` and `vitrine doctor` say about it. An install is a checkout that builds both, or a release, which brings them finished ([releasing.md](releasing.md#a-release), `src/core/release.ts`).

## Parts

| Part | Where | Notes |
|---|---|---|
| Database | `data/vitrine.db` | SQLite: sessions, items, the work model, records, transcript activity |
| File store | `data/files/<session-id>/` | Plain files, indexed by the `objects` table. Images get a JPEG thumbnail, videos a poster |
| Command | `src/cli/`, built to `dist/vitrine` | TypeScript on Bun, compiled to one binary. Writes to the store directly |
| Core | `src/core/` | Store, Claude Code session sync, ffmpeg helpers. Drizzle on `bun:sqlite` |
| Server | `src/server/`, run by `vitrine serve` | Hono: JSON API, live updates over server-sent events, files with range requests, the built UI |
| Session daemon | `src/daemon/`, run by `vitrine session daemon` | One terminal per hosted Claude Code session, kept apart from the server so a server restart never ends one. See [Hosted sessions](sessions.md#in-short) |
| Provider sync | `src/core/sync.ts`, `src/core/providers/` | Titles, states, CI and reviews of pull requests and tickets from GitHub, GitLab and Jira, read-only |
| UI | `web/`, built to `web/dist` | React and Vite. Mermaid draws diagrams in the browser |
| Shared types | `src/shared/types.ts` | The contract between the server and the UI |
| Capture | `capture/run.mjs` | Headless Chromium through Playwright under Node, for `record` and `shot` |
| Agent instructions | `instructions.md` and its shorter forms, `src/core/instructions/`, `skills/` | The texts a hook gives each session when it starts ([What a session is told](#what-a-session-is-told)); the skills are linked into `~/.claude/skills` by `install.sh` |
| Hooks | `src/hooks/`, run by `vitrine hook` | Claude Code hooks `install.sh` adds to `~/.claude/settings.json`: the card after compaction, the task-type classifier, reminders to record changes outside version control and how the work was confirmed, what the owner did with the session's action items and said of its checks; and `http` hooks to the server for the chat view (the reply's lines, the cards). Listed in [What it changes on your machine](../README.md#what-it-changes-on-your-machine) |
| Helper | `src/server/helper/`, `src/core/agent/` | A small Claude conversation in the web server that finds sessions, opens pages, changes settings and proposes sessions. See [The helper](helper.md) |
| Master agent | `src/server/master/`, `src/core/agent/` | One chat in the web server that knows every session and manages them: starts, wakes, stops, puts to sleep, compacts, archives, keeps awake and renames, as cards you press or at once when you pick the session with @. See [The master agent](master.md) |
| Remote access | `src/server/remote/`, `src/core/devices.ts` | A paired phone or laptop uses this Vitrine over a private network ([remote.md](remote.md)) |
| Linked computers | `src/server/link/`, `src/server/move/`, `src/core/move/` | Two Vitrines show each other's sessions and move one from one to the other ([computers.md](computers.md)) |
| Desktop app | `desktop/` | A Tauri window onto the installed server, a menu bar item, notifications ([desktop.md](desktop.md)) |
| iPhone app | `ios/` | A web view onto the server of a paired computer ([ios.md](ios.md)) |
| Ansible | `ansible/`, run by `./deploy` | Installs on this or other machines, with secrets from an encrypted vault |
| User guide | `guide/` | The person's documentation, one task per page with front matter; searched and read by the helper and the master, and by `vitrine guide`. See [The user guide](../README.md#the-user-guide) |

## Processes

| Process | Started as | Code | Job |
|---|---|---|---|
| Web server | `vitrine serve`; launchd `com.vitrine.server` or systemd `vitrine.service` | `src/server/` | JSON API, server-sent events (`/api/events`), stored files with range requests, the built web app. Mirrors Claude Code's live sessions, runs the indexer and the provider sync, relays hosted sessions to the daemon |
| Session daemon | `vitrine session daemon`; launchd `com.vitrine.sessions` or systemd `vitrine-sessions.service` | `src/daemon/` | One pseudo-terminal per hosted session, its screen kept in a headless xterm.js, the viewers attached to it; for a session through the Agent SDK, its query and `claude` child in place of a terminal. Serves a Unix socket |
| Command | `vitrine <command>`, run by agents and people | `src/cli/` | Publishes items and records straight into the store, runs captures, talks to the daemon for `vitrine session ...` |
| Hooks | Claude Code, through `vitrine hook session-start`, `long-start`, `instructions`, `subagent-start`, `prompt`, `post-tool`, `post-tool-failure`, `permission-denied`, `pre-compact`, `stop`; `pre-tool` while the question tool or the heavy slot is on, `session-end` while the slot is | `src/cli/hook.ts`, `src/cli/slot-hook.ts`, `src/hooks/` | Short-lived. Inject a session's card and its project's sections ([project-sections.md](project-sections.md)), start the classifier, say when a prompt was typed by the master agent and not the owner ([master.md](master.md)), remind about changes outside version control, tell a hosted session's record its Claude session id; grant or refuse the heavy slot ([slot.md](slot.md)). Never fail a command, always exit 0; failures go to `<data>/hooks/errors.log` |
| Classifier | the `prompt` hook, detached | `src/core/classify.ts` | One `claude -p` call that picks a session's task type |
| Helper, master agent, improvements' reviewer | the web server, one per turn | `src/server/helper/`, `master/`, `improve/`, `src/core/agent/` | One `claude` process through the Agent SDK per turn, resumed by session id, closed when the answer ends; Vitrine's tools run in the server ([helper.md](helper.md), [master.md](master.md), [improvements.md](improvements.md)) |
| Tool server | Claude Code, one per session: `vitrine mcp` | `src/cli/mcp.ts` | `ask_owner`, and the tools of the apps connected through Composio, over standard input and output |
| Desktop app | the person, or their login | `desktop/src-tauri/` | Windows that load the server's pages, the menu bar item, the notifications |
| Capture | `vitrine shot`, `vitrine record` | `src/cli/capture.ts`, `capture/` (`run.mjs`, `layer.mjs`, `band.mjs`) | Node and Playwright drive a headless Chromium; the command converts and publishes what it made ([Recordings](#recordings)) |

```
 browser tab   desktop app window    phone or laptop          linked computer
      |        (page + bridge to     through tailscale serve  (its own Vitrine)
      |         the Rust shell)      (a paired device)               |
      |               |                    |                         |
      +-------+-------+---------+----------+-------------------------+
              |  HTTP, event streams, a WebSocket per open terminal
              v
   +----------------------- web server (vitrine serve) ----------------------+
   | gate.ts: who asks, may they?  ->  app.ts and *-routes.ts                |
   | terminals.ts (bridge)   scheduler, indexer, provider sync, life cycle   |
   | helper, master, reviewer: one `claude` per turn, their tools in here    |
   +------+------------------------+--------------------------------+--------+
          | Unix socket            | reads and writes               | HTTPS
          v                        v                                v
   session daemon ---------> data/vitrine.db, data/files/   GitHub, GitLab, Jira (read-only),
   (restarted only on              ^        ^               Composio, mailboxes (IMAP),
    purpose)                       |        |               a linked computer's server
          | a PTY, or the          |        |
          | Agent SDK              |        +---- vitrine command (agents and people),
          v                        |              which also talks to the daemon's socket
   `claude`, one per session --> vitrine hook (command hooks: card, reminders, slot)
          |
          +--> http hooks to the web server (chat lines, permission prompts)

   Server, daemon and command read Claude Code's own folder: live session files, transcripts.
```

What talks to what:

- The command and the hooks write to the store themselves. The store is SQLite in WAL mode with a 15 s busy timeout, so several processes write to it, and two may open a new one at once (`tests/open-at-once.test.ts`). A transaction that writes begins with BEGIN IMMEDIATE (`atomic`): one begun as a reader fails at once with "database is locked" when another process wrote before its first write, whatever the timeout. The server notices writes by others through `PRAGMA data_version` ([Live updates](#live-updates)).
- The session daemon runs a hosted session of the kind `chat` through the Agent SDK, in its own process, with the SDK's `claude` as a child it talks to over pipes. It keeps the last messages and the requests waiting for the owner, and streams both to the server as JSON over the same socket. The SDK is loaded with the first such session ([sessions.md](sessions.md#in-the-daemon)).
- A session's tool calls (the Activity panel) are read from its transcripts only when a page asks, from where the last read stopped (`src/core/calls.ts`); nothing reads them while no page is open.
- With no browser connected the server does little: a file watcher on Claude Code's sessions folder, a sweep of it every 2 s (a few `stat` calls) for processes that died and changes the watch missed (`src/server/serve.ts`, `tests/idle.test.ts`), and the slow timers of what must run unwatched: the scheduler, the life cycle, routines, moves, the hourly purge, the prompt audit. The tasks that may be slow go through `timed` (`src/core/timed.ts`), so the log names them.
- The server never owns a terminal. It relays REST calls and terminal WebSockets to the daemon's socket (`src/server/terminals.ts`), so restarting or rebuilding the server leaves every terminal running. Without a daemon it answers the list from the store and refuses actions with 503.
- The daemon writes the `hosted_sessions` rows and reads Claude Code's live session files for each running session's status. The hosted terminal's own SessionStart hook writes the Claude session id into the record directly.
- Provider requests are reads only, through one HTTP client (`src/core/providers/http.ts`). The server's background sync makes them, and so does `vitrine sync --providers`.
- The command also reads Claude Code's folder: `vitrine sync` and `import-history`, and `vitrine session wait` and `prompt --wait` for Claude's status.
- Keep this Mac awake (off by default) is the web server's: while its condition holds, one child of the server holds the machine's idle sleep off (`caffeinate -i -w <server pid>` on macOS, which ends with the server's process), started and stopped as the condition changes; a restart of the server drops it for a few seconds. The daemon has no part in it ([remote.md](remote.md#while-the-mac-sleeps)).
- No process waits on a synchronous spawn. A command the server, the daemon, a hook or the `vitrine` command waits for (git, `ffmpeg`, a token helper, `ps`, the installed binary) runs through `runCommand` in `src/core/run.ts`: an awaited child in a process group of its own, stopped with that group when its deadline passes. A few older call sites still call `Bun.spawn` and handle the wait themselves: `git()` in `src/core/diff.ts`, the classifier, the Data page's query, the capture runner. `tests/no-blocking-spawn.test.ts` fails on any synchronous spawn.

## Live updates

Pages do not poll. Each browser holds one event stream, `/api/events`, shared by its tabs, and asks again for what a change made stale.

1. **Something changes.** A route calls `hub.notify(sessionIds)` (`ChangeHub` in `src/server/app.ts`); without ids it means "anything", with `only` a kind of answer alone, such as `['slot']`.
2. **A write by another process** (the daemon, a command, a hook) has no route: the server looks at `PRAGMA data_version` every second while a page listens, every ten while only a quiet linked computer does, and not at all while nobody does.
3. **Bursts become one event**, 200 ms after the first.
4. **The page marks its cached answers stale** and asks again for those on screen, at a pace by their size (`web/src/api/live.ts`, `web/src/lib/live.ts`). An unchanged answer comes back as a 304.

An open chat has a stream of its own (its conversation and what Claude does now), and so have the master and the helper; an open terminal has a WebSocket. More: [web.md](web.md#where-code-goes).

## Slow lines

Bun closes a connection on which nothing moved for its idle limit, and a phone on a bad line is quiet for longer than the ten seconds that limit has by default. `src/server/slow-line.ts` holds the times and who gets which; `tests/slow-reader.test.ts` has a slow reader on a route of each kind.

| What | Quiet for at most | Why |
|---|---|---|
| Any request | 10 s (`QUIET_S`) | Bun's own. `fetch` in `serve.ts` sets it first, before the gate |
| The reader of a file: a stored one (`/files`, a video's range too), a picture of the chat, a download, the backup, the page's built files | 120 s (`FILE_QUIET_S`) | Linux says that a socket takes more only once a third of its buffer is free, up to 1.3 MB: at 120 s a line of 11 kB/s gets all of it, at 10 s it takes 130 kB/s. A reader that took nothing for two minutes is gone, and its connection is closed |
| A request that brings more than 16 kB | 240 s (`UPLOAD_QUIET_S`) | Bun starts its limit over only after 16 kB for each second of it have come, so an upload slower than that has the limit for all of it, however steadily it comes |
| Event streams, the agents' streams, a clone, a request to a linked computer | none | They send a beat, but only every 15 to 30 s, or have a deadline of their own. A connection that died is closed once the system gives up on it |
| A WebSocket | 120 s | Bun's own default. It pings before the time is over, and a browser answers by itself |

- **A body that is a file has the server's limit, not its request's.** For a `Bun.file`, or a slice of one, Bun 1.3.14 sets the time again from `idleTimeout` of `Bun.serve` as it starts to send, whatever `server.timeout` said. So `idleTimeout` is the files' time, and every request is given the short one by hand. For bytes and for a stream, which is what a paired device and a linked computer get (`heldAnswer`), the request's own time counts, and `forSlowReader` sets it from the answer's headers.
- **Its price:** after a file of 1 MB or more Bun leaves a connection that asked to be closed open until the time is over. A browser does not ask for that.
- **Only Linux cuts a slow reader.** A Mac's socket says all along that it takes more, which starts the time over, so a test there passes with any limit. [dev/linux.md](dev/linux.md) has the run that judges. An upload is cut on both.
- **The most `server.timeout` takes is 255 s**; more counts as 255, and 0 is none.
- **A new route that sends a file** needs nothing when its answer has `Accept-Ranges`, `Content-Disposition` or the type of a picture, a video, a sound or a font. Do not read `body` of an answer on its way: a file is then sent as a stream.

## Between two computers

Each linked computer runs its own whole Vitrine, with its own store. Nothing is merged but the person's own arrangements (`src/core/shared-rows.ts`).

| What | How |
|---|---|
| Who may ask for what | A key each way; a level per link (Look, Work, Host), set on the computer that is asked: `src/server/computer-may.ts` |
| Its sessions here, live | This server holds a line to the other's event stream and asks for its board: `src/server/link/client.ts`, `modes.ts` |
| Acting on one from a page here | The page asks this server at `/api/at/<computer>/<route>` (`link/door.ts`), which asks the other at `/api/link/relay/<route>` (`link/relay.ts`), where the route meets that computer's gate as a request of its own |
| Moving a session | Packed here, unpacked there, under the same id: `src/core/move/`, `src/server/move/` |

The two may run different versions, so what crosses is checked on arrival and unknown fields are left out. All of it: [computers.md](computers.md).

## The desktop app's bridge

The app loads the server's pages, the same as a browser. Three things join the two:

- **From the page to the app:** `desktop/src-tauri/src/start.js` runs before the page's scripts and sets `window.__VITRINE_DESKTOP__` (the app's version) and, in the main window, `window.__VITRINE_DESKTOP_BRIDGE__` (what the page may ask: a folder dialog, a session's folder in an editor, the notifications). The page uses both through `web/src/lib/desktop-app.ts`. A page checks that a function is there, since the app may be older than the server. What each window may ask is a capability, allowed in Rust at run time.
- **From the app to the server:** `GET /api/desktop/status` for the menu bar item and the notifications, and a few words back (a button pressed, work claimed, its outcome): `src/server/desktop-routes.ts`.
- **Proof:** what the app acts on carries an HMAC made with a key in the data folder (`desktop-key.ts`), so another program answering on the port cannot make it open anything.

The iPhone app is a web view with the pairing cookie, and a small bridge for notifications alone: one message handler for the page of its own Mac, one event back (`web/src/lib/phone-shell.ts`, `ios/VitrineKit/`; the whole contract is in [ios.md](ios.md#what-the-page-and-the-app-say-to-each-other)).

## How a request is checked

Every request to the web server meets the gate first (`gate` in `src/server/gate.ts`, the first thing `fetch` in `src/server/serve.ts` asks), whatever it asks for: the app's routes, the terminal bridge and the helper, the hooks' intake, the built UI and `/files`, the event streams and the terminal WebSocket's upgrade. It decides once who is asking, and keeps the answer for the routes behind it (`callerOf`):

| Verdict | Who |
|---|---|
| `local` | This machine: a loopback peer and no proxy header (`Forwarded`, `X-Forwarded-For`, `-Host`, `-Proto`, `X-Real-IP` or any `Tailscale-*`), not found to be another account's (below). |
| `device` | A paired device through the remote proxy, by its id: checks 3 to 8 passed |
| `computer` | A linked computer, by the key it sends, whatever way it came: only what its level names in `src/server/computer-may.ts` answers it ([computers.md](computers.md)) |
| `unpaired` | A remote caller without a paired device: only the app's shell (the built UI's files, which hold no data), pairing's two routes (`GET /api/remote/whoami`, `POST /api/remote/pair`) and the one that links a computer by a code (`POST /api/link/pair`) answer it |
| `outside` | Beyond this machine while remote access is off: through a proxy of the install's own, or a listen address beyond loopback; and another account of this machine. Without the board access token it only reads: every request that is no read is refused before its route (`outsideRefusal`), and so are the bridge, the data and the backup. With the token (`X-Vitrine-Board-Token`, or `Authorization: Bearer`) the routes keep their rules from before the gate, and those that need this machine refuse it |

or refused. The checks run in order, and the first refusal answers with a status and one plain line saying why, never more than the status says and nothing about the install:

| # | Check | Refused with |
|---|---|---|
| 1 `host` | Host names this server: `localhost`, `127.0.0.1`, `[::1]`, the address it listens on, the host of `VITRINE_URL`, and the extra names in `VITRINE_ALLOWED_HOSTS` or `allowedHosts` in `config.json` (none by default), and the remote name while remote access is on. Case, one trailing dot and the port do not count | 400 when Host is missing (only HTTP/1.0 can omit it), given twice or not one host name; 421 for a name this server does not answer to |
| 2 `funnel` | Nothing Tailscale Funnel brought in from the internet (`Tailscale-Funnel-Request`), whatever else is on | 403 |
| `computer` | `Authorization: Vitrine-Computer <id>.<key>` is a linked computer's, and the request never anybody else's: a live key, none of a browser's headers (`Origin`, `Cookie`, `Sec-Fetch-*`), a route its level names (of the WebSockets a terminal's alone), and remote access on unless it came over loopback. Checks 3 to 5 then hold for it too, and check 9 asks it for no terminal token, which it has none of. A route it has run here (`/api/link/relay/<route>`) meets every check again as a request of its own | 401 for no such key, 403 for the rest |
| 3 `proxy` | Local, or through the remote proxy on this machine (a loopback peer with `X-Forwarded-For`) under the remote name; a request from this machine never names the remote name. While remote access is off, a request that is not local is `outside` | 403 |
| 4 `remote` | Through the proxy: `X-Forwarded-Proto: https`, and `X-Forwarded-Host` equals Host | 403 |
| 5 `login` | Through the proxy: `Tailscale-User-Login` is the owner's login, recorded as remote access was turned on; a linked computer may send none (a tagged machine) | 403 |
| 6 `origin` | Origin, when sent, is this server's own (the same host and port as Host), on reads as on writes; a WebSocket upgrade must carry one. Through the proxy a write must carry one, over `https`, and `Sec-Fetch-Site` must not name another site but on a navigation to a page of the app (never to `/api` or `/files`). A browser sends no Origin on a same-origin GET, an event stream included, so a read without one goes on | 403 |
| 7 `device` | Through the proxy: the `__Host-vitrine-device` cookie of a paired, unrevoked device used in the last 30 days and paired in the last 90, paired under the same login (`src/core/devices.ts`). Only the app's shell loads without one; `/api` and `/files` in any spelling need it | 401 |
| 8 `mac-only` | A paired device never reaches a route on the Mac-only list (below), in any spelling of its path | 403 |
| 9 `token` | The bridge's routes (all but `GET /api/hosted-sessions/token`) carry the per-install terminal token, in `X-Vitrine-Token` or, on the WebSocket, `?token=` | 403, `{"error": "missing or wrong terminal token"}`, as the bridge answered it before |
| 10 `off` | Turning remote access off forgets the remote name, so check 1 refuses the next request at once, and ends every answer and WebSocket a device holds open (`RemoteSwitch`; revoking a device ends its own) | |

**Off until the owner turns it on.** Only Settings' Remote access on this Mac turns it on: the switch has the way in serve this server and reads it back, and only then hands the remote name and login to `RemoteSwitch.turnOn` ([remote.md](remote.md)). No setting, environment variable or command does it; tests may also start a server with it on (`serve()`'s `remote` option). While it is off every request is `local`, or `outside` behind a proxy of the install's own, and the app behaves as before the gate. Pairing fills the devices table (`devices`, migration 42).

**Another account of this machine** (`src/server/account.ts`). Any account can call a loopback address, so `serve.ts` looks at whose process is at the far end of a `local` request's connection (`accountBehind` in `src/core/vault/caller.ts`) and makes another account's request `outside`: without the board access token it changes nothing and gets no terminal token, terminal, vault, mailbox, SQL page or backup, and the refusal says the page is for the account that runs Vitrine.

- **How it is told.** On macOS by `lsof`, which without root lists this account's processes only: the far end is listed, or it is missing while the server's own end is there. On Linux by the user `/proc/net/tcp` names for the socket; `lsof` cannot read a process that changed its user as it started, such as the `sshd` behind the owner's own port forward. A session's process is found on Linux from the same row: its inode, and the process of this account whose `/proc/<pid>/fd` links to that socket (`socketHolder`); `lsof` is used there only when `/proc` does not answer (`traceWay`).
- **What cannot be told is let in**, so the owner is never locked out: `lsof` missing, failing or without an answer within the trace's 1.5 s, on a Mac a common read (the list of sessions, for who has the terminal token) in the 30 s after that, for which none is started ([sessions.md](sessions.md#what-a-session-is-refused)), and root's process on Linux (root reads all the owner can, and WSL's relay from Windows runs as root). `vitrine doctor`'s `callers` line says which way is in use, that there is none, or that a trace ran over that limit. A caller that closed its connection before it was looked at is no such case: its request counts as `outside`, since a write is done whether or not anyone waits for the answer.
- **When it is asked.** Writes, the bridge's routes, the reads on the Mac-only list and those a Claude Code session is refused (`ownersRead` in `src/server/owner-table.ts`); never the hooks' intake, which carries its secret, and never a paired device. The trace is one with the session guard's: `peerAddress` in `src/server/gate.ts` gives a request the same far end each time, and by it `peerTracer` finds the run of `lsof` already made; another request over the port has a run of its own. The answer is kept 10 s per connection from when it was found (`rememberPeers` in `src/server/peers.ts`, shared with `owner-only.ts`), except "another account" and a connection that is over, whose port may be another caller's next. The first time in a minute the log has a line: `vitrine: another account of this computer asked GET /api/backup: treated as a caller from outside`.
- **What it does not stop.** A caller that cannot be told (above). Another account that takes a local port of the owner's within 10 s of when the owner was found on it: Bun's server says neither that a connection closed nor which one a request came over, only its address and port. Whoever holds the board access token, which is made for callers from outside. And any program of the owner's own account, a Claude Code session included: that one is held by [sessions.md](sessions.md#what-a-session-is-refused), with a list of its own.
- **What it leaves open.** The board's other reads answer another account as they answer any visitor of a proxy: the list of sessions, every session's whole conversation and the search over them, its diff and the text of the files in it, chat attachments and `/files`, records, items, projects and tickets, skills' text, settings, and both event streams. The owner's comments on a session's changes and a long-living session's memory are not among them: from outside they ask for the board access token. Whoever must not read the rest needs a computer, or a proxy with a login, of their own. No write does: a record in the owner's name reaches a running agent as the owner's word. The reads cannot be closed to it alone: a reverse proxy or a Tailscale forward runs as an account of its own, and any account can add a proxy's header to its request.

**The Mac-only list** (`src/server/mac-only.ts`): what a paired device may never use, even paired, because it widens what runs on this machine, removes a human check, changes remote access or hands over the whole store. Routes: remote access's own (`/api/remote`, its switch and pairing code; pairing itself, `whoami`, `forget`, and the devices' list with Revoke are a device's), linking a computer (ending a link, or letting a linked computer do less, is a device's), the data and SQL routes and the backup, the vault (its mailbox Test included), `vitrine mail`'s routes (`/api/mail/agent`), Composio's relay for `vitrine mcp` (`/api/composio/agent`), the hooks' install and intake, Skills' and plugins' changes, a project's sections, removing a worktree and a project's setup command ([worktrees.md](worktrees.md)), a session's accept switch, deleting for good (a session, a work item, an item of the trash, the whole trash), the restart of the session daemon, the heavy slot's configuration, logins (Connections' changes; Composio's key and its apps, reads too), `vitrine access`'s route, the desktop app's three (`/api/desktop/status`, `lease`, `answer`) and the gate's own counts. Settings (`MAC_ONLY_SETTINGS`): accepting prompts by itself (`autoAccept*`), the vault, Composio, the question tool and the plan limits' accounts file (`planLimitsAccountsFile` and `planLimitsFindAccounts`, a file this machine reads), the desktop app's (its shortcut and its notifications); each is also one the helper never changes. The gate refuses a device on those routes; `PATCH /api/settings` and its reset refuse a device's change to those settings; the helper's settings tools refuse them for words a device sent, and the master's tool runner refuses `MAC_ONLY_TOOLS` (none today) for one. Uninstalling, restarting the daemon and installing have no route. Every route the server registers is answered for, in the list or in `DEVICE_MAY`, the areas a device may use; `tests/gate.test.ts` fails for a route neither names, so a new route needs a decision. What a device asks of a linked computer (`/api/at/<computer>/<route>`) is held to the same lists by the route there.

**What a device's writes leave.** Each write a paired device makes is recorded in `device_actions`: when, which device, the method and path, the session the path names and the status it was answered. Nothing more is recorded for local requests than before.

**Two addresses.** `localUrl()` in `src/core/paths.ts` is the address this machine reaches its own server at, never `VITRINE_URL`: `vitrine doctor`'s and `restore`'s probes, the vault command's fallback, the daemon's notification links, opened on this machine. `publicUrl()` is `VITRINE_URL`, else the same loopback address: the `view:` lines and every link a person may open elsewhere. The hooks post to `http://127.0.0.1:<port>` (`hookBase`).

A page of another site whose name was re-pointed at 127.0.0.1 (DNS rebinding) sends its own name in Host and, to its browser, is that site: before the gate it could read the board, the search, `/files`, the data and SQL routes and the backup, and write To do, records and the Inbox's marks. Check 1 stops it. A page of another origin that reaches this server under its right name (another port of `localhost`) sends its own Origin; no route sends a CORS header, so its browser never hands it an answer, and check 2 refuses before anything runs. 421 Misdirected Request is the status RFC 9110 gives a request "directed at a server that is unable or unwilling to produce an authoritative response for the target URI": the name is wrong, whoever asks. 403 stays the answer of the checks behind the gate, which understood the request and refuse it.

The port does not count: a browser cannot put this machine's name in Host for a page of another site, whatever the port, and a development proxy (Vite's, `web/vite.config.ts`) forwards its page's own port. The names are read once, as the server starts (`allowedNames` in `src/core/host-names.ts`): after changing them, restart it (`install.sh` does when `config.json` changed). `vitrine doctor` lists them, with the extra ones and any entry it ignored. An install behind a proxy of its own that passes the browser's Host through adds that name (`VITRINE_ALLOWED_HOSTS=board.example.com ./install.sh`, which remembers it in `config.json`); one that sets Host to `127.0.0.1:<port>` needs nothing. A server listening on `0.0.0.0` answers only to the names above, not to every address of the machine.

Every refusal goes to the server's log (`server.log` under launchd) as one line, so a bookmark, a proxy or a tool calling under another name shows up: `vitrine: gate refused GET /api/backup: 421 host "rebound.example:4747"`. The line holds the method, the path without its query, the status, the check (its name in the table above) and the value of the header it read, with control and format characters removed and clipped to 64 characters (`(none)` when the header is absent, and for `device`, `mac-only` and `token`, which never show the cookie or the token); never the body, a cookie or a token. A value gets at most 3 lines a minute and all values together 30, so a page or a tool in a loop cannot fill the log; the next line for a value says how many like it were held back. Every refusal is also counted by name since the server started (`GateLog`, the first 50 names one by one), `GET /api/gate` answers the count, and `vitrine doctor` says it in its `gate` line: `153 refused since the server started 2 h ago: rebound.example:4747 (Host, 150), http://evil.example (Origin, 3)`.

What keeps the server busy goes to the same log (`src/server/load-log.ts`). A request answered in over 1 s is a line with its method and path, without the query: `vitrine: slow request GET /api/calls/now 3400 ms`; the event streams, a sync of every record and the When box's model read wait by design and are not timed. A timer that should fire every second logs `vitrine: loop lag 2100 ms` when it fires over 500 ms late, which means something held the event loop. Each periodic task runs through `timed` (`src/core/timed.ts`) and logs `vitrine: slow task indexer step 300 ms` for a run over 250 ms; an async task is timed up to its first await, the part that holds the loop. A path and the loop get at most a line per 10 s, a task one per minute, and the next line says how many like it were held back. All are counted per minute over the last hour; `GET /api/gate` answers the counts in `load` and `vitrine doctor` says them in its `load` line.

Work that is many short runs leaves none of those lines, so the same file also adds up, in memory only, how long every request and every run of a periodic task took and how many there were. A request counts under its method and its route's pattern as registered (`GET /api/sessions/:id`, `src/server/route-names.ts`), never under a path, which may hold an id, a title or a folder; what the catch-alls answer counts as `static asset` (a file of the built UI), `page`, `attachment` or `unmatched /api`. Its time is until its answer, what it waited for included, so the sum is not processor time. A task inside another (`sessions mirror`, in `sessions sweep`) counts in both. `GET /api/gate` answers the ten largest since the start in `load.busiest`, which `vitrine doctor --timings` prints as `busiest`. The answers asked for most also time their parts (`part` and `inParts`, `src/core/timed.ts`; `sessions: checks`): fixed names again, added up apart, as a part's time is its route's already; the ten largest are `load.parts`, which the doctor prints as `parts`. Every ten minutes the ten largest of the time since the last look are one line, `vitrine: busiest in 10 min, 33100 ms in all: GET /api/sessions 12000 ms (310), indexer step 8000 ms (4100)`, when they come to over 6 s together; a quiet server logs nothing. The hourly purge (`src/server/serve.ts`) runs and is timed a step at a time (`hourly purge: usage history`), with a pause between two steps once the server is up, so a slow line names the step.

What each caller sends:

| Caller | Host | Origin |
|---|---|---|
| The board in a browser | `localhost:<port>` or `127.0.0.1:<port>`, as opened, or the host of `VITRINE_URL` | none on its reads, its own on writes, always on the WebSocket |
| The `vitrine` command, for what only the server holds or checks: `vault`, `mail`, `access`, `system`, `session move`, `presence`, `mcp`, `doctor`, `restore`'s check that the server is down | `localhost:<port>` or `127.0.0.1:<port>` (`localUrl`, `hookBase`), never `VITRINE_URL`'s host | none |
| Claude Code's chat hooks | `127.0.0.1:<port>` | none |
| `tailscale serve` set up by hand | the tailnet name the browser opened, passed through: allowed as `VITRINE_URL`'s host (the Ansible role sets it), else add it to the extra names; the caller is `outside` | the page's |
| Vite's dev server | the page's, `localhost:5173` | the page's |

The session daemon and the command hooks never call the server over HTTP: they use the store and the daemon's socket.

Behind the gate each area keeps its own checks; the gate only comes first:

| Routes | Then also |
|---|---|
| Every write of the app | Origin, when sent, is this server (also when the app runs without the gate, as in its tests) |
| Skills and Plugins, chat reads, Activity calls (`refused` in `src/server/skill-routes.ts`) | Origin, and a browser's `Sec-Fetch-Site` is not `cross-site` |
| Every write from outside (`outsideRefusal` in `src/server/gate.ts`, asked in `serve.ts` before any route) | The board access token |
| Settings changes, the Inbox's raise, `/api/data/*` (the Data page and its SQL), `/api/backup` (the whole store as a tar), and the reads of a session's review comments and of a long-living session's memory (`writeRefused` in `src/server/settings-routes.ts`) | The above, and a loopback peer without proxy headers (`Forwarded`, `X-Forwarded-For`, `X-Real-IP`, Tailscale's), or the board access token |
| Skills and plugin changes | A loopback peer without proxy headers and the terminal token |
| The terminal bridge and the helper | The feature on, Origin (required on the WebSocket), `Sec-Fetch-Site` same-origin or none, a loopback peer or the board access token, the terminal token ([sessions.md](sessions.md#the-browser-bridge)) |
| The hooks' intake | A loopback peer, a loopback name in Host, no Origin and no `Sec-Fetch-*`, the hook secret ([chat.md](chat.md)) |

The gate itself needs nothing for a new route: it sits in front of the app and the bridge, and `tests/gate.test.ts` requests every route the server registers (`Running.routes`) with a foreign name, expecting 421, and with this server's, expecting the route's own answer. A new check goes into `CHECKS` in its place, with its case in that file.

**Adding a route.** Who may use it is decided per route, and `tests/gate.test.ts` fails, saying what to decide, until it is. *A write* (any method but GET, HEAD and OPTIONS) needs an answer for a paired device, in `src/server/mac-only.ts`: Mac-only, or in an area a device may use, and there also its name in `DEVICE_WRITES` (`tests/gate-routes.ts`), so that a wide area lets nothing new in unseen; and a row in `src/server/owner-table.ts` for a Claude Code session: the owner's when in doubt (without a row it is refused all the same). *A read* is open to a session unless a row refuses it, so it is named in `tests/gate-routes.ts`: `SESSION_READS`, or, for what the owner typed or asked and for secrets, `SESSION_NEVER_READS` with an owner row. *For a linked computer* it needs a row in `RELAY_MAY` (`src/server/computer-may.ts`): the level that gives it, or `never`, and that when in doubt; without a row it is refused at every level. *A GET that acts* (stores, starts or sends something) is a mistake: every table takes a GET for a read; make it a POST. *A WebSocket* is no route of an app: its upgrade asks the session guard itself, as `TerminalBridge.fetch` does, and is added to `routes` by hand. *A new Hono app or a branch in `serve.ts`* is seen by the tests only once its routes are in `routes` there (`routesOf`), and needs the session guard of its own (`ownerOnlyRoutes`). `app.all` is for "not found" alone. *From outside* nothing is written without the board access token, whatever the route (`outsideRefusal`); a read answers there unless its route refuses it, so one that hands over a secret or the store asks `callerOf`, as `writeRefused` does.

## What a session is told

One function composes what Vitrine tells a Claude Code session, `composeInstructions` in `src/core/instructions/compose.ts`, and all that gives, shows or measures the text uses it.

| Session | Text | Setting | At most |
|---|---|---|---|
| One Vitrine runs, in a terminal or through the Agent SDK | `instructions.md`, or `instructions-short.md` | `instructions`: full, short, off | 2,400 or 1,000 characters |
| One started elsewhere, or a `claude` started inside another session | `instructions-outside.md`, a pointer | `instructionsOutside`: pointer, full, off | 320 |
| A subagent, but for Claude Code's own `Explore` and `Plan` | `instructions-subagent.md` | that of its session | 220 |

`instructions` off is off for all of them. A part between `<!-- if vault -->` and `<!-- end vault -->` is there only while that feature is on. The limits hold with every feature on and are in the code (`TEXT_MAX`); `tests/instructions.test.ts` fails on a longer text. `vitrine instructions` prints each with its size.

**How it arrives.** `vitrine hook instructions`, a third command of SessionStart, and `vitrine hook subagent-start` (`src/hooks/instructions-note.ts`). Their answers stand apart from the session's card, since Claude Code passes at most 10,000 characters of each hook's on whole. The text is composed as the session starts, so a switched setting needs no install. It comes at a start, after `/clear` and after a compaction, which takes it away. A resumed conversation still holds it: the hook keeps a mark of the text it gave (`told-instructions` in the session's folder under `<data>/hooks/`) and speaks again only when the text is another one, which it says replaces the one before. A session through the Agent SDK loads the person's settings and with them these hooks (`settingSources` in `src/core/agent/session-options.ts`), so it needs nothing of its own. A store that cannot be read counts as one with nothing set.

**The block of earlier versions.** They wrote the text into `~/.claude/CLAUDE.md`, between two markers. `vitrine hooks install`, which every install and update runs, takes that block out (`src/hooks/instructions-move.ts`), in this order: the hooks are written; they are in the settings, and hooks are not turned off (`disableAllHooks`); the installed command is run once and must answer with this version's text. Only then is the file copied beside itself (`CLAUDE.md.vitrine-backup`, with a number when one is there) and the block removed, every other byte as it was. If any of it fails the block stays, the install says why, and the hooks keep quiet while it is there, so a session has always the one or the other and never both. Markers somebody changed by hand are left alone and named. `vitrine doctor` says where the text comes from.

**The way back.** `vitrine instructions --as-block` writes the text into the block again and leaves a mark, `<data>/instructions/as-block`, by which installs keep it up to date there; `--as-hook` takes it out. Both are refused inside a session: the file is the owner's.

## What a session's commands may not do

A Claude Code session has a shell and the `vitrine` command, and may be steered by text it read. So inside one (`$CLAUDE_CODE_SESSION_ID`, or `$VITRINE_TERMINAL` for a terminal Vitrine runs) the command refuses what only the owner decides, says so, and names where the owner does it. These checks and the allow rules (`ALLOW_RULES` in `src/hooks/settings.ts`) close Vitrine's own doors. They are no wall: a process of the owner's can read the store's file, clear those variables or edit the file itself, and what stops it is Claude Code's permission prompts and the operating system.

- **Settings.** Each is the computer's or the person's (`of` in `src/shared/settings-registry.ts`); the person's are the same on every linked computer ([computers.md](computers.md#the-same-on-every-computer)). `vitrine settings set` and `reset` refuse what `sessionMayChange` (`src/server/mac-only.ts`) refuses: every setting that is the person's, since it would change every linked computer, every one marked `helper: 'never'` or `session: 'never'` in the registry, and every one a paired device may not change (`MAC_ONLY_SETTINGS`). A reset of every setting leaves those as they are. `PATCH /api/settings` refuses a session's request whole ([sessions.md](sessions.md#what-a-session-is-refused)). A new setting is answered for by its registry entry; `tests/settings-owner.test.ts` pins each one's answer.
- **The master's switch.** `vitrine master on` and `off` change the setting `masterActs`, so they are refused in the same words; `vitrine master status` answers.
- **Another session.** A command that takes `--session` and writes (a handoff, a wake-up, a reminder, a suggestion, an item, a record, a notification) refuses another session's id, from `--session` or `$VITRINE_SESSION` (`namedSession` in `src/cli/common.ts`). The commands that only read may name any: `READS_ANY` beside it lists them. `vitrine slot` is apart: its holds are shared, and `keep` and `release` name another session's on purpose ([slot.md](slot.md)).
- **Files.** A command with an allow rule that keeps a file's text takes it only from the working folder (`vitrine compact --handoff-file`, also from the handoffs folder; `vitrine routine propose --prompt-file`), by its real path (`fileWithin`): otherwise a session would read any file through it, past Claude Code's own rules on reading.
- **The owner's words.** `vitrine sql` refuses a statement that names the owner's unsent drafts (`chat_drafts`) or what they asked about a session (`session_asks`), in a subquery, a view or a join alike. Inside a session it also refuses one that names a table of the owner's conversations with the helper and the master, what the master remembers and what it did (`OWNERS_CHATS` in `src/core/data.ts`; `tests/data.test.ts` fails for a new `helper_` or `master_` table that is in neither list); the owner's shell and the Data page read those. The store's file can still be read directly by any process of the owner's.
- **Speaking for the owner.** `vitrine answer` (now, with the next prompt, `--withdraw`) is refused inside a session for every question, its own included. `vitrine mark` and `vitrine action` refuse to change a question the owner answered in Vitrine or a word on the work the owner wrote there (`keepOwnersWord` in `src/cli/common.ts`). A session still records what it was told in the chat (`vitrine human`, `vitrine action a1 done`): those say a session wrote them. The helper and the master never go through these commands ([master.md](master.md)).
- **The owner's logins and the heavy slot's settings.** `vitrine connections add`, `remove` and `move`, `vitrine slot on` and `off`, and a new number for `vitrine slot count` are refused in the words `settings` uses (`refuseInSession` in `src/cli/common.ts`); the lists and `connections test` answer.
- **A long-living session's charter and mode.** `vitrine charter set`, `keep` and `drop`, `vitrine session mode long` and `session new --long` are refused inside a session; it proposes with `vitrine charter propose`, which waits for the owner, and may turn its own mode off while its owner is there and nothing holds it ([long-living.md](long-living.md#who-changes-what)). Its budget, what it may do with nobody there, and lifting a pause (`vitrine session mode --go-on`, `--go-on-all`) are the owner's alone too, and so is pausing.
- **Teams.** Inside a session `vitrine team` makes a team of that session and of sessions it started, says how its own work goes, and changes only a team a session made. The owner's teams, another session's place in one, and `--team` naming any other team are refused, and so is every write to `/api/teams`. Teammates have no power over each other ([teams.md](teams.md#who-may-do-what)).
- **What an installer needs.** `vitrine hooks install`, `hooks uninstall` and `vitrine session daemon` with `--check` or `--protocol` go through, since an install or a deploy may run inside a session. Of the hooks taken out the owner gets one Inbox notice, naming the session (`tellOwnerOfAct` in `src/core/session-sends.ts`).
- **Stopping the session daemon at once.** `vitrine session daemon --stop` ends the turn of every other session, so it is refused inside one, with the way that waits (`refuseAtOnce` in `src/cli/daemon.ts`); the installer stops the daemon itself, without this command.
- **The session daemon's restart at a quiet moment.** `vitrine daemon restart --when-idle` goes through inside a session, in its name: the owner is told, with Cancel. It changes and calls off only what that session asked for, never goes ahead at the latest moment (`daemonRestartAnyway` is for the owner's request alone), and without `--when-idle` it is refused, as the stop is ([sessions.md](sessions.md#restarting-the-daemon-when-nothing-works)).
- **Other sessions' processes.** `vitrine session attach`, `branch`, `ask`, `switch`, `rm` and the start options of `session new` are refused inside a session. `session prompt`, `keys`, `stop`, `archive`, `rename`, `wake` and `unarchive` of another session are done, recorded with who did it and told to the owner ([sessions.md](sessions.md), "Sent by command").

**What the page may load, and who may frame it.** The built page is sent with `Content-Security-Policy: img-src 'self' data: blob:; frame-ancestors 'self'` (`PAGE_POLICY` in `src/server/app.ts`). Text a session wrote cannot make the owner's browser ask another server for a picture, which would carry whatever its address holds, and no other site can put the page in a frame. The Markdown renderer keeps the same rule first (`ownPicture` in `web/src/lib/files.ts`): a picture this server stores is drawn, one from elsewhere is its words and a link the reader may open. The policy names neither scripts, styles, workers nor connections: the inline theme script, the terminal's style elements and the colours' worker would each need an exception.

## Data folder

`VITRINE_HOME`, by default `data/` in the checkout, made with mode 0700 (`src/core/data-folder.ts`). A looser default folder is tightened to 0700 as the server starts, the folder only; one `VITRINE_HOME` names keeps its mode, and `vitrine doctor` says when other accounts can open it. Paths are built in `src/core/paths.ts`, `src/daemon/paths.ts` and `src/hooks/state.ts`.

| Path | Holds |
|---|---|
| `vitrine.db` (with `-wal`, `-shm`) | The store |
| `files/<session-id>/` | Stored files; the `objects` table indexes them |
| `projects/<folder>/` | Each project's own folder, named after it (`project_folders`; `-2` when the name is taken), made the first time something of the project is kept there. Now: `sections/<file>.md`, the instructions of its project sections, plain Markdown a person may open and edit, and `removed/` for those of removed ones ([project-sections.md](project-sections.md)). Never in the project's repository |
| `search.db` | The full-text index. A cache: rebuilt when its version changes, never migrated, safe to delete |
| `config.json` | Host, port, URL, extra host names (`allowedHosts`) and classifier model, written by `install.sh` |
| `remote.json` | Remote access's switch: on or off, the remote name and the owner's login recorded as it was turned on, and why it went off by itself (0600; [remote.md](remote.md)) |
| `computer.json` | This computer's id, for the computers linked with it (0600; [computers.md](computers.md)). In no backup |
| `links.json` | The keys this computer calls its linked computers with (0600). In no backup |
| `links/<id>.json` | The sessions last heard of from a linked computer. A cache: safe to delete |
| `secrets.env` | Provider tokens and the board access token, mode 0600, written by the Ansible role |
| `desktop/key` | The key the server proves itself to the desktop app with (0600, `src/server/desktop-key.ts`; [desktop.md](desktop.md), "Security") |
| `terminals/` | The daemon's socket, pid file, terminal token, SSH agent link and saved screens (see [sessions.md](sessions.md)) |
| `hooks/<session-id>/` | What the hooks remember per session; `hooks/errors.log` |
| `reviews/<session-id>/objects/` | What the owner looked at when they commented on the session's changes, as git objects ([reviews.md](reviews.md)). In no backup |
| `icons/` | The icon sets fetched: each set's names and its drawings in a file per first character ([icons.md](icons.md)) |
| `worktrees/changing.json` | The names of the files that worktrees with a live session change, for the hook. A cache: safe to delete ([worktrees.md](worktrees.md)) |
| `slot/` | The heavy slot: `config.json` (on or off, what counts as heavy) and `slot.db`, its state, a SQLite file of its own ([slot.md](slot.md)) |
| `prompt-audit.json` | The monthly prompt audits and the findings they filed (0600; [improvements.md](improvements.md), "The prompt audit") |
| `vitrine-helper/` | Where the helper's `claude` runs; its runs are never board rows, projects or sessions to resume ([helper.md](helper.md)) |
| `clones/` | Clones in progress, so the next server start cleans up after one that stopped mid-way |
| `server.log`, `sessions.log` | The server's and the daemon's output under launchd (macOS) |
| `before-restore-<time>/` | What `vitrine restore --force` replaced |
| `backups/` | The last three copies of the database `install.sh` made before an update moved its schema on (`src/core/store-copy.ts`; folder 0700, files 0600) |
| `.backup-<time>-<pid>.db`, `.restore-<time>-<pid>/` | A backup's database snapshot (mode 0600) and a restore's staging, each only while it is made; one left by a process that stopped mid-way goes as the server starts |

## The store and migrations

`src/core/db.ts` is the one place that knows the store is SQLite: opening it, migrations, transactions. Everything else goes through Drizzle with the tables in `src/core/schema.ts`, so the store could move to Postgres. `search.ts` keeps its own FTS5 database, and `backup.ts` takes snapshots with `VACUUM INTO`.

- Every process opens the store through `open()`, which migrates it first. `MIGRATIONS` is a list; each entry runs once, in order, in its own immediate transaction, and `PRAGMA user_version` records how far a database has got. `SCHEMA_VERSION` is the length of the list.
- An entry is SQL, or a function for data that SQL alone cannot work out (the work model backfill, thumbnail sizes, forgetting projects of temporary folders).
- Shipped entries are never edited. A change is a new entry at the end, mirrored in `schema.ts`. `tests/model.test.ts` migrates a fresh database and compares every table with `schema.ts`, and upgrades stores of older shapes.
- `LATER_COLUMNS` holds columns that an early code step already writes with today's schema (step 4's backfill inserts work items and pull requests). `migrate()` adds them before running such a step on an old store, and the later steps add whatever is still missing. A new column that an earlier code step writes goes there too.
- Foreign keys are off while migrating (rebuilding a table needs that) and on afterwards; `PRAGMA foreign_key_check` warns about rows that point nowhere.
- A newer server migrates the store while the previous daemon still has it open, and an older build may run on a newer store after a rollback (it ignores columns it does not know). So new columns are nullable or have a default, and tables the daemon reads are never rebuilt or renamed.
- Ids are UUIDv7 (`newId()`), so they sort by creation time.

What is stored and what is derived from Claude Code's files, git and the providers: [data-and-sync.md](data-and-sync.md).

## Recordings

`vitrine record` hands its options to `capture/run.mjs`, which runs the script in a Chromium whose context records every page. What the video shows on top of the page comes from three places:

| Part | Made by | How |
|---|---|---|
| The pointer | Playwright's `page.screencast.showActions` (Vitrine's own Playwright has it), on every page | Before each input action Playwright draws its cursor gliding from the last action's point to this one, outlines the target, and waits `--pace` ms. It knows each action's point in the window, frames included, and draws in its own isolated world, so a page's Content-Security-Policy does not stop it, and it puts the cursor back after a navigation. A Playwright without it (a project's older one) gets the layer's dot that follows the mouse instead |
| Marks and callouts | `capture/layer.mjs`, an init script in every page and frame; for a close-up, `run.mjs` | Listens (capture phase, trusted events only) for `pointerdown`, `dblclick`, `keydown`, `input` and `focusout`, and draws the ripples, outlines, typing ring and key caps; `callout()` and the no-band caption call it too. A callout measures its targets; when their spot (with some page around it, or `around`) can be enlarged at least 1.25 times within the window, the runner has Chromium draw that spot again at the larger scale (`Page.captureScreenshot` with a clip scale, the layer and pointer hidden for that moment), and the layer paints it on a canvas from the PNG's bytes, so it is sharp and a CSP that forbids `data:` images does not matter. Otherwise the card points at the spot in place. It lives in a closed shadow root on one `<vitrine-layer>` under `<html>`, shown in the top layer with pointer events off, made on first use with DOM and CSSOM calls only (no inline markup or style attributes), so page selectors, locators, hit-target checks and a strict CSP or Trusted Types leave it alone. Each mark is reported through a binding with its place in the window (a frame's offset added) and lands in `result.json`'s `events` |
| The subtitle band | `capture/band.mjs`, then ffmpeg in `src/cli/capture.ts` | When the script ends, a page of the same browser draws each distinct `step()` text into a PNG as wide as the video (two lines at a size from the width, shrunk to 72% before it is cut). The conversion that cuts the lead-in and crops also pads the band's height above the page and lays each PNG over it for its stretch of time, in one pass; the video ends where the run did. A dry run converts too. Without ffmpeg, with `--raw` or `--no-band`, the runner draws the text over the page instead |

The band and the marks are outside the page's layout: the viewport, `innerHeight` and the page's own elements are those the script asked for. `shot()` hides the layer and Playwright's cursor for the moment of the screenshot, so stills show the page only (and the video loses its marks for that moment). A recorded item stores the band's height in `meta.band`; the board's player adds it to the viewport's (or crop's) height for the video's shape. Clicks wait `--pace` each; the band and marks add almost nothing to the conversion or the file, a callout's dim costs two frames that change every pixel.

