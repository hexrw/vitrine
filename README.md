# Vitrine

A local board of Claude Code sessions and what each one produced: videos, screenshots, diagrams, files and links. Agents publish with the `vitrine` command; you look at the result in a browser instead of reading a report.

## Parts

| Part | Where | Notes |
|---|---|---|
| Database | `data/vitrine.db` | SQLite: `sessions`, `items`, `objects` |
| File store | `data/files/<session-id>/` | Plain files, indexed by the `objects` table |
| Command | `bin/vitrine` | Python 3 standard library, writes to the store directly |
| Capture | `capture/run.mjs` | Headless Chrome through Playwright, for `record` and `shot` |
| Server | `vitrine serve` | Standard library HTTP server: UI, JSON API, files with range requests |
| UI | `ui/` | Plain HTML, CSS and JavaScript, no build step. Mermaid is vendored |
| Agent instructions | `instructions.md`, `skills/` | Installed into `~/.claude` by `install.sh` |

## Install

```bash
git clone https://github.com/hexrw/vitrine && cd vitrine
./install.sh
vitrine setup-browser       # once: Vitrine's own Playwright and Chromium, for record and shot
vitrine import-history      # optional: add the last 30 days of sessions
```

`install.sh` links `vitrine` into `~/.local/bin`, links the three skills into `~/.claude/skills`, writes a marked block into `~/.claude/CLAUDE.md`, and starts the server as a launchd agent (macOS) or a systemd user unit (Linux). Run it again after moving or updating the folder. `./install.sh --uninstall` undoes all of it and keeps `data/`.

Needs `python3` (3.8 or newer). `record` and `shot` also need `node`; `setup-browser` installs the Playwright version pinned in `package.json` into this folder and downloads its Chromium if it is not already cached. Without it, the Playwright of the project the command runs from is tried, with the installed Google Chrome as the browser. `ffmpeg` adds cropping, posters and smaller files.

## On a server

```bash
VITRINE_HOST=0.0.0.0 VITRINE_URL=http://my-server:4747 ./install.sh
vitrine setup-browser --with-deps    # Playwright, Chromium and its system packages
sudo loginctl enable-linger "$USER"  # keep the server up while logged out
```

`VITRINE_URL` is the address printed to agents and opened by you. There is no login, so listen on a private interface only (a Tailscale address, or `127.0.0.1` behind `tailscale serve`). Everything is headless.

To move an existing board, copy the whole folder including `data/` and run `./install.sh` there.

## Use

```bash
vitrine record flow.mjs --url http://localhost:3000 -t "Checkout flow"
vitrine shot --url http://localhost:3000 -t "Home page" --selector header
vitrine add report.pdf errors.log
vitrine diagram flow.mmd -t "Request path"
vitrine link https://github.com/org/repo/pull/1 -t "Pull request"
vitrine summary "What changed and how it ended."
vitrine open                 # this session's page
vitrine --help
```

The session comes from `$CLAUDE_CODE_SESSION_ID`, or `--session`. Sessions and their state (working, waiting on you, idle, ended) are read from `~/.claude/sessions` whenever the UI asks.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `VITRINE_HOME` | `<repo>/data` | Database and files |
| `VITRINE_HOST` / `VITRINE_PORT` | `127.0.0.1` / `4747` | Where the server listens |
| `VITRINE_URL` | `http://localhost:<port>` | Address shown to agents |
| `VITRINE_PLAYWRIGHT_FROM` | none | A project whose Playwright to use instead of Vitrine's own |
| `VITRINE_CHANNEL` | none | Browser channel to try first, such as `chrome` |

`install.sh` saves host, port and URL in `data/config.json`.

## Tests

```bash
python3 -m unittest tests.test_smoke
```
