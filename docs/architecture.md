# Architecture

Vitrine is one Bun program (`src/cli/main.ts`, compiled to `dist/vitrine` by `scripts/build-bin` with the Bun `package.json` pins) that runs in several roles, and a React app that the web server hands out from `web/dist`. `scripts/pinned-bun` runs that Bun from `node_modules`; `src/core/bun-version.ts` works out what `vitrine --version` and `vitrine doctor` say about it.

## Processes

| Process | Started as | Code | Job |
|---|---|---|---|
| Web server | `vitrine serve`; launchd `com.vitrine.server` or systemd `vitrine.service` | `src/server/` | JSON API, server-sent events (`/api/events`), stored files with range requests, the built web app. Mirrors Claude Code's live sessions, runs the indexer and the provider sync, relays hosted sessions to the daemon |
| Session daemon | `vitrine session daemon`; launchd `com.vitrine.sessions` or systemd `vitrine-sessions.service` | `src/daemon/` | One pseudo-terminal per hosted session, its screen kept in a headless xterm.js, the viewers attached to it. Serves a Unix socket |
| Command | `vitrine <command>`, run by agents and people | `src/cli/` | Publishes items and records straight into the store, runs captures, talks to the daemon for `vitrine session ...` |
| Hooks | Claude Code, through `vitrine hook session-start`, `prompt`, `post-tool`; `pre-tool` and `session-end` while the heavy slot is on | `src/cli/hook.ts`, `src/cli/slot-hook.ts`, `src/hooks/` | Short-lived. Inject a session's card, start the classifier, remind about changes outside version control, tell a hosted session's record its Claude session id; grant or refuse the heavy slot ([slot.md](slot.md)). Never fail a command, always exit 0; failures go to `<data>/hooks/errors.log` |
| Classifier | the `prompt` hook, detached | `src/core/classify.ts` | One `claude -p` call that picks a session's task type |
| Helper | the web server, one per owner message | `src/server/helper/`, `src/core/agent/` | One `claude` process through the Agent SDK per message, resumed by session id, closed when the answer ends; Vitrine's tools run in the server ([helper.md](helper.md)) |
| Capture | `vitrine shot`, `vitrine record` | `src/cli/capture.ts`, `capture/` (`run.mjs`, `layer.mjs`, `band.mjs`) | Node and Playwright drive a headless Chromium; the command converts and publishes what it made ([Recordings](#recordings)) |

```mermaid
flowchart LR
  browser["Browser: the web app"] -->|"HTTP, events, one WebSocket per open terminal"| server["Web server"]
  server -->|"Unix socket"| daemon["Session daemon"]
  cli["vitrine command"] -->|"Unix socket"| daemon
  daemon -->|"PTY"| claude["claude in a login shell"]
  claude -->|"SessionStart and other hooks"| hooks["vitrine hook"]
  hooks -->|"detached"| classifier["Classifier: claude -p"]
  server --> store[("data/vitrine.db and data/files")]
  daemon --> store
  cli --> store
  hooks --> store
  server -.->|"reads"| claudedir["Claude Code's folder: live session files, transcripts"]
  daemon -.->|"reads"| claudedir
  cli -.->|"reads"| claudedir
  server -->|"read-only HTTPS"| providers["GitHub, GitLab, Jira"]
  cli -->|"read-only HTTPS: vitrine sync --providers"| providers
  cli -->|"node"| capture["capture/run.mjs and Chromium"]
```

What talks to what:

- The command and the hooks write to the store themselves. The store is SQLite in WAL mode with a 15 s busy timeout, so several processes write to it. A transaction that writes begins with BEGIN IMMEDIATE (`atomic`): one begun as a reader fails at once with "database is locked" when another process wrote before its first write, whatever the timeout. The server notices writes by others through `PRAGMA data_version`, which it polls once a second while a browser holds the event stream open, and then tells the pages what changed.
- A session's tool calls (the Activity panel) are read from its transcripts only when a page asks, from where the last read stopped (`src/core/calls.ts`); nothing reads them while no page is open.
- With no browser connected the server does almost nothing: a file watcher on Claude Code's sessions folder and a sweep every 15 s for processes that died (`src/server/serve.ts`, `tests/idle.test.ts`).
- The server never owns a terminal. It relays REST calls and terminal WebSockets to the daemon's socket (`src/server/terminals.ts`), so restarting or rebuilding the server leaves every terminal running. Without a daemon it answers the list from the store and refuses actions with 503.
- The daemon writes the `hosted_sessions` rows and reads Claude Code's live session files for each running session's status. The hosted terminal's own SessionStart hook writes the Claude session id into the record directly.
- Provider requests are reads only, through one HTTP client (`src/core/providers/http.ts`). The server's background sync makes them, and so does `vitrine sync --providers`.
- The command also reads Claude Code's folder: `vitrine sync` and `import-history`, and `vitrine session wait` and `prompt --wait` for Claude's status.
- No process waits on a synchronous spawn. A command the server, the daemon, a hook or the `vitrine` command waits for (git, `ffmpeg`, a token helper, `ps`, the installed binary) runs through `runCommand` in `src/core/run.ts`: an awaited child in a process group of its own, stopped with that group when its deadline passes. A few older call sites still call `Bun.spawn` and handle the wait themselves: `git()` in `src/core/diff.ts`, the classifier, the Data page's query, the capture runner. `tests/no-blocking-spawn.test.ts` fails on any synchronous spawn.

## Data folder

`VITRINE_HOME`, by default `data/` in the checkout, mode 0700. Paths are built in `src/core/paths.ts`, `src/daemon/paths.ts` and `src/hooks/state.ts`.

| Path | Holds |
|---|---|
| `vitrine.db` (with `-wal`, `-shm`) | The store |
| `files/<session-id>/` | Stored files; the `objects` table indexes them |
| `search.db` | The full-text index. A cache: rebuilt when its version changes, never migrated, safe to delete |
| `config.json` | Host, port, URL and classifier model, written by `install.sh` |
| `secrets.env` | Provider tokens and the board access token, mode 0600, written by the Ansible role |
| `terminals/` | The daemon's socket, pid file, terminal token, SSH agent link and saved screens (see [sessions.md](sessions.md)) |
| `hooks/<session-id>/` | What the hooks remember per session; `hooks/errors.log` |
| `slot/` | The heavy slot: `config.json` (on or off, what counts as heavy) and `slot.db`, its state, a SQLite file of its own ([slot.md](slot.md)) |
| `vitrine-helper/` | Where the helper's `claude` runs; its runs are never board rows, projects or sessions to resume ([helper.md](helper.md)) |
| `clones/` | Clones in progress, so the next server start cleans up after one that stopped mid-way |
| `server.log`, `sessions.log` | The server's and the daemon's output under launchd (macOS) |
| `before-restore-<time>/` | What `vitrine restore --force` replaced |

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

