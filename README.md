# Vitrine

A local board of Claude Code sessions and what each one produced: videos, screenshots, diagrams, files and links. Agents publish with the `vitrine` command; you look at the result in a browser instead of reading a report.

## Parts

| Part | Where | Notes |
|---|---|---|
| Database | `data/vitrine.db` | SQLite: `sessions`, `items`, `objects` |
| File store | `data/files/<session-id>/` | Plain files, indexed by the `objects` table. Images get a JPEG thumbnail, videos a poster |
| Command | `src/cli/`, built to `dist/vitrine` | TypeScript on Bun, compiled to one binary. Writes to the store directly |
| Core | `src/core/` | Store, Claude Code session sync, ffmpeg helpers. Drizzle on `bun:sqlite` |
| Server | `src/server/`, run by `vitrine serve` | Hono: JSON API, live updates over server-sent events, files with range requests, the built UI |
| UI | `web/`, built to `web/dist` | React and Vite. Mermaid draws diagrams in the browser |
| Shared types | `src/shared/types.ts` | The contract between the server and the UI |
| Capture | `capture/run.mjs` | Headless Chromium through Playwright under Node, for `record` and `shot` |
| Agent instructions | `instructions.md`, `skills/` | Installed into `~/.claude` by `install.sh` |
| Ansible | `ansible/`, run by `./deploy` | Installs on this or other machines, with secrets from an encrypted vault |

## Install on a machine

Two ways to the same install. Both are safe to run again: they change only what differs, so run them again after moving or updating the folder.

| Way | Command | For |
|---|---|---|
| `install.sh` | `./install.sh` | This machine, without secrets |
| Ansible | `./deploy` | This machine with secrets, or other machines over SSH. Runs `install.sh` for the shared steps |

### install.sh

```bash
git clone https://github.com/hexrw/vitrine && cd vitrine
./install.sh
vitrine setup-browser       # once: Vitrine's own Playwright and Chromium, for record and shot
vitrine import-history      # optional: add the last 30 days of sessions
```

`install.sh` builds when the sources changed since the last build (the packages, the UI into `web/dist`, the command into `dist/vitrine`), links `vitrine` into `~/.local/bin`, links the three skills into `~/.claude/skills`, writes a marked block into `~/.claude/CLAUDE.md`, and runs `dist/vitrine serve` as a launchd agent (macOS) or a systemd user unit (Linux). It prints a `changed:` line for each change.

| Flag | Does |
|---|---|
| `--no-build` | Uses what is already built in `dist/` and `web/dist/` |
| `--rebuild` | Builds even when the sources did not change |
| `--no-service` | Everything except the server |
| `--no-instructions` | Leaves `~/.claude/CLAUDE.md` alone: no Vitrine block written, updated or removed |
| `--dry-run` | Changes nothing; prints what would change |
| `--uninstall` | Removes this folder's links, the CLAUDE.md block and its server. Keeps `data/` |

Needs `bun` 1.3 or newer. `record` and `shot` also need `node`; `setup-browser` runs `bun install` here and downloads the Chromium of the Playwright version pinned in `package.json`, unless it is already cached. Without it, the Playwright of the project the command runs from is tried, with the installed Google Chrome as the browser. `ffmpeg` adds thumbnails, posters, video lengths, cropping and smaller videos.

### Ansible

```bash
git clone https://github.com/hexrw/vitrine && cd vitrine
./deploy --check --diff     # what would change
./deploy                    # this machine, from this checkout
./deploy -l server          # a machine listed in ansible/inventory.yml, over SSH
./deploy system -K          # optional, Linux, sudo: ffmpeg, Chromium's libraries, linger
```

Needs `ansible-core` on the machine running it, and the vault password. On another machine the role installs Bun when it is missing, clones the repo into `~/vitrine` at `vitrine_version`, writes the secrets and, with `vitrine_tailscale_serve`, serves the board on the tailnet. Every path, port, URL, version and switch is a role variable, so another playbook can install it for several users on one machine. Variables, vault commands and the home-server example: [`ansible/README.md`](ansible/README.md).

### Secrets

Tokens for the integrations Vitrine is getting: a GitHub token, a GitLab token and URL, a Jira URL, account email and API token, and a board access token for a login when the board is not bound to loopback. Nothing uses them yet.

| Step | Where |
|---|---|
| Kept | `ansible/group_vars/all/vault.yml`, encrypted with ansible-vault and committed. CI fails when it is not encrypted |
| Vault password | `$VITRINE_VAULT_PASSWORD`, else the macOS Keychain item `vitrine-ansible-vault`, else `~/.config/vitrine/vault-password` |
| On the machine | `data/secrets.env`, mode 0600, only the secrets that are set. Never printed by the playbook |
| Read | At each use; a variable in the environment (`VITRINE_GITHUB_TOKEN` and so on) wins over the file. `vitrine doctor` shows which are set, never the values |

Change one with `cd ansible && ansible-vault edit group_vars/all/vault.yml`, then `./deploy`.

## On a server

```bash
VITRINE_URL=https://my-server.my-tailnet.ts.net ./install.sh   # listens on 127.0.0.1:4747
vitrine setup-browser                                          # Playwright and Chromium, no sudo
```

Once, as an admin with sudo (`./deploy system -K` does the first two):

```bash
sudo npx playwright install-deps chromium   # in the Vitrine folder: Chromium's system libraries
sudo loginctl enable-linger "$USER"         # keep the server up while logged out
sudo tailscale serve --bg 4747              # the board on the tailnet, over HTTPS
```

The board has no login. Keep it on `127.0.0.1`, the default, and let something that decides who gets in sit in front of it: `tailscale serve` on a tailnet, or a reverse proxy (Caddy, nginx) with authentication. Never set `VITRINE_HOST` to `0.0.0.0` or a LAN address. `VITRINE_URL` is the address printed to agents and opened by you. Everything is headless; `vitrine open` prints the address when there is no display.

The systemd user unit restarts the server when it fails (`Restart=on-failure`, after 5 s) and gets a `PATH` with the folders `bun`, `node` and `ffmpeg` were found in at install time.

To move an existing board, copy the whole folder including `data/` and run `./install.sh` there.

## Use

```bash
vitrine record flow.mjs --url http://localhost:3000 -t "Checkout with a coupon" --dry-run
vitrine record flow.mjs --url http://localhost:3000 -t "Checkout with a coupon"
vitrine shot --url http://localhost:3000 -t "Header on a phone" --selector header --viewport 390x844
vitrine add report.pdf errors.log -t "Generated contract" -t "API log of the save" -c "Page 3; line 12."
vitrine batch manifest.json  # many items from one JSON manifest, all or nothing
vitrine diagram flow.mmd -t "Request path"
vitrine link https://github.com/org/repo/pull/1 -t "Pull request"   # also sets the session's PR
vitrine summary "What changed and how it ended."
vitrine ls                   # the items, then what the page still lacks
vitrine edit 12 -c "What to look at."
vitrine open                 # this session's page, <VITRINE_URL>/s/<session-id>
vitrine --help               # every command; vitrine <command> --help for its options
```

The session comes from `--session`, `$VITRINE_SESSION` or `$CLAUDE_CODE_SESSION_ID`. `--section NAME` groups items under a heading on the page, such as "Before" and "After". The server watches `~/.claude/sessions` for sessions and their state (working, waiting on you, idle, ended) and pushes every change to open pages.

`record` and `shot` run a Playwright script, so a QA script can be the capture: its `console.log` output prints in the command's output, `--profile DIR` keeps a login between runs, `--nav-timeout` and `--action-timeout` give a slow dev server time, and `--dry-run` runs everything, publishes nothing and keeps the captures in a temp folder. Iterate with `--dry-run`, then run the same command without it.

| Upkeep | Does |
|---|---|
| `vitrine doctor` | Checks folders, store, server, built UI, Bun, Node, ffmpeg and Playwright, and what this session's page lacks |
| `vitrine reindex` | Gives images stored before thumbnails existed their thumbnail and size |
| `vitrine sync` | Reads Claude Code's live session files once |
| `vitrine import-history` | Adds past sessions from Claude Code transcripts (`--days 30`) |

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `VITRINE_HOME` | `<repo>/data` | Database, files and `secrets.env`. `install.sh` links `<repo>/data` to a folder elsewhere |
| `VITRINE_BIN_DIR` | `~/.local/bin` | Where `install.sh` links `vitrine` |
| `CLAUDE_CONFIG_DIR` | `~/.claude` | Claude Code's folder: sessions, skills, `CLAUDE.md` |
| `VITRINE_HOST` / `VITRINE_PORT` | `127.0.0.1` / `4747` | Where the server listens |
| `VITRINE_URL` | `http://localhost:<port>` | Address shown to agents |
| `VITRINE_ROOT` | the folder holding `dist/vitrine` | Where `web/dist` and `capture/` are found |
| `VITRINE_PLAYWRIGHT_FROM` | none | A project whose Playwright to use instead of Vitrine's own |
| `VITRINE_CHANNEL` | none | Browser channel to try first, such as `chrome` |
| `VITRINE_GITHUB_TOKEN`, `VITRINE_GITLAB_TOKEN`, `VITRINE_GITLAB_URL`, `VITRINE_JIRA_URL`, `VITRINE_JIRA_EMAIL`, `VITRINE_JIRA_TOKEN`, `VITRINE_BOARD_TOKEN` | `data/secrets.env` | Secrets; the environment wins over the file |

`install.sh` saves host, port and URL in `data/config.json`.

## Development

```bash
bun install && (cd web && bun install)
bun src/cli/main.ts --help          # the command, from source
VITRINE_PORT=4748 bun src/server/serve.ts   # the API the dev UI talks to
cd web && bun run dev               # the UI with hot reload, in a second terminal
bun test tests/cli.test.ts          # one test file (also batch, capture, store, server, sessions, secrets)
bun run build                       # web/dist and dist/vitrine
```

CI runs Biome, the typecheck, every test and the UI build on each pull request.
