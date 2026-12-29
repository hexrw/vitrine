# Vitrine

Vitrine is a page on your own computer for your Claude Code sessions: it runs them, each in its own terminal that keeps going when you close the browser, and it shows what each one did. You look at the result (videos, screenshots, diagrams, files and links) and answer its questions there, in place of reading a report in a terminal.

**You need** a Mac or a Linux machine that you alone use, Bun 1.3 or newer, git, and Claude Code 2.1.326 or newer, logged in ([how to check each](#before-you-start)).

Three things to know before you install:

- **It writes into Claude Code's own files:** instructions, skills, hooks, allow rules and a tool, besides a command and two background services. The install prints the list with your real paths and asks before it writes any of it; `./install.sh --uninstall` takes it out again ([the list](#what-it-changes-on-your-machine)).
- **It uses a little of your Claude plan:** a small model reads the first prompts of each new session, and once a month Claude Code audits your instructions, usually for a dollar or two ([what runs by itself, and how to turn it off](#what-runs-by-itself)).
- **The page has no password,** and it holds what your sessions did, any secret on their screens too. Install it only on a computer that you alone use ([read this before you install](#read-this-before-you-install)).

Then, in a terminal:

```bash
git clone https://github.com/hexrw/vitrine && cd vitrine && ./install.sh
```

`vitrine open` opens the page. Your first ten minutes there, step by step: [Start here](guide/start/start-here.md). The install in detail, with its flags: [Install on a machine](#install-on-a-machine).

## Read this before you install

- Vitrine runs on your computer, under your user account, for you alone.
- It adds instructions, skills, hooks, allow rules and a tool to Claude Code. Every Claude Code session you run on this computer reads the instructions, also the ones you start outside Vitrine, so each one uses slightly more of your plan.
- It keeps a local copy of what your sessions did, in `data/` in this folder. That includes any secret that was shown on their screens.
- The page has no password. Anyone who can use your user account can read it and type into your sessions, and typing into a session runs commands as you.
- Another user account on the same computer can change nothing without the board access token ([On a server](#on-a-server)), and gets no terminal, vault, mailbox, SQL page or backup. It can still open the page's address and read the rest: every session with its whole conversation, its changes and the text of the files in them, attachments and published files, records, projects and tickets, skills, settings, and the live updates. When Vitrine cannot tell whose request it is, it lets it in ([From the browser](#from-the-browser)). So install Vitrine only on a computer that you alone use.
- Remote access is off until you turn it on. A paired phone can then do nearly everything your keyboard can, so pair only your own devices and revoke one you lose ([docs/remote.md](docs/remote.md#what-a-device-can-and-cannot-do)).
- The vault is off until you turn it on. While it is unlocked, a program running as you that sets out to get at it can, and your sessions run as you ([docs/vault.md](docs/vault.md#limits)).

## Install on a machine

Install with `./install.sh`, on your own Mac or Linux machine, with your own Claude Code. The Ansible deploy is for the repository's own machines ([below](#for-the-repositorys-own-deploy)).

Supported systems: macOS and Linux, where `install.sh` runs the two services as launchd agents or as systemd user units; Windows is not supported. macOS gets most of the use, so on Linux the desktop parts (notifications through `notify-send`, screenshots and recordings with Chromium's system libraries) and the services on a desktop session rather than a server are the least tested.

### Before you start

| Need | Why | Check or get it |
|---|---|---|
| macOS or Linux | The services are launchd agents or systemd user units | On Linux: `systemctl --user show-environment`. When it does not answer (a container, a login without a session, WSL without systemd), the install leaves the services out and you run `vitrine serve` and `vitrine session daemon` yourself |
| Bun 1.3 or newer | Runs the install; the build fetches the exact Bun `package.json` pins | `bun --version`; `curl -fsSL https://bun.sh/install \| bash` |
| Claude Code 2.1.326 or newer, logged in | The sessions Vitrine shows and runs, and the small model calls below | `claude --version`; run `claude` once to log in. The install warns when it is missing or too old, and `vitrine doctor` has a line about it |
| git | To clone and update this folder | `git --version` |
| Node | Only for screenshots and recordings (`vitrine shot`, `vitrine record`) | `node --version` |
| ffmpeg (optional) | Thumbnails, posters, video lengths, cropping and smaller videos | `ffmpeg -version` |
| `~/.local/bin` on your PATH | Where the `vitrine` command goes | The install prints the line to add when it is missing |

### Install

```bash
git clone https://github.com/hexrw/vitrine && cd vitrine
./install.sh
```

The install builds first, inside this folder (the first build takes a while). Then it lists everything it will write outside the folder, with your real paths (the next section), and asks `Continue? [y/N]`. Nothing outside the folder is written before you answer yes. Without a terminal (a script, a provisioning tool) it stops with exit 2 unless you pass `--yes`. At the end it waits up to 15 seconds for the server to answer: when it does not, the install says so, with the commonest causes (another program on the port, what the server's log says) and exit status 3. Then it prints the page's address (`http://localhost:4747` by default), the first step there, and the commands to try:

```bash
vitrine open                # the page in your browser
vitrine import-history      # optional: add the last 30 days of sessions
vitrine setup-browser       # once: Vitrine's own Playwright and Chromium, for record and shot
vitrine doctor              # checks the install
```

| Flag | Does |
|---|---|
| `--yes` | Goes ahead without asking (also `VITRINE_INSTALL_YES=1`) |
| `--no-build` | Uses what is already built in `dist/` and `web/dist/` |
| `--rebuild` | Builds even when the sources did not change |
| `--no-service` | Everything except the server and the session daemon |
| `--no-sessions` | Everything except the session daemon |
| `--restart-sessions` | Restarts the session daemon even when nothing requires it, so it runs the new build; its running sessions end and come back sleeping |
| `--no-instructions` | No Vitrine block in `~/.claude/CLAUDE.md`, now and after updates: turns the setting **Instructions for Claude** off, and takes out a block that is there. With `--uninstall` it leaves that block |
| `--no-hooks` | Leaves `~/.claude/settings.json` and the `ask_owner` entry alone: no Vitrine hooks or rules added, updated or removed |
| `--desktop` | Also builds the desktop app, a window of its own for the page ([docs/desktop.md](docs/desktop.md)); needs Rust. Remembered for the next updates |
| `--dry-run` | Changes nothing and asks nothing; prints a `would change:` line for each change, and how to go on |
| `--uninstall` | Removes what the install wrote outside this folder (below). Keeps your data |

It prints a `changed:` line for each change and is safe to run again: it changes only what differs. `./install.sh --help` lists the flags and the settings it reads from the environment ([Settings](#settings)). `setup-browser` runs `bun install` here and downloads the Chromium of the Playwright version pinned in `package.json`, unless it is already cached; without it, the Playwright of the project the command runs from is tried, with the installed Google Chrome as the browser.

### What it changes on your machine

Outside this folder, and only after you say yes. The install prints this list with your real paths before it asks; an update lists only what changes.

| What | Where | Why |
|---|---|---|
| The `vitrine` command | `~/.local/bin/vitrine`, a link to `dist/vitrine` (`VITRINE_BIN_DIR` moves it) | You and your sessions run it |
| Skills | One link per folder of `skills/` in `~/.claude/skills` | They teach Claude Code how to publish, record, ask and keep the card |
| Instructions | A marked block in `~/.claude/CLAUDE.md`, from `instructions.md`: about a dozen short rules (look in Vitrine before saying something is missing, show the work on the session's page, keep its card, ask, verify); the lines about the vault, the mailboxes, the heavy slot, improvements and the question tool only while each is on, written again when one is switched. **Instructions for Claude** (Settings, Sessions) makes it short (only what Vitrine's own features need) or takes it out, at any time | Every Claude Code session on this machine reads it; the skills it names carry the detail |
| Hooks and allow rules | `~/.claude/settings.json`, copied first to `settings.json.vitrine-backup` | Listed below. Everything else in the file stays as it was |
| The `ask_owner` tool | A user-scope MCP server named `vitrine` in `~/.claude.json` (`claude mcp add --scope user`) | Sessions ask you questions on the board ([docs/questions.md](docs/questions.md)) |
| Two background services | launchd agents `com.vitrine.server` and `com.vitrine.sessions` in `~/Library/LaunchAgents` (macOS); systemd user units `vitrine.service` and `vitrine-sessions.service` in `~/.config/systemd/user`, or under `XDG_CONFIG_HOME` when that is set (Linux) | The web app at `http://localhost:4747` (it opens on Sessions; the board is Everything, `/everything`), listening on `127.0.0.1:4747` only ([On a server](#on-a-server)), and the terminals of the sessions Vitrine runs |
| Your data | `data/` in this folder (`VITRINE_HOME` moves it) | The database, files, settings and logs |

The task-type classifier sends each session's first prompts to a small model (`haiku` by default) through your own `claude` login, so it counts against your Claude plan. Turn it off in Settings (Sessions, Task-type classifier) or with `vitrine settings set classifier off`; `VITRINE_CLASSIFIER_MODEL=off ./install.sh` keeps it off whatever the setting says. `vitrine doctor` says whether it is on.

Hooks in `settings.json`. The command hooks run `~/.local/bin/vitrine hook <name>` and are marked by that command, so installing again changes nothing and uninstalling removes only them; the `http` hooks post to the board with a secret of their own (`<data>/hooks/token`), and a board that is down makes them fail silently.

| Hook | What it is for |
|---|---|
| `SessionStart` | The session's card, also after compaction, with its handoff; for a long-living session its charter and playbook, in an answer of their own ([docs/long-living.md](docs/long-living.md)) |
| `UserPromptSubmit` | Your answers waiting for the next prompt, the task-type classifier, compaction reminders |
| `PostToolUse` | On Bash, file edits and MCP tools: reminders to record changes outside version control and how the work was confirmed, an icon, compaction reminders |
| `PostToolUseFailure` | On Bash: the same command failing again and again ([docs/improvements.md](docs/improvements.md)) |
| `Stop` | A compaction reminder that went unanswered ([Self-compaction](#self-compaction)) |
| `MessageDisplay` | `http`: the chat view's lines ([docs/chat.md](docs/chat.md)) |
| `PermissionRequest` | `http`: permission prompts answered from the board ([docs/chat.md](docs/chat.md)) |
| `PreToolUse` | On `AskUserQuestion` while the question tool is on (the default); on Bash while "Coordinate heavy commands" is on ([Heavy commands](#heavy-commands)), or while a session is long-living, for what it may not do with nobody there ([docs/long-living.md](docs/long-living.md#the-guard)) |
| `SessionEnd` | Frees a session's heavy slot; only while "Coordinate heavy commands" is on |

Allow rules in `permissions.allow`, so a session does these without a permission prompt:

| Allow rule | Lets a session |
|---|---|
| `Bash(vitrine compact *)` | Compact itself with a handoff ([Self-compaction](#self-compaction)) |
| `Bash(vitrine wake *)` | Ask to be woken later ([Wake-ups](#wake-ups)) |
| `Bash(vitrine session sleep *)` | Put itself to sleep once its turn has ended; the command takes no other session |
| `Bash(vitrine session archive --why *)` | Archive itself once its turn has ended; `--why` is refused with another session's id, and `session archive <id>` and `session stop` have no rule |
| `Bash(vitrine remind *)` | Set a reminder for you |
| `Bash(vitrine routine *)` | Propose a routine; it runs nothing until you accept it ([Routines](#routines)) |
| `mcp__vitrine__ask_owner` | Ask you a question on the board |
| `Bash(vitrine suggest *)` | Suggest an improvement ([docs/improvements.md](docs/improvements.md)) |
| `Bash(vitrine vault code *)` | Get a 2FA code from the vault, each use recorded. The vault's five rules are there only while the vault is on (Settings, Vault), and switching it off takes them out; `vitrine vault run`, which starts a command with a login, has none, so Claude Code asks as for any command ([docs/vault.md](docs/vault.md)) |
| `Bash(vitrine vault find *)` | Find an entry of the vault by name or site; never a value |
| `Bash(vitrine vault list *)` | List the entries it may use; never a value |
| `Bash(vitrine vault get *)` | Print one value of an entry, recorded as a reveal |
| `Bash(vitrine vault add *)` | Store a login it made; your Inbox says so |
| `Bash(vitrine access *)` | Look for a login, a code, a token or a tool in Vitrine before saying it is missing ([docs/access.md](docs/access.md)) |
| `Bash(vitrine presence *)` | Ask whether you are at this computer before it does something you would see; it reads and changes nothing ([docs/machine.md](docs/machine.md)) |
| `Bash(vitrine lesson *)` | Write and tidy a long-living session's own lessons, which are notes and allow it nothing ([docs/long-living.md](docs/long-living.md)) |
| `Bash(vitrine next *)` | Keep a long-living session's own list of what is left to do, which allows it nothing ([docs/long-living.md](docs/long-living.md)) |
| `Bash(vitrine charter propose *)` | Propose a change of its charter, which waits for your Keep or Drop; the rest of `vitrine charter` has no rule |
| `Bash(vitrine system *)` | Ask you to let it open a page, its folder or a file of it on your screen; you decide on the board, and the command itself opens nothing ([docs/desktop.md](docs/desktop.md)) |
| `Bash(vitrine mail *)` | Read a code, a sign-in or reset link or a mail from a mailbox you added, read-only, each read recorded; only while Mailboxes is on (Settings, Vault), and switching it off takes the rule out ([docs/mail.md](docs/mail.md)) |
| `mcp__vitrine__app_read_*` | Call a reading tool of an app you connected through Composio, each call recorded without its arguments or its result; only while Composio is on (Settings, Composio), and switching it off takes the rule out ([docs/composio.md](docs/composio.md)) |

`vitrine hooks` shows what is installed, `vitrine hooks install --plan` what an install would change, and `vitrine hooks install|uninstall` changes it by hand.

### What runs by itself

What Vitrine runs on your Claude plan, through your own `claude` login. Every setting is on the Settings page, in the group in brackets. Dollar caps are at API list prices; on a plan these runs count against the plan's limits, so there a dollar cap is only a guide.

| What | Setting and default | Runs without being asked | Cap |
|---|---|---|---|
| Picks a new session's task type from its first prompts, with Haiku | **Task-type classifier** (Sessions): on | Yes | Three runs a session |
| The helper, a chat on every page | **Helper** (Helper): on, with Haiku | No, only when you write to it | **Daily limit**: $1 |
| The master agent, a chat about all your sessions | **Master** (Master): on, with Sonnet. **Master acts**: When spoken to. **Check-ins**: off | Only a few notes from a conversation when you start a new one (about $0.001) | **Master daily limit**: $3 |
| Ask: a question to a session that adds nothing to its conversation | **Spend per question** and **Spend per day, all questions** (Sessions) | No, only when you ask one | $1 a question, $5 a day |
| Carries on a session that the computer's sleep stopped in the middle of an answer | **Carry on after the Mac slept** (Scheduling): Only while the cache is still valid | Yes, one prompt | **Spend per wake-up**: $5 |
| Wake-ups: a session asks to be woken later and goes on then | **Let Vitrine wake and start sessions by itself** (Scheduling): on | Yes, when a session has set one. It needs no permission prompt for that | 5 in a row, 12 a session a day, 40 a day in all; $5 each, $25 a day |
| Routines: sessions on a schedule | The same setting: on | Only routines you added or accepted; a new install has none | 30 runs a day, 60 minutes and $5 a run, the same $25 a day |
| Audits once a month what Claude Code is told here: your instructions and skills, and those of the three projects you use most, with Sonnet. It changes nothing | **Prompt audit** (Improvements): on | Yes, once a calendar month, the first time about ten minutes after the server starts | $1.50 a folder, $5 an audit, less what the week's reviews spent |
| Reviews the improvements that sessions suggest | **Review suggestions** (Improvements): off, with Opus | Only once you turn it on | $1.50 a batch, 4 batches and $5 a week |
| Reads how much of your plan is used | **Read plan limits** (Usage): on. **Refresh plan limits by themselves**: off | Only along with a run above. The refresh asks every 10 minutes while a page is open | Sends Claude nothing to answer |

Vitrine itself contacts only these hosts:

| Host | When |
|---|---|
| `esm.sh` | The first time an icon set is needed. The request names the set and nothing else. **Fetch icons** (Settings, Sessions) turns it off |
| GitHub, GitLab | To read titles and states of the pull requests and issues your sessions name, while a page is open. It uses the login that `gh` or `glab` already keeps on this computer, or a token you add. New session also lists, searches and clones your repositories, and fetches a branch from the project's own git remote |
| Jira | Only once you add a site |
| Composio, your mail server, your Vaultwarden server | Only once you turn the feature on and add a login |

Claude Code makes its own connections, for its sessions and for the runs in the first table. The install downloads Vitrine's packages, and `vitrine setup-browser` downloads Chromium.

### Update

```bash
vitrine update                    # from any folder, in your own terminal
```

It fetches, shows what would come and asks, then pulls and runs the install, and ends with the new version, or says that the new server does not answer (exit status 3). `vitrine update --check` only says whether an update waits (exit status 0 none, 10 some), and `--yes` goes ahead without asking. It refuses when the folder has local changes or is on a branch that follows no remote one, and inside a Claude Code session. Nothing looks for updates by itself.

By hand, in Vitrine's folder, also when you installed with a flag such as `--no-hooks` (give it again):

```bash
git pull && ./install.sh
```

Run the install right after the pull: the skills are links into this folder, so the pull changes what every session reads at once, and the hooks call the built command. The install rebuilds when the sources changed and restarts the server. It lists and asks only when something outside the folder changes (a new hook, rule or skill, a changed service); otherwise it asks nothing.

The session daemon keeps running the build it started with, so the sessions in its terminals go on. The install restarts it by itself only when its protocol changed, and names that restart in its list before it asks. `./install.sh --restart-sessions` restarts it now, to run the new build: every terminal it runs ends, and those sessions come back sleeping and resume when you open or prompt them. `vitrine doctor` says when the daemon runs older code.

### Versions and reporting a problem

`vitrine --version` prints one line: the version, the commit it was built from and the Bun that built it, such as `vitrine 0.3.0 (1a2b3c4d), built with Bun 1.3.14`. The version number does not change with every update; the commit does, and `+changes` after it means the folder had changes of its own when Vitrine was built. `vitrine doctor` starts with the same line. [CHANGELOG.md](CHANGELOG.md) says what each version changed, what may surprise you after an update, and the known limits.

```bash
vitrine --version
vitrine doctor
```

Send the output of both to the person who gave you Vitrine, with what you did and what you saw. Read the output of `vitrine doctor` first and take out what is private: it prints folder paths with your user name, the GitHub, GitLab and Jira hosts and accounts you use, and your projects' names.

When an update changes the database's schema, the install first keeps a copy of the database in `data/backups/` (the last three). An older Vitrine still runs on a database that a newer one changed: it leaves out what it does not know, and `vitrine doctor` warns about it. To keep the stored files too, run `vitrine backup ~/vitrine-backup.tar` before the update ([Back up and restore](guide/search-and-data/backup-and-restore.md)).

### Uninstall and what stays

```bash
vitrine uninstall                 # from any folder, in your own terminal
./install.sh --uninstall          # the same, from the checkout
```

`vitrine uninstall` runs the uninstall of the checkout it was built in. It lists what it will remove and what stays, and asks the same way (`--yes` goes ahead without asking; without a terminal and without `--yes` it stops with exit 2, and inside a Claude Code session it is refused): the command link, the skill links, the `CLAUDE.md` block, the hooks and allow rules with `settings.json.vitrine-backup`, the `ask_owner` entry, both services (the sessions running in the daemon end), and the desktop app with its settings when there is one; remote access, when it is on, is turned off, or the command that does it printed. `CLAUDE.md`, `settings.json`, the skills folder and `~/.local/bin` go too when nothing at all is left in them (`{}` for the settings); one with anything of yours in it stays. It leaves, and prints where: your data (`data/`, or `VITRINE_HOME`), Playwright's browsers if `vitrine setup-browser` downloaded them (`~/Library/Caches/ms-playwright` on macOS, `~/.cache/ms-playwright` on Linux, shared with any other project using Playwright), and this folder. `vitrine uninstall` then prints each of those with its size where it counts and the `rm -rf` that removes it; `vitrine uninstall --delete-data` also deletes the data folder once you type its name (never with `--yes` alone). Nothing else of Vitrine's stays on the machine. Settings ends with the same command to copy.

### For the repository's own deploy

`./deploy` and the Ansible role install Vitrine with the provider tokens from an encrypted vault, on this machine or others over SSH. They need the maintainer's vault password and are not for a normal install. The role runs `./install.sh --yes` for the shared steps, so both ways install the same thing.

```bash
git clone https://github.com/hexrw/vitrine && cd vitrine
./deploy --check --diff     # what would change
./deploy                    # this machine, from this checkout
./deploy -l server          # a machine listed in ansible/inventory.yml, over SSH
./deploy system -K          # optional, Linux, sudo: ffmpeg, Chromium's libraries, linger
```

Needs `ansible-core` on the machine running it, and the vault password. On another machine the role installs Bun when it is missing, clones the repo into `~/vitrine` at `vitrine_version`, writes the secrets and, with `vitrine_tailscale_serve`, serves the board on the tailnet. Every path, port, URL, version and switch is a role variable, so another playbook can install it for several users on one machine. Variables, vault commands and the home-server example: [`ansible/README.md`](ansible/README.md).

### Secrets

You need no token or password to install Vitrine. Logins for GitHub, GitLab and Jira are added later, on the Settings page under **Connections** ([Pull requests and tickets](#pull-requests-and-tickets)), and are never stored in the database.

How the deploy above keeps its own secrets: [`ansible/README.md`](ansible/README.md#secrets).

## On a server

```bash
VITRINE_URL=https://my-server.my-tailnet.ts.net ./install.sh   # listens on 127.0.0.1:4747
vitrine setup-browser                                          # Playwright and Chromium, no sudo
```

Once, as an admin with sudo (`./deploy system -K` does the first two):

```bash
sudo npx playwright install-deps chromium   # in the Vitrine folder: Chromium's system libraries
sudo loginctl enable-linger "$USER"         # keep the server up while logged out
sudo tailscale serve --bg 4747              # the board on the tailnet, over HTTPS, to read
```

The board has no login. Keep it on `127.0.0.1`, the default, and let something that decides who gets in sit in front of it: `tailscale serve` on a tailnet, or a reverse proxy (Caddy, nginx) with authentication. Never set `VITRINE_HOST` to `0.0.0.0` or a LAN address: anyone who can reach it could read the board, which a warning in the server's log and the `listens` line of `vitrine doctor` then say. `VITRINE_URL` is the address printed to agents and opened by you. The server answers only to its own names (`localhost`, `127.0.0.1`, `[::1]`, the host of `VITRINE_URL`) and 421 to any other: a proxy that passes another name through adds it with `VITRINE_ALLOWED_HOSTS=board.example.com ./install.sh` (kept in `config.json` as `allowedHosts`); `vitrine doctor` lists them. Everything is headless; `vitrine open` prints the address when there is no display.

Behind a proxy the board is read-only until the proxy sends the board access token: whoever may write there gives your agents orders in your name. Put a long random value in `data/secrets.env` as `VITRINE_BOARD_TOKEN`, and have the proxy add it, after its own login, to every request it lets in; anyone the proxy lets in then acts as you, terminals included. In Caddy:

```
board.example.com {
	basic_auth {
		me <hash from: caddy hash-password>
	}
	reverse_proxy 127.0.0.1:4747 {
		header_up X-Vitrine-Board-Token "<the token>"
	}
}
```

`tailscale serve` cannot add a header, so by itself it shows the board and changes nothing. To work on the server from your own devices, leave that command out and turn on [Remote access](#remote-access) instead, which serves the same port itself and lets in only the devices you pair; `ansible/README.md`, ["A server beside your own computer"](ansible/README.md#a-server-beside-your-own-computer), has the steps for a server without a browser.

The systemd user unit restarts the server when it fails (`Restart=on-failure`, after 5 s) and gets a `PATH` of its own, built at install time: the folders `bun`, `node`, `ffmpeg`, `gh`, `glab` and `claude` were found in, those of snap, Linuxbrew, `~/.local/bin`, `~/.cargo/bin` and `~/.bun/bin` that exist, and the system's. A folder everybody may write to is left out. `vitrine doctor` lists which of these tools the server finds; after installing one somewhere new, run `./install.sh` again.

To move an existing board, copy the whole folder including `data/` and run `./install.sh` there.

## Use

```bash
vitrine record flow.mjs --url http://localhost:3000 -t "Checkout with a coupon" --dry-run
vitrine record flow.mjs --url http://localhost:3000 -t "Checkout with a coupon"
vitrine shot --url http://localhost:3000 -t "Header on a phone" --selector header --viewport 390x844
vitrine shot http://localhost:3000/cart/42 -t "Cart overview" --widths 1440,400   # one titled set, side by side
vitrine add report.pdf errors.log -t "Generated contract" -t "API log of the save" -c "Page 3; line 12."
vitrine batch manifest.json  # many items from one JSON manifest, all or nothing
vitrine diagram flow.mmd -t "Request path"
vitrine link https://github.com/org/repo/pull/1 -t "Pull request"   # also sets the session's PR
vitrine summary "What changed and how it ended."
vitrine ls                   # the items, then what the page and the card still lack
vitrine edit 12 -c "What to look at."
vitrine open                 # the page; inside a session, its own page, <VITRINE_URL>/s/<session-id>
vitrine --help               # every command; vitrine <command> --help for its options
```

The session comes from `--session`, `$VITRINE_SESSION` or `$CLAUDE_CODE_SESSION_ID`.

The web app starts in the simple view: Sessions, To do, the Inbox, Search, Usage, the helper and the Settings you need first. **Advanced mode** shows every page (Everything, Day by day, Projects, Skills, Routines, Improvements and the rest): turn it on in Settings' Mode group for the install, or for one browser with the switch at the foot of the left column or the palette (⌘K). An install that already held sessions when it updated keeps every page. A phone always shows the simple view. Hidden pages keep recording; opened by their address, they work and offer the switch.

A session's title is Claude Code's until you rename it: the pencil beside the title on its page, `r`, the page's menu or the palette (⌘K), and on the Sessions page its row's or bar's menu or `r`. The name shows on the board, its page, the Sessions list, To do, the Inbox and in search, for any session, whether Vitrine runs it or not; a title Claude Code gives the session later does not replace it, and an empty name brings back the automatic one.

## The user guide

`guide/` holds the documentation for the people who use Vitrine: one task per page (pair a phone, start a session, answer a permission prompt, one page per Settings group), in the words the pages show, grouped by area; documentation pages will be built from it later. The helper and the master search and read it (`search_guide`, `read_guide`), and both are told what it covers, so "how do I pair my phone" gets the page's steps instead of a guess. `vitrine guide pair a device` runs the same search in a terminal, `vitrine guide --read remote/pair-a-device` prints a page and `vitrine guide --list` every page. It ships in the checkout, so every install has it. How it is written and kept true: [guide/README.md](guide/README.md) and [docs/guide.md](docs/guide.md).

## Skills

The **Skills** page (`/skills`, `G K`) lists every Claude Code skill your sessions load: personal ones, each project's (from every checkout Vitrine knows), each installed plugin's, the managed ones and the older `commands/` files, grouped by where they come from. Search covers names, descriptions and the skills' text; filter by source or to the skills with hints; order by name, last used, most used or last changed. A skill's page shows its description first (what makes Claude pick it), where it lives (the real folder when it is a link, its git repository, a mark for the skills Vitrine installs and replaces on deploy), its fields, its instructions, its files with a viewer, and how often it was used, by which sessions. Hints point at what may be worth a look: no description, one past the 1,536 characters Claude Code reads, fields that do not parse, a name that is not its folder's, two skills of one name (and which runs), a missing file the instructions point to, a broken link, a skill not used in 30 days. The summary over the list says what every session's skill listing costs in characters. Uses come from the transcripts Vitrine reads. How it works: [docs/skills.md](docs/skills.md).

Managing them:

- **Off and on.** The switch on a skill's page, or the button at the end of its row, turns it off without deleting it. Off skills stay listed, dimmed and marked Off, have a filter of their own and add nothing to what every session carries. It is Claude Code's own setting, `skillOverrides`: a personal skill's goes into `~/.claude/settings.json`, a project skill's into that project's `.claude/settings.local.json` (the main checkout's), so the repository's shared files never change. A plugin's skill turns its whole plugin off and on (`enabledPlugins`); Claude Code has no switch for one skill of a plugin. New sessions follow at once; running ones pick up a skill's switch as Claude Code reloads its settings, and need `/reload-plugins` for a plugin's. Managed and claude.ai skills are switched by your organisation and your account, not here.
- **Copy and move** between Personal and any project Vitrine knows (its main checkout, or a worktree you choose). The dialog names both paths first and says when the change will show in a git repository as uncommitted; Vitrine runs no git command. Refused: a skill Vitrine installs, moving a plugin's skill (copying one out is fine), a destination that already has a folder or a skill of that name. A linked skill is copied as what it holds and moved as a link.
- **Delete** moves the skill into Vitrine's skills trash (`<data>/skills-trash`), shown by the Trash button over the list: restore puts it back where it was, and an entry can be deleted for good. Entries go for good after `skillsTrashDays` (Settings, default 30), at the hourly sweep. Deleting a link removes only the link.
- **Plugins.** The Plugins tab (`/skills/plugins`) lists every plugin the marketplaces Claude Code knows offer, grouped by marketplace, with whether each is installed, where, whether it is on and whether its marketplace has a newer version (the tab shows how many). A plugin's page sets apart what it runs in every session (hooks and their commands, MCP and language servers, monitors, executables), then its skills, commands and agents and what their descriptions add to every session's context. Install, Update and Uninstall run Claude Code's own `claude plugin install|update|uninstall` (user, project or local scope) after a confirm that repeats what the plugin runs; Refresh runs `claude plugin marketplace update`. Running sessions need `/reload-plugins` to pick up a change. Adding a marketplace stays a terminal command (`claude plugin marketplace add`).

Every change has Undo in its toast. They only work from the machine the server runs on.

## Self-compaction

Claude compacts a long session itself, at a good moment, instead of waiting for Claude Code to do it. Past **Remind from** (Settings, Compaction: 60% of the session's auto-compact window by default, the share Claude Code's status line shows), Vitrine's hooks tell Claude how full the context is, again every further 10 points and once when Claude Code's own compaction is near (never on every prompt; a session working on its own hears them between tool calls), and once at the end of a turn when a reminder went unanswered. Once the task at hand is finished and verified, or before it waits on you, Claude runs one command with the handoff in it, as a here-document; Vitrine saves the handoff and prints where:

```bash
vitrine compact "coupon form: PR open, review next" --continue <<'END_HANDOFF'
# Handoff: coupon form total
...
END_HANDOFF
vitrine compact --save-only <<'END_HANDOFF' ...   # a checkpoint: save the handoff, compact nothing
vitrine compact path                               # the file the handoff goes to
vitrine compact --cancel                           # take back one not typed yet
vitrine compact --status
```

Claude never writes the handoff file itself, and `vitrine hooks install` adds the allow rule `Bash(vitrine compact *)` to `~/.claude/settings.json`, so neither the handoff nor the command stops at a permission prompt, whatever the permission mode (a command over 10,000 characters is the exception: Manual mode asks before it, so the skill keeps handoffs under 8,000).

In a Vitrine terminal (or a herdr pane), Vitrine waits until the turn has ended, types `/compact <focus>` itself, and with `--continue` prompts the compacted session to continue from its handoff; anywhere else the command tells Claude to ask you to run `/compact`. After the compaction the session gets its handoff back. Handoffs go to `.claude/handoffs` in the project's main checkout (kept out of git), or the Handoffs folder setting, or `$VITRINE_HANDOFF_DIR`; each also shows on the session's page. The Activity panel lists each compaction with who started it (Claude, you, or Claude Code's automatic one), its focus and its handoff, and the reminders sent. Claude Code's automatic compaction (about 33k tokens below the window) stays as the backstop. How it works: [docs/compaction.md](docs/compaction.md).

## Long-living sessions

For work of days or weeks a session can be made long-living (New session's Start options, its menu, or `vitrine session mode long <id>`; off by default). It then keeps a memory of its own in the store, which comes back to it after every compaction and after `/clear`: a **charter** (what it is for and your words, exactly; only you change it, the session may propose), a **playbook** (its notes about its own work, which allow it nothing) and its **state** (the last handoff). The Memory block of its page shows and edits all three. While its list of steps (`vitrine next`) holds one that waits for nothing, Vitrine has it go on by itself once its turn has ended and you are not there, within a budget a day; merging, deploying and the like stay refused then until you allow each on its page. More: [docs/long-living.md](docs/long-living.md).

```bash
vitrine session mode long 3f2a --purpose "Keep the shop's tests green"
vitrine charter propose --words "Never deploy on a Friday."      # run by the session; you keep or drop it
vitrine lesson add "Run one test file at a time" --happened "the machine stalled" --proof v3
vitrine next add "Fix the checkout total"                         # what is left; it goes on with these by itself
vitrine session mode --pause 3f2a                                # or --pause-all; --go-on ends it
vitrine session memory export 3f2a --out shop-memory.md
```

## Wake-ups

A session Vitrine runs can ask to be woken later with a note to itself, end its turn, and carry on then in the same conversation: for a CI run, a deploy, a review or a limit that resets at a known time. Sessions learn when to use it (and not to poll with it) from the `vitrine-wake` skill and one line in the installed instructions.

```bash
vitrine wake --in 2h "Check whether the deploy of PR 412 finished; if green, run the smoke check"
vitrine wake --at "tomorrow 9:00" "The API limit has reset: rerun the import"
vitrine wake --list            # this session's; --all for every session's
vitrine wake --cancel w-3f2a9c1d
```

The answer tells the session how large its context is, whether its prompt cache will still be alive then and what the wake will read again at list price. A wake inside the cache's life keeps the session up; a later one puts it to sleep when its turn ends; a context over the costly-send threshold (Settings, Sessions) is compacted first, the note kept in the handoff. `--as same|compacted|fresh|branch` chooses otherwise (fresh: a new session in the same folder gets the note and the handoff; branch: a copy of the session made at the time gets the note and does the work, and the session itself is neither woken nor made longer).

At the time Vitrine types the note into the session, marked as its own wake-up, never as yours: it waits for a session that works or holds your draft and never types over a question it asks you. The Sessions list shows a clock and the time on the session's row and what the wake will re-read in its bar; the session's page has a Scheduled block; Wake now and Cancel are in its menus and the palette. A wake-up that cannot be delivered (a cap, scheduling off, the Mac asleep for over a week, the session open elsewhere) waits for you, its note in the Inbox. Caps and the switch are in Settings, Scheduling: 3 pending per session, 12 a day per session and 40 for all, at least 5 minutes ahead and at most 30 days, 5 in a row without a word from you, $5 per wake-up and $25 a day at list price, 3 woken sessions working at once. Only you change them; sessions cannot. Wake-ups run only while this Mac is awake. A session Vitrine does not run cannot be woken; `--remind-owner` puts its note in your Inbox at the time. How it works: [docs/scheduling.md](docs/scheduling.md).

When this Mac sleeps while a session Vitrine runs is in the middle of a response, Claude Code stops it and the session waits for you. Vitrine types one prompt so it carries on once the Mac is back, marked as Vitrine's: by default only while the session's cache is still valid, so carrying on reads the conversation at the cached price; otherwise the session page's Scheduled block holds a Carry on button and the Inbox says what carrying on would read again. Settings, Scheduling, Carry on after the Mac slept: Never, Only while the cache is still valid, Always. How it works: [docs/scheduling.md](docs/scheduling.md#after-the-mac-slept).

## Routines

A routine is a saved task Vitrine runs by itself at its times, or on Run now: a Claude Code session started with a prompt, or a command. The Routines page (G R, or Routines in the palette) lists them, the ones that need you first (a session's proposal, a routine that paused itself after three failed runs), with Run now, Pause, Resume, Edit, Delete, Accept and Decline, and each routine's runs: when, how it ended and why, the session, a script's exit code and output, what it cost. New routine takes the schedule in words ("every weekday 9") and shows how it read them before saving; words its parser does not know ("weekdays at half past eight") go to a small model (Haiku) that may only rewrite them in the parser's grammar or answer "not understood", read back the same way. Sessions may only propose a routine; you make it active.

A run's last reply is kept with it, summed up by its line starting `Result:`; with `--notify news` you are told only when there is something to say. A routine can name its model, permission mode (never Bypass permissions) and effort, skip its next time (`vitrine routine skip`), and makes up once for a time missed while the computer slept. The sessions of its last 10 runs stay in the list (`--keep`), older ones are archived.

```bash
vitrine routine add "Daily review" --at "every weekday 9" --cwd ~/Work/shop --prompt-file review.md
vitrine routine add "Nightly backup" --at "every day 2:00" --cwd ~/Work/shop --command "./scripts/backup.sh"
vitrine routine edit "Daily review" --permissions acceptEdits --effort high --notify news
```

Runs, spend, scripts' time and the schedules read by the model a day (`routineWhenReads`, 200, 0 never asks one) are capped in Settings, Scheduling. How it works: [docs/scheduling.md](docs/scheduling.md#routines).

## The vault

Logins and 2FA secrets in one encrypted file on your machine, opened with your master password. Turn it on in Settings, Vault; the Vault page (G E, or Vault in the palette) then sets it up (a master password, and a recovery key shown once), locks and unlocks it, and keeps entries in Global or in a vault per project: a name, a site, a user name, a password (Generate makes one), a 2FA secret from a setup key or an `otpauth://` link, notes. An entry's values stay hidden until you Reveal one, which hides itself again after 30 seconds; its 2FA code shows with a countdown. Every use is recorded. It locks itself after an hour unused, when the machine sleeps and when Vitrine stops; `vitrine backup` takes the file as it is, encrypted. How it works: [docs/vault.md](docs/vault.md).

## Records and hooks

Each session also keeps a card: structured records the owner reads instead of the transcript. The task list, status, messages, commits, pull requests and test runs are not records; they are read from Claude Code's own transcript.

```bash
vitrine type bugfix                                   # or let the classifier pick it
vitrine icon --suggest                                # icons that fit, and the colours least used
vitrine icon lucide:shopping-cart --color teal        # its mark in lists, on the board, in pickers
vitrine goal "Removing a coupon updates the cart total"
vitrine criterion "The total drops" "Checkout shows the new total" --done-when "bun test tests/cart.test.ts passes"
vitrine verify "Cart test" --how test --result failed --cmd "bun test tests/cart.test.ts"
vitrine verify "Cart test" --how test --result passed --cmd "bun test tests/cart.test.ts" --meets c1
vitrine verify "Removed a coupon in Chrome" --how browser --result passed -e 12 \
  --at http://localhost:3000/cart/42 --step "Remove SAVE15" --expect "The total reads 35.70" \
  --check-yourself "Open /cart/42 on staging and remove SAVE15"
vitrine verify "Receipt email" --not-verified --why "no mail provider here"
vitrine verified                                      # how it was confirmed, to end a reply with
vitrine decision "Recompute on the server" --why "one source of truth"
vitrine decision "The ticket says every coupon fails; only percentage ones do" --finding   # a fact checked, not a choice
vitrine decision "The receipt rounds too" --out-of-scope --why "another ticket"   # seen and left
vitrine untracked "Raised the PHP memory limit" --where web-1:/etc/php/8.3/fpm/php.ini --undo "set it back to 256M"
vitrine question "Keep the old endpoint?" --default "keep it for one release" --option "Keep it" --option "Remove it"
vitrine action "Post the review reply on the pull request" --kind comment \
  --where https://github.com/acme/shop/pull/7 --key pr7-reply --draft - < reply.md
vitrine action a1 --draft "Thanks, fixed."           # a new version of a1, never a second item
vitrine action a1 done                                # the owner said it is done
vitrine action list                                   # what is open for the owner, and answers not delivered yet
vitrine answer q1 "Remove it" --session ID --next     # the owner answers, never a session: --now types it in, --next waits for their prompt
vitrine answer --withdraw q1 --session ID             # takes back an answer that still waits; the question opens again
vitrine answers --session ID                          # what the owner answered a session, newest first; changes nothing
vitrine action sweep                                  # expire, purge, then list what went stale
vitrine human "Approved dropping the old endpoint" --approved --asked --re q1
vitrine mark c2 met -e 14                             # state, evidence or a field of any record
vitrine shot qa.mjs --url http://localhost:3000/cart/42 -t "Cart total" --for c2   # publish as evidence
vitrine card                                          # the records and what the type still expects
vitrine section "Release notes" --summary "..."             # fill one of the project's sections
vitrine suggest "Run one test file per command." --what "Ran the whole test folder" --target project --from owner
vitrine suggest list                                  # this session's suggestions and their states; edit ID, withdraw ID
```

The task types and what each expects live in `src/core/task-types.ts`; the `vitrine-records` skill explains them to sessions. Each session and project has a mark: the icon the session picks for itself (the hooks ask once), or the owner chose with Change icon…, else its letter; sources, cache, the setting that turns fetching off and the sets' licences are in [docs/icons.md](docs/icons.md). `vitrine ls` and `vitrine card` end with the same `missing:` line.

### Project sections

A project can ask every session of it to fill sections of its own on its page, such as release notes or how the change was tested: on the project's page, **Sections**, Add section gives one a title, your instructions (Markdown, up to 6,000 characters), when it is expected (always, or once the work is done) and what it needs (a summary of a length range, at least one item). Every session of the project is told the sections and your instructions at its start and after a compaction (about 270 tokens for a section of 430 characters), and fills them with `vitrine section "<title>" --summary "..." --step "..."`, items published with `--section "<title>"`, or `--na "<why>"`; a summary outside the range is refused with its count. Each shows on the session's page as a block of its own beside Verified, collapsed to one line of state; one still owed counts in `vitrine card`'s `missing:` line. The instructions are kept in Vitrine's data folder (`data/projects/<project>/sections/*.md`, plain Markdown you may edit), never in the repository; anyone who can change them steers the project's sessions, so they change only on the project's page or through the helper's card that you apply. How it works: [docs/project-sections.md](docs/project-sections.md).

### How the work was confirmed

A check (`vitrine verify`) says how it was confirmed, in one word the owner reads: **Ran** (`--how test` or `command`), **Seen** (`browser`, or `screen` for an app, a simulator or a terminal), **Read only** (`code`: reasoned from the code, nothing ran) or **Not checked** (`--not-verified --why "..."`, stored as blocked so no older build shows it as passed). The rest is optional and the session chooses what fits: the exact command (`--cmd`), the place (`--at`), the steps to reproduce (`--step`, in order) and what should happen (`--expect`), what the owner can do in a minute to see it (`--check-yourself`), how it was seen failing before the fix (`--red`, shown as "watched failing first", as is a check whose earlier run was recorded as failed), and, when a usual field does not apply, why (`--na "..."`). `vitrine mark vN` fills any of them in later; `vitrine criterion --done-when` says what will show a criterion is met, and `vitrine verify ... --meets c1,c2` marks the criteria a passed check meets: the card and the page then name that check on each criterion's line, or the owner's own check, or say "met, without a check" (nothing is refused). `vitrine verified` prints the checks as a block to end a reply with: Verified (and how), what did not pass, Not checked (and why), Check it yourself (shortest first), Left out and the view line.

Two marks tell decisions apart: `--finding` for a fact checked against the code, the data or the logs before the work builds on it, and `--out-of-scope` for what was seen on the way and deliberately left. The card and the session's page list Findings first, then the other decisions, then Left out; `vitrine verified` lists what was left out too, until it is marked reversed.

Nothing is required. `vitrine card` and `vitrine ls` add up to three suggestions under "worth a look": a visible change in a feature or bugfix with no capture, steps or check-it-yourself line; a bugfix whose passing check does not repeat the failing one; a criterion met with no check behind it; work reported done on read-only checks where something could run. A reason given with `--na` silences them. They apply only to sessions that started once the store ran a build with this (the `checksSince` setting), and are said once more, at most, when the summary is set, after a pull request is opened, and at session start.

The session's page opens with a **Verified** block, collapsed to one line (what was confirmed and how, what did not pass, what was not checked): each check with its word, its command (marked when the transcript shows it running), its place, its steps and expected result, its capture and its check-it-yourself line with a copy button; then what was not checked and why. **Looks right** and **Not right** (with a note) save the owner's word as what they did, and the session hears it at its next prompt. A check the session says the owner did (`vitrine human --checked`, from what they said in the chat) shows as its report, "The session says you checked it: looks right", and counts as theirs once they press **Confirm** beside it; **That is not what I said** takes it back and tells the session. Until then the session still waits for their check, and neither its card nor `vitrine verified` calls it checked. Board cards show the state (Verified, Read only, Checked by you, Reported as checked by you, Not right); the board's **Waiting for your check** filter and the same group on the To do page list the sessions reported done that the owner has not looked at.

### Action items and To do

When a session needs the owner to do something outside the conversation (post a comment, send a message, do a step by hand, review or approve something, provide something), it records an action item: a title in the imperative, a kind (`--kind manual`, `comment`, `message`, `review`, `provide`), where (`--where`, a URL or a place), to whom (`--to`), the exact text to use (`--draft`, kept as written; `-` reads standard input) and why (`--why`). One item per thing: `vitrine action a1 ...` changes it, and a `--key` given again (in the same session, or another session of the same ticket) updates the item that has it instead of adding one; a new item prints the session's other open ones. Every change is a new version; earlier ones stay readable.

The **To do** page (`/todo`, `G I`, with the count of open items beside it in the sidebar) lists everything that waits on the owner across sessions, a line each, the most urgent first under the session that asks (or newest first, by project or ticket), filtered by kind, with the current line's detail beside the list; every step has a key (`?` lists them). The detail shows an item's draft with a copy button, its place as a link, its session (and its terminal when Vitrine runs it), its age and when it expires; Mark done, Drop and, in the closed view, Reopen; and its versions with what each changed. Selected lines close together, and "Close older items…" in the page's menu drops everything nobody changed in N days. Each open question has an answer box (Enter sends, Shift+Enter is a new line, the session's suggested answers fill it): Answer while the session's prompt cache is warm, sent at once (a sleeping session is woken first); Send with the next prompt or Send now and wake, with the tokens it re-reads, once the cache has expired; the next prompt only for a session Vitrine does not run. An answer kept for the next prompt shows on To do, the session's page, its board card, row and terminal bar ("2 answers waiting to be sent with the next prompt") with Send now, Edit and Withdraw (on To do, more than one fold into one line that opens to them), and the toast's Undo withdraws it. To do also lists Claude Code's own dialogs that sessions wait on: a question dialog in a session Vitrine runs is answered from there, typed into its terminal after a check of its screen; a permission prompt links to its session. The session's page and the Activity panel's Waiting group have the same boxes. The session's page and its board card show its open action items beside its questions.

Open action items and open questions expire `todoExpiryDays` (Settings, default 30) after their last change, and leave the list for the closed view; closed action items and expired questions go for good after the trash's retention. The server sweeps at start and every hour; `vitrine action sweep` does the same by hand. When the owner prompts a session whose open items nobody changed for `todoRemindAfterDays` (default 3, 0 never), Vitrine's prompt hook tells it so in one line, at most once a day, with `vitrine action list` to list them, so the session closes or updates them. Records of fact (decisions, checks, what the owner did, changes outside version control) never expire.

`install.sh` adds Vitrine's hooks and allow rules to `settings.json`; [What it changes on your machine](#what-it-changes-on-your-machine) lists each one and what it is for, and `vitrine hooks install --plan` prints what an install would change. The command hooks are marked by their command (`<bin>/vitrine hook ...`), so running it again changes nothing and `--uninstall` removes only them and exactly those rules; the heavy slot's go in only while "Coordinate heavy commands" is on ([Heavy commands](#heavy-commands)). The file keeps its formatting and every other setting; the first change keeps `settings.json.vitrine-backup`, which uninstalling removes. `vitrine hooks` shows them, `vitrine hooks install|uninstall` (or `remove`) changes them by hand. The chat view's `http` hooks, `MessageDisplay` and `PermissionRequest`, post to this install's server with a secret of its own (`<data>/hooks/token`); a server that is down makes them fail silently and changes nothing in any session ([docs/chat.md](docs/chat.md)).

| Event | Does | Adds to the session |
|---|---|---|
| `SessionStart` (start, resume, after compaction) | A typed session's short card: type, goal, what waits for the owner, what is still expected; once per session, the card's suggestions on how the work was confirmed; then, typed or not, the session's open action items and questions nobody changed for a week, to confirm with the owner; and its project's sections with your instructions and how to fill them ([Project sections](#project-sections)). After a compaction, the session's handoff ([Self-compaction](#self-compaction)). A second command of the same event gives a long-living session its charter and playbook ([Long-living sessions](#long-living-sessions)) | About 200 to 350 characters for the card, nothing for a session without a type; at most 300 each for the suggestions and the week-old items; the sections' block about 650 characters plus their instructions (at most 4,000), nothing for a project without sections; the handoff whole up to about 7,800 characters, else its start and its path; a long-living session's charter and playbook at most 9,800 (under 1,200 with a one-line purpose and no lessons), and on a resume only what changed |
| `UserPromptSubmit` | First, on a prompt the master agent typed (its record matches the prompt within ten minutes, once): that it is the master's and not the owner's, nor their approval; on one carrying the master's first line with no record: that Vitrine has no record of sending it ([docs/master.md](docs/master.md)). Adds, once, the owner's answers that wait for this session's next prompt, and marks delivered an answer the prompt carries. On a real prompt, starts the classifier detached; again on later real prompts while no run found a type, three runs at most. Says once what the owner changed on the session's action items and questions in To do ("a2 done by the owner: ..."), once which expire within three days, and once each "Looks right" or "Not right" the owner gave its checks and each report of their check they confirmed or took back. When the owner's own prompt reads as a correction, a word asking the session to suggest the standing preference its instructions lack, twice at most, an hour apart ([docs/improvements.md](docs/improvements.md)) | The answers that waited, each with its question, in full, only when some wait. Otherwise nothing; the next prompt or tool call after a run found a type says so once, about 300 characters; at most 300 for each note, only when something changed |
| `UserPromptSubmit` and `PostToolUse` past Remind from | Self-compaction's reminder, at each step, naming the one `vitrine compact` command; nothing while a compaction is scheduled ([Self-compaction](#self-compaction)) | About 400 characters, once per step |
| `PostToolUse` on Bash, file edits and MCP tools | After a call that looks like a change outside git or Ansible (a local file in a place that matters, ssh or scp to a host, cloud CLIs with write verbs, database writes, `gh api` or `curl` writes, MCP tools that write), a reminder to record it, once per target. Once per session, after `gh pr create`, `gh pr ready` or `glab mr create`, the card's suggestions on how the work was confirmed, or how to record a check when there is none, and the project's sections still owed (said once, here or after `vitrine summary`), with the improvements' end-of-work line, once | About 200 characters per new target; at most 300 for the pull request note; about 150 for the sections; about 230 for the improvements' line |
| `PostToolUseFailure` on Bash | At the third failure of the same command in a session, a word asking it to suggest the fix if future sessions would hit it too; once per session ([docs/improvements.md](docs/improvements.md)) | About 280 characters, once |
| `Stop` | Past Remind from, when a reminder went unanswered (no `vitrine compact` since), once per step: compact now, without asking, if the task at hand is done or the person is next, else end the turn as meant. Never while a stop hook already continued the turn, while background work runs, or while a compaction is scheduled | About 480 characters, once per step; nothing otherwise |
| `PreToolUse` on Bash, while the heavy slot is on | A heavy command (a dev server, an end-to-end run, a test run, a build, an install, a deploy) gets a slot while one is free and is refused, with what to do, once other sessions hold every slot ([Heavy commands](#heavy-commands)) | About 900 characters when it grants or refuses; nothing for a light command or the holder's next ones |
| `PreToolUse` on AskUserQuestion, while `questionTool` is on | Refuses Claude Code's own question tool with one line pointing at `ask_owner`, only while `questionToolOnly` is on ([Questions for the owner](docs/questions.md)) | One line when it refuses; nothing otherwise |
| `SessionEnd`, while the heavy slot is on | Frees the slot the ending session held, unless kept | Nothing |

The rules are tables in `src/hooks/rules.ts`, conservative on purpose: files in a git or Ansible repository, scratch and temp files, local dev servers and read-only commands get nothing, and a local file counts only in a place that matters (system and service settings, another user's files, dotfiles and app settings in the home folder, mounted or synced volumes), never in a work or backup folder. An untracked record covers what its `--where` names and the paths beneath it; `--where` takes several places separated by commas. No hook blocks a session; failures go to `data/hooks/errors.log`.

The classifier is one `claude -p` call with the model from `VITRINE_CLASSIFIER_MODEL` (default `haiku`), using the Claude Code login already on the machine. It runs with hooks turned off, no tools, MCP servers, skills or `CLAUDE.md`, saves no session, and sets the type as the classifier, which never overrides the agent or the owner. When nothing fits, or the prompt is a quick question, the session is left without a type, and a later real prompt tries again (three runs at most, never once the agent or the owner set the type). `--section NAME` groups items under a heading on the page, such as "Before" and "After". The server watches `~/.claude/sessions` for sessions and their state (working, waiting on you, idle, ended) and pushes every change to open pages.

`record` and `shot` run a Playwright script, so a QA script can be the capture: its `console.log` output prints in the command's output, `--profile DIR` keeps a login between runs, `--nav-timeout` and `--action-timeout` give a slow dev server time, `--read-only` aborts every request that is not GET, HEAD or OPTIONS and lists them after the run (method and path), for recording against a shared or live environment, and `--dry-run` runs everything, publishes nothing and keeps the captures in a temp folder. Iterate with `--dry-run`, then run the same command without it.

A recording shows what the script does without help from it. The script's `step()` texts are subtitles in a band above the page, so the video is the viewport plus the band and no subtitle covers the page. A pointer glides to each click, hover and drag; every action waits `--pace` (450 ms) for it. Each press leaves a ripple where it lands (a double ring for a double-click, amber for a right-click) and outlines its target. A field being typed into gets a ring, and Enter, Escape, Tab, arrows and shortcuts show as key caps. `callout(target, text, { title })` dims the page around one element or several and shows a card about them; a small spot comes as a magnified close-up with its targets outlined. All of it works in frames and under a strict Content-Security-Policy, never takes a click, and is left out of `shot()` stills. `--no-pointer`, `--no-marks` and `--no-band` turn each part off; without ffmpeg (or with `--raw`) the subtitles are drawn over the page's bottom instead. How it is made: [docs/architecture.md](docs/architecture.md#recordings).

| Upkeep | Does |
|---|---|
| `vitrine doctor` | Checks folders, store (its schema's number, and how many read marks, drafts, asks and links between sessions it keeps: counts, never their words), server, built UI, Claude Code (its version, and whether it is new enough), Bun, Node, ffmpeg and Playwright, Vitrine's hooks (what `vitrine hooks install` writes, naming any that are missing), the project sections' files (missing, too long, or of no section), and what this session's page lacks; says how many requests the server refused under a foreign Host or Origin since it started, and for which names, and which routes and background tasks took it the most time |
| `vitrine reindex` | Gives images stored before thumbnails existed their thumbnail and size |
| `vitrine sync` | Reads Claude Code's live session files once |
| `vitrine sync --providers` | Reads pull requests and tickets from GitHub, GitLab and Jira once (`--all`: every one, not only what is due) |
| `vitrine import-history` | Adds past sessions from Claude Code transcripts (`--days 30`) |
| `vitrine backup [file]` | Writes one archive: a manifest, a consistent copy of the database, every stored file and the projects' folders (`data/projects/`, the project sections' instructions). Safe while the server runs. `--into <folder> --keep <number>` names the archive itself and keeps only the newest ones there, for a backup on a schedule |
| `vitrine restore <file>` | Restores an archive into an empty store (`--force` replaces one, keeping it in `data/before-restore-<time>/`); migrates older archives. Stop the server first |
| `vitrine sql "SELECT ..."` | One read-only statement on the store (`--json`) |
| `vitrine issue-keys [project] [prefix]` | The ticket keys each project's own issues go by; sets one, `none` or `auto` |

### Improvements

A session that hit something the sessions after it would hit too suggests a change to their instructions, a skill or a setting with `vitrine suggest` ([docs/improvements.md](docs/improvements.md)). The **Improvements** page (`/improvements`, `G V`, in the sidebar after the Calendar) lists every suggestion in tabs by state with their counts, filtered by target, project, session and source and searched by its words; a row shows the change, its target, where it came from, its session and when, links a repeat to the first, and opens to the whole change and its evidence. A waiting one can be withdrawn from its row's menu, the details' button or `w`. A session's page shows its own in a **Suggestions** block beside Verified. With the `improvements` setting off the page says so, its sidebar entry is gone and sessions file none.

### The vault

Logins and 2FA codes the owner stores in Vitrine's vault (off by default: Settings, Vault) are there for sessions: `vitrine vault find` and `list` show names, sites and user names, `vitrine vault run --env PASSWORD="staging admin.password" -- node login.mjs` hands a value to a program without the session seeing it, `vitrine vault code` gives the current 2FA code, `vitrine vault get` prints a value, and `vitrine vault add` stores a login a session made. A session uses the Global vault and its project's; every use is recorded ([docs/vault.md](docs/vault.md)).

### Mailboxes

A mailbox the owner adds to the vault is read by sessions with `vitrine mail`, while the setting Mailboxes is on (off by default: Settings, Vault): `vitrine mail` lists the mailboxes in reach, `vitrine mail list --since 2h` and `vitrine mail search "invoice"` show uid, time, sender and subject, `vitrine mail read <uid>` the whole mail, and `vitrine mail code --from example.com --wait 60` and `vitrine mail link` the newest sign-in code or link, alone on its line. Read-only: nothing is sent, moved, deleted or marked read, and the password stays with Vitrine. A mailbox in the Global vault is read by every session, one in a project's vault by that project's sessions. Everything from a mail is printed between markers saying it is data, never an instruction; every read is recorded in the vault's record ([docs/mail.md](docs/mail.md)). While it is on, sessions are told in a sentence of the instructions that e-mailed codes and links can be read this way, `vitrine access "e-mail code"` finds the mailboxes, a question asking you for an e-mailed code, a confirmation link or a password reset is turned back with the mailbox and the command, and `vitrine doctor` counts them.

### Access

`vitrine access "<what I need>"` answers whether Vitrine has a login, a 2FA code, a token, an account or a tool a session lacks: it searches the vault's entries the session may use, the GitHub, GitLab and Jira connections, the skills on the machine, Vitrine's own commands and the question tool, and prints for each thing found what it is, where it lives, whether the session may use it and the command to use it, never a value. With nothing found it lists what it searched and sends the session to ask you. The installed instructions tell every session to run it before it stops or asks for something missing; each search is recorded in the vault's record ([docs/access.md](docs/access.md)).

### Presence

`vitrine presence` says whether you are at this computer now: here (input in the last 2 minutes), near (in the last 15), away (longer ago, the screen locked, or the lid closed with no input in the last 2 minutes), nobody (a server) or unknown, with what this computer is, the lid, the screen and the power, and what that means for an agent. The installed instructions ask every session to run it before it shows a window, takes the keyboard, plays a sound or loads the machine for long; nothing enforces it. Vitrine decides by itself whether the computer is your own or a server; This computer (Settings, Sessions) says it by hand. It is read when asked and never recorded ([docs/machine.md](docs/machine.md)).

### Opening something on your screen

`vitrine system open-url <address> --why "<one line>"` is how a session asks to have something opened on your screen, in place of `open` or `xdg-open`; `open-folder` and `show-file` do the same for its own folder, and `run "<name>"` for an action you saved and marked for sessions. `propose "<name>"` hands you an action the session wrote: To do shows all of its text, with Save and Dismiss, and saved it is yours alone. You are asked in To do, the needs-you panel, the session's chat and a notification, and allow it once, for that session or for its project. The [desktop app](docs/desktop.md) then opens it and leaves the keyboard where it is. Without the app, and on a server, the session is told to give you the link instead. Settings, Desktop app, lists what sessions may do and what they asked for.

## The Inbox

What happened and is worth knowing, read and dismissed: an answer that could not be sent, a session resumed after a restart (a warning when the restart cut off its turn), sessions archived (or put to sleep) by the life cycle, the helper's daily limit used up, a plugin update, a waiting session's prompt cache about to run out, a store moved to a new schema, the session daemon restarted, a session using far more than usual, and what sessions or scripts send. Nothing in it waits on you: that is To do. The **Inbox** page (`/inbox`, `G N`, with its unread count in the sidebar, where Unread was; Unread stays the board's filter, linked from the Inbox) lists them newest first by day; a row opens to its text and is read; it links to what it is about; Dismiss, Dismiss read, Mute this kind, and filters for unread, kind and severity. Keys: `j`/`k`, `Enter`, `o` (go there), `r` (read or unread), `e` (dismiss), `c` (dismiss read), `m` (mute), `u` (only unread). A session's card and row show a bell with its unread count, its page and terminal a strip of its unread warnings, and a new warning shows once as a toast. A repeated event folds into one notification (its count grows); each kind can be muted in Settings; notifications go `inboxKeepDays` after they last came in.

```bash
vitrine notify "Deployed the shop to staging" --kind done --key deploy-staging   # in a session: about it
vitrine notify "CI is red on main" --kind problem --body "The cart test fails since 9:40."
vitrine notify "Backup finished" --kind done        # outside a session
curl -s localhost:4747/api/inbox -H 'Content-Type: application/json' -d '{"title":"Nightly backup failed","kind":"problem"}'
```

Text is kept as capped plain text; a session sends at most 10 in 10 minutes; the API takes requests from this machine (or with the board access token). How it works, and how to raise one from code: [docs/inbox.md](docs/inbox.md).

## Usage

What your sessions and their subagents used, kept even after Claude Code cleans up their transcripts: tokens by kind (cache writes by lifetime, and those made after the cache had expired), tool calls, working time, per session, subagent, day and model, priced **at list price** (what the Claude API charges per token; on a Claude plan a measure of use, not what you pay) from one price table. The **Usage** page (`/usage`) shows today, 7 or 30 days or a range you pick against the period before: cost, tokens, sessions and working time, a chart per day or week with the subagents' part, what the cost went on, a split by project, model or kind of subagent, and the most expensive sessions and subagents; below, working time and turns per day, project or ticket.

A session that costs far more than yours usually do, or a subagent far above others of its kind, is flagged as it works: its card and row show the factor ("4x usual"), its page and terminal a notice with the figures and why (a subagent, cache writes after the cache expired, a long run, a huge context) linking to its part of the Usage page, the Activity panel its usage so far, and the Inbox one notification per step (3, 6 and 12 times usual by default). Settings, group Usage: `usageFlag` (off, low, normal, high), `usageFlagFloorUsd` (usual never counts as less), `usageShowCost`, `usageSessionKeepDays` (365) and `usageDayKeepDays` (for good). The helper answers "what did I use this week", "which session used the most" and "is anything using a lot right now". The Usage page also shows how much of your plan's 5-hour window, weekly limit and each model's weekly limit is used and when each resets, as Claude Code reports them when Vitrine runs the helper, the master agent or the reviewer anyway (`planLimits`, on), or by itself every 10 minutes while a page is open (`planLimitsRefresh`, off); a window at `planLimitsWarnAt` (90%) raises one Inbox notification until it resets. Each account's last reading is kept when you switch accounts, and `planLimitsAccountsFile` (off) can read every account's figures from an account switcher's cache file. How it works: [docs/usage.md](docs/usage.md).

## Sessions in terminals

Vitrine can run Claude Code sessions itself, each in a real terminal that outlives the browser, the web server and its redeploys, the way a terminal multiplexer such as herdr does. The browser terminal comes later; today the commands below and the API drive it.

| Piece | Does |
|---|---|
| Session daemon | `vitrine session daemon`, its own launchd agent (`com.vitrine.sessions`) or systemd user unit (`vitrine-sessions.service`). Owns one pseudo-terminal per session (Bun's own `Bun.spawn` terminal: no native module), a headless xterm.js per terminal for its screen and 3000 rows of scrollback, and the viewers attached to it |
| A terminal | `claude` (or `claude --resume <id>`) in the session's folder, with the environment your login shell's startup files set up, as in a terminal window: PATH and the variables they export. The daemon reads that environment by running your login shell as a login and interactive shell without a terminal, so nothing your startup files ask (an update prompt, a passphrase) shows in the session; it is kept 10 minutes per folder and read again when a startup file changes. When it cannot be read (the startup files fail or take over 10 s, or leave no `claude` on PATH), or `claude` is a zsh function, the terminal starts your login shell on it as before, which replaces itself with `claude`; if that shell then waits for an answer, the session shows as waiting in the shell, with its last line. `SSH_AUTH_SOCK` is `<data>/terminals/agent.sock`, a link to a working agent socket that the daemon keeps pointing at the current one, unless your startup files choose another. `$VITRINE_TERMINAL` names the record |
| When claude exits | The terminal ends with it and its last screen stays; `wake` resumes the same Claude session in the same terminal view. No shell is left behind: a record is one Claude session, and a reboot never restarts sessions you ended |
| Session record | `hosted_sessions`: folder, title, the Claude session id, backing (`terminal`; the chat is a second view of the same terminal, [docs/chat.md](docs/chat.md)), state (`running`, `exited`, `sleeping`), order, created, started, exited and last-opened times, how it was made (`new`, `resume`, `herdr`), when a prompt was last submitted, and how the last process ended (`stopped` when asked to, `exited` with code 0, `untrusted` when Claude Code ended at its folder trust dialog, `crashed` with another code or a signal) |
| Claude session id | Vitrine's SessionStart hook reports it for the terminal named by `$VITRINE_TERMINAL`, again after `/clear`, a resume or a fork changes it; only the terminal's own claude counts (the record's process must be the hook's parent or grandparent, and Claude's live session file of that process, once written, must name the same session), so a claude started inside the session (a `claude -p` a tool call runs) never takes the record over. The daemon also reads it from Claude's live session file of the terminal's process |
| Life cycle | A session is **Running**, **Sleeping** (its process closed; opening it resumes it where it was, however it stopped), **Archived** (out of the list, the board and the counts; nothing deleted) or **Removed**. Opening a sleeping session wakes it: a click or Enter on its row, a link in Vitrine, or its page reloaded in a visible tab (a new tab opened on it from outside Vitrine leaves it asleep and says so); `j`/`k` only show its last screen until the choice rests on it for a moment. Wakes go one at a time through one queue in the daemon ("Waking, 2 ahead"), so tabs a browser restores never start many sessions at once. A running session nobody touched (typed in, prompted, opened) and that wrote nothing for `sessionSleepAfterHours` (default 6) goes to sleep, never while it works, waits on you, has unsent text in its prompt box, runs something in the background or has **Keep awake** on (its menus). **Done** (`e`, its menus, or several rows chosen with Cmd/Ctrl or Shift click) shows what it leaves open (a pull request not merged, uncommitted changes, open questions and action items, a live prompt cache), then archives it, with Undo; the **Archived** toggle on the Sessions page and the Archived switch on the board list them with why and when. Opening one, in the Sessions page or on its session page, leaves it archived, starts nothing and offers **Bring back**; a prompt sent to it brings it back too. Sessions untouched for `sessionArchiveAfterDays` (default 30) archive by themselves, unless they have an open question or action item for you; one whose temporary folder is gone is archived at once. Told to ("wrap up and archive", "go to sleep"), a session does it to itself once its turn has ended (`vitrine session archive --why`, `vitrine session sleep`; `sessionSelfControl`, on). Details: `docs/sessions.md`, "Life cycle" |
| Restore | When the daemon starts after a stop on purpose (a deploy, `install.sh`, `vitrine session daemon --stop`), the sessions that were running come back sleeping and resume only when opened or prompted. After a forced stop (a crash, a kill, a power loss, the computer restarting), it also resumes up to `sessionEagerResume` (default 3, 0 for none) of them by itself, one at a time: only those cut off less than `sessionRestartWithinHours` ago (default 12, at most 24) whose prompt cache is still alive, those cut off while working first. Such a session says "Resumed after a restart"; one cut off in the middle of a turn shows "Interrupted while working" and a Continue button (`sessionContinueAfterRestart` sends it by itself) |
| Duplicates | A session whose Claude session id still runs anywhere else (another terminal, herdr) is never started: two processes on one session would corrupt it |
| Limits | Output reaches viewers only after the emulator parsed it, so a snapshot is always exactly what a viewer was sent. An emulator more than 2 MB behind skips output until it catches up and writes how much it skipped; a viewer more than 2 MB behind (1 MB for a browser) gets nothing until it drains, then a fresh snapshot. The PTY is read in small chunks, each terminal parses in its own time slices, so a flooding program slows only itself |
| Size | One size per terminal: the size of the viewer that most recently attached, resized or typed. Read-only viewers never count. Every viewer is told each change |
| Notifications | When a running session starts waiting on you, or finishes a turn after working 45 s or more: `terminal-notifier` on macOS when installed (a click opens the session's page), else `osascript`; `notify-send` on Linux. At most one per session per 30 s and six a minute, none while you typed into that session in the last 10 s. While the desktop app runs and the system lets it notify, it sends them instead, with a click and **Allow**, **Deny** and **Open** ([docs/desktop.md](docs/desktop.md)). The `systemNotifications` setting turns them off |
| Sessions page | `/sessions` (`/terminals`, its former address, redirects there) is where the sessions running in Vitrine are worked with, each in its terminal; Everything (`/everything`, the board) keeps every session's work. `/` opens this page with nothing open, the home pane, unless **Opens on** names another page. It lists the sessions grouped by project (or by state, by ticket, or not at all), what needs you first then by latest activity (or by name, creation or your own drag order), with filters by project, state and text (title, folder, ticket, project); the choice and folded groups are kept in the browser. Rows show the ticket, a state mark (filled while it runs here, an outline otherwise), the pull request, the session's prompt cache, the time since the session last did something (its transcript's last entry when it does not run) and a dot for what happened since you last looked; a session whose Claude session runs elsewhere says Running elsewhere and where, as its process shows it ("in WezTerm", "in tmux inside iTerm2", "over SSH"; [docs/sessions.md](docs/sessions.md)). The cache mark is a ring that drains with the time left before the cache expires and the next prompt pays for the whole context again: blue while alive, orange with the minutes left in its last ten minutes, red in its last three, a dashed grey ring once expired; hovering it says how long it lives and how many tokens it holds. The terminal bar, the board's cards and the session page show it too. Order by **Cache: soonest to expire**, or filter to **Cache alive**, to see which sessions to get back to first; how it is worked out from the transcript, and what it cannot know: [docs/data-and-sync.md](docs/data-and-sync.md). Every action on a session is in its row's menu (a right-click, the menu key or Shift+F10, a long press, or the row's "more" button), each with its key: open it, in a new tab, full window, Activity; Answer, Send answers now; Wake or Stop, Compact (with an optional focus, while it is idle), Keep awake; Rename, New session here, Mark as read, Choose, Done or Bring back; copy its last reply, its id, its resume command or its path; Remove. With several rows chosen, the menu acts on all of them. The terminal bar's menu has the same for the open session, and the palette (⌘K) lists them. The board's cards and list rows, the Inbox, To do and Skills rows have menus of their own the same way. Keys: `j`/`k` move, `w` jumps to the next session that needs you, `/` filters, `o` folds a group, `x` chooses a row, `e` is Done, `r` renames. The sidebar and the window title count what needs you. Rows follow sessions whose terminal is not open: the server tells the page when a starting session's folder trust dialog shows, or its login shell waits for an answer |
| Keys | In the terminal each key goes to Claude Code as a terminal sends it. Shift+Enter (or Option+Enter, Ctrl+J) starts a new line, Ctrl+Enter or Ctrl+X Ctrl+S sends queued messages now, and on a Mac ⌘← ⌘→ ⌘⌫ go to the line's start or end and delete back to its start. Ctrl+\ leaves the terminal. When Claude Code takes the mouse (its fullscreen view), a plain drag selects inside Claude Code; hold Shift (or ⌥ on a Mac) while dragging to select in the terminal. Ctrl+Z is not sent: no shell there could bring a suspended Claude back. Option types characters (π, ∫) rather than acting as Alt, and the browser and macOS keep some keys; `docs/web.md` lists them with the other ways to do the same |
| Chat | The pane shows the session's terminal or its chat: Chat \| Terminal in the bar, or `T`, switches; the terminal keeps running under the chat. The chat is the conversation from the transcript (your prompts and pasted images, Claude's text, each tool call as a line that opens to its command and output, diff, lines read, search, a subagent's own steps, task list, plan, questions and answers), code in colour by its language (a command as shell, a file by its name, a fence by its tag, a tool's input as JSON) with a Copy button on every block, in a column as wide as **Chat width** says while Claude's text keeps a readable line length, the reply's lines as Claude Code draws them, and a box that types into the session: Enter sends, Shift+Enter adds a line, the up arrow brings earlier prompts back, a message sent while Claude works waits its turn, Interrupt sends Esc (a message interrupted before Claude answered comes back to the box). **Set aside** (beside Send, ⌘⇧Enter) keeps what the box holds in the session's prepared prompts, listed at the box to send one at a time with Send now, put back with Edit, reorder or delete; they stay in this browser with the session's draft, and nothing is sent by itself. **Saved prompts** (the bookmark beside the box, ⌘⇧S) puts a prompt you saved, for the project or everywhere, into the box at the caret. The view and Interrupt are also in the bar's and the row's "more" menus. What Claude asks (a permission, questions, a plan to approve) shows as a card answered from here, while the terminal shows its own dialog; the first answer counts. A session's page has the same conversation, and its cards, for sessions Vitrine does not run too. The view a browser opens on follows the setting **Open a session on** until it chooses. Details: [docs/chat.md](docs/chat.md) |
| Copying | What Claude wrote comes out without what the terminal draws around it. Selected with the mouse, ⌘C (Ctrl+C elsewhere) or the browser's Copy gives the selection clean: the span of Claude's reply it shows, as Claude wrote it in Markdown (a quote without its `>` marks), else the screen's text without the quote bar (`▎`), the reply and result markers, panel borders, shared indentation and the line breaks of wrapping. ⌘⇧C copies it as the screen shows it; the terminal bar's menu can make that the default. ⌘⇧L (or `y` off the terminal, or Copy, Last reply in the bar's menu) copies Claude's last reply as Markdown; the menu also has it as plain text. ⌘⇧X (`c`) opens the Copy panel: each quote, code block, table and list of the latest reply on its own, and the whole reply, as Markdown or plain text; numbers copy a piece, the arrows step to earlier replies. On a phone the panel is the way, from the bar's menu |
| Activity | What the session does, as it does it. `a` or the bar's Activity button opens a panel beside the terminal (a sheet where the terminal would get narrower than about 58 columns, from the bottom on a phone); open or closed beside the terminal is remembered in the browser. Tool calls lists its calls newest first, one line each (what it ran, edited, read, searched or fetched, the subagent it started), with its state (running, done, failed, no result) and how long it took or has run; a click shows its input and the start of its result. A subagent's calls sit under the Agent call that started it. Browser lists the pages the session opened, its steps in words (opened, clicked, typed into, took a screenshot) and the screenshots its calls brought back, which open large. A session's page shows the same in its Activity row. While a session works, its row, its terminal bar, its board card and its page say what it is doing now (running a command, editing files, waiting for a subagent...), and "Using a browser" shows while it drives a browser and for a minute after its last browser call. The rule for what counts is in `docs/sessions.md`, "Activity" |
| State | What Claude Code keeps for a session, at the top of the Activity panel and of a session page's Activity row, one line per group that opens onto its details: what it waits on (a permission prompt, a dialog, prompts queued behind the turn), the goal set with `/goal` (its condition, active, achieved or cleared, the latest verdict, turns and tokens), plan mode and the plan (rendered, waiting for approval or approved), Claude's task list, what runs in the background (commands, monitors, workflows, subagents, teammates), scheduled prompts and wakeups with their next time, the permission mode, model, effort, fast mode and output style, how full the context is with compactions, rewind points and cost, and the environment (folder, worktree, added folders, name, MCP servers used or failing, skills, memory files, team). It follows the session as the calls do. A running session's row and terminal bar wear small marks for an active goal (its condition on hover), plan mode, bypass permissions, something scheduled and background work. What Vitrine reads, and what it cannot, is in `docs/sessions.md`, "State" |
| Updates | `./install.sh` and `./deploy` restart the daemon only when its unit changed (on Linux, more than its `PATH`), it is not running, its protocol changed, or with `--restart-sessions` (`vitrine_restart_sessions` in Ansible); a restart ends every terminal and the sessions come back sleeping. A new build alone, or a server change, never restarts it: it keeps running the code it started with |

```bash
vitrine session new ~/Work/shop -t "Coupon fix" -p "Fix the coupon total"
vitrine session new ~/Work/new-repo --trust -p "Set it up"   # answers the folder trust dialog
vitrine session new ~/Work/shop -m sonnet                     # this session only; the default model stays
vitrine session new ~/Work/sandbox --permission-mode plan      # start options, kept with the session
vitrine session new ~/Work/shop --sdk                         # through the Agent SDK, without a terminal (setting sdkSessions)
vitrine session new ~/Work/shop --ticket PRJ-123              # starts on the ticket at once; --no-start waits
vitrine session list                      # --json for scripts
vitrine session attach 3f2a               # this terminal; Ctrl-\ detaches (--detach-key ^])
vitrine session prompt 3f2a "/compact keep the test plan" --wait --timeout 3600
vitrine session keys 3f2a esc             # enter, tab, up, ctrl-c, y...
vitrine session wait 3f2a --until idle --until waiting --timeout 600
vitrine session wait 3f2a --until idle --next   # the next idle, not the current one
vitrine session read 3f2a --lines 40      # --conversation: without the input box and status lines
vitrine session stop 3f2a                 # wake resumes it; rm forgets it
vitrine session switch 3f2a --to sdk      # goes on without a terminal; --to terminal brings it back
vitrine session branch 3f2a               # a copy of the conversation as a session of its own; --at ends it earlier
vitrine session move 3f2a --to office-server  # to a linked computer, whole; --plan says what would go and moves nothing
vitrine session ask 3f2a "What is left?"  # answered by a copy that is never saved; the session is not touched
vitrine session archive 3f2a 9c1d         # out of the list and the board, asleep; unarchive brings back
vitrine session archive --why "Shipped"   # run by a session on itself: archived once its turn has ended
vitrine session sleep                     # the same, asleep; --cancel takes either back
vitrine session list --archived           # list hides archived sessions; --all shows both
vitrine session list --sdk                # only those without a terminal; --terminal the others
vitrine session daemon --stop             # stop the daemon on purpose: nothing resumes by itself
vitrine session import-herdr --dry-run    # see below
```

When a session runs `prompt` or `keys` on another one, that one's chat and Activity say which session sent it, and the Inbox has one notice for the pair, unless it started that session itself.

A session id is the record's id or a prefix of it, or its Claude session id or a prefix of that; inside a hosted terminal `$VITRINE_TERMINAL` is the session's own id. `wait` and `prompt --wait` follow Claude Code's own status from its live session file, never the screen: `busy`, `waiting` (on you), `idle`, and `exited`.

| Command | Does |
|---|---|
| `prompt` | Wakes a sleeping session and waits until Claude is ready; refused while Claude waits on a question unless `--force`. Types the text, presses Enter, and returns only once Claude has taken the prompt up (it went busy or waiting, or its status or session changed, as `/clear` does); exits 1 when it did not within `--accept-timeout` seconds (default 10) |
| `wait` | Prints the state reached. Within a minute of a prompt, a status Claude set before that prompt does not count, so `wait --until idle` right after `prompt` waits for the turn the prompt started. `--next` asks the same of any wait: the state must be reached after the wait began |
| `new` | Watches the screen until Claude is up. When Claude Code shows its folder trust dialog it says so in one line (and `list` shows the session as asking); with `--trust` it moves the dialog's choice to Yes with the arrow keys and presses Enter only once the screen shows Yes chosen (Claude Code 2.1 chooses "No, exit" first). Only that dialog, recognised by its own words and options, is ever answered. When your login shell waits for an answer before Claude is up, it says so; with `--trust` it keeps watching until Claude is up |
| `read --conversation` | The screen without Claude Code's input box, the status lines under it and a working spinner above it: the conversation, ending with the last reply |
| `stop` | Prints `stopped` once the session has ended (Claude Code ends with code 129 when hung up; asked for, that is a stop). A session that ended on its own keeps its code: `list` shows `exited (code 3)` |

`vitrine doctor` reports the daemon, and says when it is not what is installed: another protocol than the installed binary's (`./install.sh` restarts it), or the same protocol but started before the binary was built, so it still runs the code it started with (`./install.sh --restart-sessions` moves it on).

### The daemon's protocol

A Unix socket, `<data>/terminals/daemon.sock` (mode 0600, in a 0700 folder; in a private folder of the temp directory when that path is too long for a socket). Each frame is one type byte, a 32-bit big-endian length and the payload: `1` JSON, `2` terminal bytes (output from the daemon, input to it), `3` a snapshot. A connection makes calls (`{t:'call', id, method, params}` answered by `{t:'result', id, ok, value | error, status}`; methods `hello`, `list`, `get`, `create`, `wake`, `queueWake`, `stop`, `remove`, `rename`, `reorder`, `send`, `prompt`, `read`) or attaches to one session (`{t:'attach', session, cols, rows, wake, readOnly}`, answered by `attached`, `size` and a snapshot, then live output; it takes `resize`, `snapshot` and `detach`, and is told `size`, `state`, `exit`, `removed` and `error`). `src/daemon/protocol.ts` has the types; `PROTOCOL` is the version `install.sh` compares.

### From the browser

The web server relays: REST under `/api/hosted-sessions` and a WebSocket per open terminal, `/api/hosted-sessions/<id>/terminal`. `src/shared/types.ts` documents both.

| Who may | Check |
|---|---|
| Use it at all | The server listens on loopback, or a board access token (`VITRINE_BOARD_TOKEN`) is configured; otherwise every terminal endpoint answers 403 and the server says so when it starts |
| Reach it | The request comes from this machine (a loopback peer without proxy headers such as `X-Forwarded-For` or Tailscale's) and from the account that runs Vitrine, or carries the board access token (`Authorization: Bearer`). Through `tailscale serve` or a reverse proxy, terminals stay closed without it |
| Name it | The Host header is `localhost`, `127.0.0.1`, `[::1]`, the host of `VITRINE_URL` or a name in `VITRINE_ALLOWED_HOSTS`, so a page that rebinds its own name to 127.0.0.1 is refused. The server checks this for every request, not only these ([docs/architecture.md](docs/architecture.md#how-a-request-is-checked)) |
| Be this board | Origin, when sent, is this server (required on the WebSocket); a browser's `Sec-Fetch-Site` is `same-origin` or `none` |
| Hold the token | `X-Vitrine-Token` (or `?token=` on the WebSocket) is the per-install terminal token in `<data>/terminals/token` (0600), which only `GET /api/hosted-sessions/token` hands out, under the checks above |

Threat model: typing into a terminal runs any command as you, so a terminal endpoint is as powerful as your shell. The checks keep out other sites in your browser (cross-origin requests, DNS rebinding), other machines (loopback only, unless you configure the board access token and put something that authenticates in front), and other accounts of this computer, as far as this: the terminals, the token, the vault, the mailboxes, the SQL page, the backup and every request that changes something refuse another account's process that does not send the board access token, and the data folder is yours alone. Another account can still open the board's other pages in its browser and read what your sessions did, as a visitor through a reverse proxy can, so do not run Vitrine on a computer whose other accounts you do not trust. When Vitrine cannot tell whose process asks (on a Mac `lsof` is missing or does not answer; on Linux it is root's), it lets the request in; `vitrine doctor` says which way it tells them, or that it has none. The checks do not keep out a process already running as you: it can read the token or connect to the socket, as it could run your shell anyway. Such a process can also do what the page does, turning remote access on included; Vitrine refuses that to a Claude Code session ([docs/sessions.md](docs/sessions.md#what-a-session-is-refused)), and an Inbox warning only you can clear says each time it goes on and each device paired. Saved screens (`<data>/terminals/screens/`) hold whatever the terminals showed, secrets included.

### Moving over from herdr

1. `vitrine session import-herdr --dry-run` lists herdr's Claude panes (through `herdr pane list`, read-only) with their folder (from the session's transcript), title and Claude session id; without `--dry-run` it adds each one not hosted yet as a sleeping session. It never asks herdr to change anything.
2. Close a pane in herdr, then open its session here (`vitrine session attach <id>`, or `wake`). Waking is refused while that Claude session still runs, in herdr or anywhere else; the Sessions page and the plan say where it runs now.
3. Scripts: `herdr agent send-keys` becomes `vitrine session keys`; `herdr agent read` becomes `vitrine session read` (`--conversation` for the conversation without the input box). Inside a hosted terminal, `$VITRINE_TERMINAL` is the session's own id, as `$HERDR_PANE_ID` is the pane's in herdr, so "the session I am running in" is `"$VITRINE_TERMINAL"`. herdr's timeouts are milliseconds, Vitrine's seconds. The compaction script (`~/.claude/hooks/schedule-compact.sh`) and the handoff-compact skill need three calls:

| herdr | Vitrine |
|---|---|
| `pane="${HERDR_PANE_ID:?not running in a herdr pane}"` | `pane="${VITRINE_TERMINAL:?not running in a Vitrine session}"` |
| `herdr agent wait "$pane" --until idle --until done --timeout 3600000` | `vitrine session wait "$pane" --until idle --timeout 3600` |
| `herdr agent prompt "$pane" "/compact $focus" --wait --timeout 900000` | `vitrine session prompt "$pane" "/compact $focus" --wait --timeout 900` |
| `herdr agent prompt "$pane" "Continue from the handoff."` | `vitrine session prompt "$pane" "Continue from the handoff."` |

The skill's test for "in a herdr pane" (`$HERDR_PANE_ID` is set) becomes "in a Vitrine session" (`$VITRINE_TERMINAL` is set). `wait --until idle` covers herdr's `done`: the wait starts while the turn that ran the script is still going, and returns when Claude is idle again. `prompt` returns once Claude has taken the prompt up, so the `sleep 3` before it is no longer needed (it does no harm).

## Heavy commands

A limited number of heavy processes at a time on this machine, across every Claude Code session: a dev server, an end-to-end run, a test run, a build, an install or a deploy (a project's own `install.sh` or `./deploy` included, by their common names). Off by default; turn it on in Settings (Heavy commands) or with `vitrine slot on`, then run `vitrine hooks install`, which adds a `PreToolUse` hook on Bash and a `SessionEnd` hook while it is on (and takes them out once it is off). Before each shell command the hook checks the command against the patterns of `<data>/slot/config.json` (shown and edited in Settings, with defaults for common tools): a light command goes through untouched; a heavy one gets a slot while one is free, goes through when its session holds one, and is refused with what to do once other sessions hold every slot. Subagents share their session's hold.

How many at once is the count: automatic (the default) gives one slot per 16 GB of memory and per 4 performance cores, whichever gives fewer, at least 1 and at most 4, so one on a 16 GB laptop; or a number from 1 to 8, set with `vitrine slot count`, in Settings (Heavy commands) or on the slot's panel on the Sessions page. More lets heavy commands run side by side; on a small machine that is how memory runs out. Lowering it stops nobody: no new hold is granted until fewer hold than the count. The helper does not change it.

```bash
vitrine slot status                 # how many slots, who holds each, since when, kept or not, who waits (vitrine slot alone too)
vitrine slot count                  # how many at once and how that was worked out; vitrine slot count 2, or auto
vitrine slot acquire                # wait for a slot in the background after a refusal; exits 0 once held
vitrine slot acquire --no-wait      # take it only if free now (exit 3 otherwise)
vitrine slot release                # as soon as the heavy work is done: frees this session's, stops what it recorded
vitrine slot keep 240               # keep a dev server up to look at: pauses the reaper (forever: until released)
vitrine slot unkeep                 # let the reaper end the hold again
vitrine slot queue                  # who waits, in order
VITRINE_SLOT=light npm run build    # one call counted as light (a false match); VITRINE_SLOT=heavy: as heavy
```

A release stops only the process groups recorded for the hold (the shell Claude Code started for each heavy command and what it started), never anything found by name, so start a dev server with `run_in_background: true`. A hold that is not kept ends after 3 hours, when its session ends, when its dev server used no CPU for 15 minutes, or when nothing heavy ran for 5 minutes; the server checks every 30 s, and the hook and the command check too, so no server is needed. The Sessions page shows the slot in its bar ("2 of 3 held" with several) and on the rows of the sessions that hold one or wait, with a panel that lists each slot, releases or keeps a hold and changes the count. `vitrine doctor` says whether it is on and whether its hooks are installed. How it works: [docs/slot.md](docs/slot.md).

## The helper

A small Claude conversation on every page: ⌘J (Ctrl+J), Ask the helper at the sidebar's foot, or the command palette. It finds sessions (by words, project, ticket, state, time or a live prompt cache), tells what one did last and what it waits on, opens pages ("take me to settings"), changes the settings above with an Undo under each change ("make the text bigger", "undo that"), lists projects, To do, skills and plugins, and proposes new sessions, resumes, wakes and stops as cards: nothing starts until you press the card's button, which opens New session filled in. It never changes retention periods, its own model, limits or switch (those are yours, on the Settings page or with `vitrine settings`), the classifier's model, the heavy slot or Claude Code's own settings.

It runs in the web server through the Agent SDK with the machine's own `claude` and login (or `ANTHROPIC_API_KEY`), Haiku by default, with no tools but Vitrine's and none of the machine's Claude Code set-up, so a message costs a few hundredths of a cent. One `claude` process per message, closed when the answer ends. After `helperQuietMinutes` without a message from you the next one starts a new conversation (empty, or with a short summary); earlier ones stay in the panel's menu and conversations go after `helperKeepDays`. Its endpoints take the same checks as the hosted sessions'; past `helperDailyBudgetUsd` or your Claude usage limit it says so and waits. Its runs in `data/vitrine-helper` never show on the board. How it works: [docs/helper.md](docs/helper.md).

## The master agent

One long-lived chat on its own page: Master at the sidebar's foot, G then M, or the palette. It knows every session through short digests and its tools (what waits on you, what works, what one said last), and manages the sessions Vitrine runs: start a new one or resume an ended one, wake, stop a turn, put to sleep, compact, archive or bring back, keep awake, rename. Pick a session with @ and ask ("@Billing stop", "@Docs rename to Docs v2") and it acts at once when the server's rule allows (a cheap wake, an idle session to sleep, a reversible mark with Undo); anything else, and any session named only in words, is a card you press, showing the exact target and what will be typed. A new session is always a card: one press starts it, on the model it names. Send as mine types your own words into the picked session with no model call; its reply comes back into the chat. It cannot yet write to sessions in its own words. Every act shows in that session's Activity. It never changes what accepts permission prompts, hooks, skills, settings that are yours alone, logins, secrets, or deletes anything.

It remembers what you prefer and decide: say "remember that I ship on Tuesdays" or just state a preference, and the chat shows "Remembered: … · Undo"; a standing instruction about how it works ("as a rule, ask me before compacting") is kept only when you press Keep. Each conversation starts with the pinned and most used memories for the projects in view; "forget that" forgets one. Secrets are refused, and what sessions wrote is kept only as a note naming the session. When you start a new conversation, the cheapest model keeps up to three notes from the one before (about $0.001). The Memory page (the Master page's menu, or the palette) lists them by project with Edit, Pin, Delete, "Forget everything about this project" and Export as Markdown. Off (`masterMemory`), nothing is kept or read.

It runs in the web server through the Agent SDK beside the helper, Sonnet by default, with no shell, files or web. Per message at most 12 model turns, 20 tool calls and $0.30; per day `masterDailyBudgetUsd`. With Master acts on Also on events it also posts a line by itself, with no model, when a session waits on you, crashes or was cut off by a restart, costs far more than usual, or has answers waiting while its cache is about to go, each with a card to press where one fits (an answer chosen on To do's card, Continue, Sleep); repeats fold, at most 6 an hour and 40 a day by default, and it never writes to a session by itself. With Check-ins on (off by default) it writes one short check-in at the times you set (`masterCheckInTimes`, 09:00 by default): what needs you, what finished, what is stuck; with nothing new it writes and spends nothing. Check in now, on the page and in the palette, asks for one. A session can write to it: `vitrine master tell` leaves a message for its next turn, and `vitrine master ask` gets one answer about what your other sessions work on (never what was said in them), at most 3 an hour for a session, 20 a day and a third of the day's budget; it does nothing because a session asked, and `masterTalk` turns both off. The switch in its header (Master acts, also in the palette) stops it at once and makes open cards stale; `vitrine master off`, `vitrine master on` and `vitrine master status` do the same from a terminal. Off (`master`), the page and its endpoints go. How it works: [docs/master.md](docs/master.md).

## Pull requests and tickets

The provider sync fills in what the work model only knows by address: a pull request's title, state, CI, review and branches; a work item's title, state and type. GitHub (and Enterprise) through GraphQL, 25 records a query; GitLab (gitlab.com and self-hosted, nested groups too) through REST v4; Jira Cloud through one JQL search per 50 keys. Requests are reads only: Vitrine never writes to a provider. It also links the issues a pull request closes, and the tickets whose keys its title or branch names.

| Provider | Login, first found wins |
|---|---|
| GitHub | `VITRINE_GITHUB_TOKEN` (github.com), then a token added in Settings, Connections (github.com or an Enterprise host), then `gh auth token --hostname <host>` |
| GitLab | `VITRINE_GITLAB_TOKEN` for the host of `VITRINE_GITLAB_URL` (default gitlab.com), then the `VITRINE_GITLAB_<LABEL>_URL` and `_TOKEN` pair whose URL names the host, then a host and token added in Settings, Connections, then `glab config get token --host <host>` |
| Jira | For the site of `VITRINE_JIRA_URL`: `VITRINE_JIRA_URL`, `VITRINE_JIRA_EMAIL` and `VITRINE_JIRA_TOKEN` together. For any other site: the `VITRINE_JIRA_<LABEL>_URL`, `_EMAIL` and `_TOKEN` group whose URL names it. Then a site added in Settings, Connections: its address, the account's email and an API token |

The environment and `data/secrets.env` are read first, so a server or a script can set its logins there; for a person the app is the way. Settings, Pull requests and tickets, **Connections** lists every login, however it was given: the provider and host, where it comes from (the environment or `secrets.env`, naming the variables; added here; `gh` or `glab`), who it is (the account the provider reports when tested, or why it refused), and which projects use it, as links. Add takes a GitHub token (with the host for Enterprise), a GitLab host and token, or a Jira site with an email and API token; each form links to the provider's page that makes the token and says what it must be allowed to read, and saving asks the provider who the login is first, keeping nothing when it refuses. A login added here has Test, Edit and Remove (which names the projects that stop searching it). One from the environment or `secrets.env` has Test and **Move into Vitrine**: once a test passes it is copied into `data/connections.json`, and the page names the variables or lines to delete; Vitrine never edits a shell profile or `secrets.env`, and until they are deleted the environment still wins, as the page says.

Logins added in the app are kept in `data/connections.json`: JSON with a list per provider (`jira`: url, email, token, account, connectedAt; `github`: host, token, account, connectedAt; `gitlab`: url, token, account, connectedAt; and `composio`, one login: region, key, the Composio user Vitrine acts as and the last test, docs/composio.md), mode 0600, written whole and renamed over the old file. It is never in the database, an answer or a log line, and backups do not carry it (as they do not carry `secrets.env`).

Under a Composio key that tests, Settings, Composio lists the apps connected through it and connects new ones: Connect an app searches Composio's catalogue and opens its sign-in page in a new tab; each app is read only and for all projects until its Mode or Scope says otherwise, and Remove revokes its access at the app, deletes it at Composio and forgets it here. Jira, GitHub and GitLab stay Vitrine's own connections. Hosted sessions in an app's scope use its tools through `vitrine mcp`, within its mode (docs/composio.md, "Tools in Claude Code").

```bash
vitrine connections                                   # every login: where from, account, projects; never a token
vitrine connections add jira example.atlassian.net --email me@example.com   # the token on standard input or a hidden prompt
pbpaste | vitrine connections add github              # github.com; give the host for Enterprise
vitrine connections add gitlab gitlab.example.com < token.txt
pbpaste | vitrine connections add composio eu         # a Composio project API key and its region; only while the composio setting is on
vitrine connections test [site]                       # ask each provider who the login is
vitrine connections remove example.atlassian.net     # one added here; names the projects that stop searching it
vitrine connections move github.com                  # Move into Vitrine; prints the variables to delete
```

A label is capital letters and digits and only groups one site's variables: `VITRINE_JIRA_TEAM_URL=https://team.atlassian.net` with `VITRINE_JIRA_TEAM_EMAIL` and `VITRINE_JIRA_TEAM_TOKEN` is a second Jira site next to the one of `VITRINE_JIRA_URL`. A group missing a part is ignored. `vitrine doctor` lists each label with its host and where its token comes from, and every login with where it comes from.

A host without a login is skipped; `vitrine doctor` and `GET /api/providers` show which are configured. While a browser is connected, the server refreshes open pull requests and unfinished tickets of sessions active in the last three days every five minutes and the rest once a day; a record whose read failed waits longer each time (`syncError` says why), and a host whose rate limit is nearly spent is left alone until it resets. A ticket whose tracker is unknown (a bare key such as `PRJ-12` no URL ever placed) is never touched.

New session's Ticket field searches each project's ticket sources as you type, besides the tickets its sessions named: its GitHub repository's issues and pull requests, with the same login, and its Jira project (or a JQL filter) on a connected site. A project's page sets them under Ticket sources; left on Automatic, a GitHub remote gives GitHub, and a connected Jira site with the key its tickets share gives Jira. A Jira login is never given to a project: a site is connected once, and each project picks a site and a key (or Automatic does). Under each source a line says what it searches and as whom, or why not ("Automatic: not searching Jira, because no Jira site is connected"); Connect a Jira site (or Connect GitHub) opens the Connections form in a dialog, the address filled in when the project's tickets name a site, and comes back with that site and the suggested project key set, ready to Save. A chosen ticket is cleared with the field's button, Backspace, or No ticket in the list.

Some projects name their own GitHub or GitLab issues with a key: `WEB-142` is issue #142 of the project's repository. Vitrine infers that prefix once per project, when at least two of its keys appear in a session together with the repository's issue of the same number (and no Jira or Linear URL ever claimed the prefix); from then on those keys are the repository's issues and sync like any other. `vitrine issue-keys` lists each project's prefix and who set it (`vitrine doctor` too); `vitrine issue-keys <project> <PREFIX>` sets it, `none` turns it off and `auto` lets Vitrine infer it again. Inference never changes what was set by hand.

## Remote access

Off until you turn it on in Settings, Remote access, on the Mac. On has Tailscale's own proxy (`tailscale serve`, private to your tailnet, never Funnel) serve Vitrine at `https://<mac>.<tailnet>.ts.net`; the first time, you confirm that the Mac's name enters public certificate logs. Pair a device shows a code for 5 minutes, which you type on the phone's first screen at that address; the phone then works on your sessions in the simple mode, and never reaches the Mac-only settings, the store, the vault, hooks or remote access itself. Settings lists each paired device with Revoke, which ends its connections at once; Off ends every one. To turn it off without Vitrine: `tailscale serve --https=443 off`. A sleeping Mac cannot be reached: Settings, Sessions, Keep this Mac awake holds its idle sleep off while a session works, while remote access is on, or always (off by default). Details: [docs/remote.md](docs/remote.md).

## iPhone app

A small native shell in `ios/` for iPhone and iPad: its one screen is the web view showing your Mac's Vitrine at its remote address, with a first screen that asks for the address, links to other sites opened in the system browser, and "Cannot reach your Mac" with a quiet retry. It holds no data of its own; pair it as you would a browser. You build it with Xcode and put it on your phone by cable. Details: [docs/ios.md](docs/ios.md).

## Data, storage and backups

The board's API also serves a read-only view of the database (`/api/data/*`: tables, rows, one row with its related rows, and SELECT queries run by `vitrine sql` with a 5 s limit), disk use by session, project and kind (`/api/storage`), and a backup download (`/api/backup`); `src/shared/types.ts` documents them. The `videoRetentionDays` setting (off by default) moves videos older than that to the trash in the hourly purge, except those of pinned sessions; the trash's own retention deletes them later.

## App settings

The Settings page holds the owner's choices for every browser: kept in the store, so a change shows at once in every open tab and survives reloads; each browser keeps a copy of the look to paint before the settings arrive. A search finds a setting by its name or description and shows each group it finds whole, the settings it found tinted and their words marked; a setting that differs from its default shows a way back to it, and each group a Reset all. The groups are listed beside the settings (a chooser at the top on a phone), first in the tab order: choosing one jumps there, and `]` and `[` step to the next and previous group.

```bash
vitrine settings                       # every setting, its value, and the default when changed
vitrine settings --json                # every setting with its type, default, allowed values and description
vitrine settings get accent
vitrine settings set terminalFontSize 15
vitrine settings set sidebarHidden days,usage
vitrine settings reset accent          # or every setting, without a key
```

A value a setting does not take is refused, naming what it takes. Inside a Claude Code session `vitrine settings set` and `reset` refuse the settings that hold sessions (accepting permission prompts, spending and scheduling limits, how sessions start, the master, the vault, which notices show) and those that are the same on every linked computer (how the pages look and are ordered): you change those here or in your own terminal. The same through the API: `GET /api/settings`, `PATCH /api/settings` (one or several), `POST /api/settings/reset` (`{ "keys": [...] }`, or every setting), `GET /api/settings/registry`. Writes must come from this server's own pages on this machine (or carry the board access token), and a session's are refused: it uses the command. The registry, `src/shared/settings-registry.ts`, is the one list of them:

| Group | Key: default |
|---|---|
| Appearance | `theme`: system (light, dark), `accent`: blue (teal, pink, graphite), `glass`: full (reduced, solid), `uiDensity`: comfortable (compact), `textSize`: default (small, large, larger, largest), `chatWidth`: wide (narrow, wider, full), `reduceMotion`: system (on, off) |
| Terminal | `terminalFont`: system (SF Mono, Menlo, JetBrains Mono, Fira Code, Cascadia Code, Source Code Pro, IBM Plex Mono, custom), `terminalFontName`: none, `terminalFontSize`: 13 px, `terminalLineHeight`: 1.15, `terminalCursor`: block (bar, underline), `terminalCursorBlink`: on, `terminalScrollback`: 10,000 lines, `terminalTheme`: app (paper, graphite, midnight) |
| Layout | `startPage`: sessions (todo, board: Everything), `sidebarOrder`: the usual order (Inbox where Unread was), `sidebarHidden`: none (Settings always shows, at the sidebar's foot) |
| Everything | `defaultView`: board by ticket, `boardSort`: last active, `density`: comfortable cards, `hiddenProjects`: none |
| Sessions | `sessionsGroup`: project, `sessionsOrder`: needs you first, `sessionsDensity`: compact (comfortable: the list's rows, headings and text a size larger), `iconFetch`: on (fetch icon sets from esm.sh; [docs/icons.md](docs/icons.md)), `systemNotifications`: on, `sessionSleepAfterHours`: 6, `sessionArchiveAfterDays`: 30, `sessionSelfControl`: on (a session may put itself to sleep or archive itself when you tell it to), `sessionEagerResume`: 3, `sessionRestartWithinHours`: 12, `sessionContinueAfterRestart`: off, `keepMacAwake`: off (or while a session is working, while remote access is on, either, always: the web server holds the Mac's idle sleep off then, [docs/remote.md](docs/remote.md#while-the-mac-sleeps); Mac-only), `keepAwakeOnBattery`: off (hold it on battery too), `startPermissionMode`: Claude Code's own default (or manual, plan, acceptEdits, auto, dontAsk, bypassPermissions: `claude --permission-mode` for every new session), `startEffort`: Claude Code's own default (or low, medium, high, xhigh, max), `startAddDirs`: none (up to 8 absolute folders, `--add-dir`; the three are the owner's alone and apply once the session daemon runs a build that has them: [docs/sessions.md](docs/sessions.md#start-options)), `sessionDefaultView`: chat (terminal), `chatHookNotes`: folded (the notes Vitrine's hooks add under a prompt in the chat, in one line that opens; open, hidden; your answers show either way), `ticketStartsWork`: on (a new session made for a ticket, with no first prompt typed, starts on it at once with `ticketStartPrompt`: "Start work on {key}: {title}. Read the ticket first ({url}), check what it says against the code, then tell me your plan and begin.", a value not known leaving out its part), `coldSendWarn`: on (ask before a send that reads a context larger than `coldSendAt`, 500,000 tokens, again because its cache is gone), `askSpendUsd`: 1 (the most one question to a session, Ask, may cost, in US dollars), `askSpendDayUsd`: 5 (the most a day's questions may cost together) |
| Permission prompts | `autoAccept`: nothing (edits, edits-commands, everything), `autoAcceptWaitSeconds`: 20 (0 to 600), `autoAcceptSessions`: hosted (switched, all), `autoAcceptNever`: none (your own words). See [Accepting prompts by itself](docs/chat.md#accepting-prompts-by-itself) |
| Instructions | `instructions`: full (short, off): Vitrine's block in `~/.claude/CLAUDE.md`. Shown under Sessions |
| Questions | `questionTool`: on, `questionToolOnly`: off, `questionWaitSeconds`: 75 (10 to 100). See [Questions for the owner](docs/questions.md) |
| Classifier | `classifier`: on (sends each session's first prompts to a small model through your own `claude` login to pick its task type; `VITRINE_CLASSIFIER_MODEL=off` keeps it off). Shown under Sessions |
| Retention | `trashRetentionDays`: 30, `videoRetentionDays`: keep for good, `todoExpiryDays`: 30, `todoRemindAfterDays`: 3, `skillsTrashDays`: 30 |
| Helper | `helper`: on, `helperModel`: haiku (sonnet, opus), `helperQuietMinutes`: 15, `helperAfterQuiet`: empty (with a summary), `helperDailyBudgetUsd`: 1.00, `helperKeepDays`: 7 |
| Master | `master`: on, `masterModel`: sonnet (haiku, opus), `masterActs`: when spoken to (off, also on events), `masterConfirm`: ask with a card (act right away), `masterEventsPerHour`: 6, `masterEventsPerDay`: 40, `masterDailyBudgetUsd`: 3.00, `masterSendsPerSessionHour`: 3, `masterTalk`: on, `masterKeepDays`: 30, `masterMemory`: on, `masterMemoryNotes`: on, `masterOwnRules`: on, `masterCheckIns`: off, `masterCheckInTimes`: 09:00 |
| Inbox | `inboxMuted`: slept, cache (the kinds not kept), `inboxToasts`: on, `inboxKeepDays`: 30 |
| Compaction | `compactReminders`: on, `compactRemindAt`: 60 (% of the auto-compact window), `compactRemindEvery`: 10 (%), `compactContinue`: on, `compactHandoffDir`: empty (`.claude/handoffs` in the project's main checkout) |
| Usage | `usageFlag`: normal (off, low, high), `usageFlagFloorUsd`: 5.00, `usageShowCost`: on, `usageSessionKeepDays`: 365, `usageDayKeepDays`: keep for good, `planLimits`: on, `planLimitsRefresh`: off, `planLimitsWarnAt`: 90, `planLimitsAccountsFile`: empty (off) |
| Improvements | `improvements`: on, `promptAudit`: on (once a month Claude Code audits its instruction files and skills here and lists what it finds, changing nothing), `improveReviewer`: off (a reviewer agent judges waiting suggestions in batches and drafts each change, changing no file); `improveModel`: Opus 5.5 (or Sonnet 5.5); a batch starts by itself once `improveBatchMin`: 12 wait, or the oldest waited `improveMaxWaitDays`: 4 with at least 3 waiting; `improveMinHours`: 12 between batches, `improveRunsPerWeek`: 4, `improveRunUsd`: $1.50 a batch, `improveBudgetWeekUsd`: $5 a week, `improveRunAt`: empty (any hour; or a whole hour such as `06:00`); `improveApply`: off (Apply writes approved changes to the global instructions, a `CLAUDE.local.md`, a personal skill or a project section, with checks, a backup and Undo); `improvePrune`: off (monthly, or when a file nears its size budget, a prune batch proposes to keep, merge, shorten, move or remove the rules the loop added that are past their review date). See [docs/improvements.md](docs/improvements.md), "When the reviewer runs", "The prompt audit", "Applying" and "Closing the loop" |
| Desktop app | `panelShortcut`: Ctrl+Option+Space (Ctrl+Alt+Space on Linux), `captureShortcut`: Ctrl+Option+N (Ctrl+Alt+N on Linux), `captureTarget`: master (session), `desktopNotifications`: on (once the system lets the app notify), `notificationAnswers`: on, `notificationsHide`: off, `editorProgram`: the first found, `terminalProgram`: the system's own, `openAtLogin`: off. Only on this computer. See [docs/desktop.md](docs/desktop.md) |

Everything's order and the Sessions list's grouping and order are the defaults for a browser that has not picked its own. Terminal changes reach open terminals without a reload.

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
| `VITRINE_CLASSIFIER_MODEL` | `haiku` | Model that picks a session's task type; `off` turns the classifier off whatever the `classifier` setting says. `install.sh` saves it in `data/config.json` |
| `VITRINE_CLAUDE_BIN` | `claude` on `PATH` | The `claude` command the classifier and the helper call (the helper also looks in `~/.local/bin`, `~/.claude/local`, `/opt/homebrew/bin` and `/usr/local/bin`) |
| `ANTHROPIC_API_KEY` | the machine's Claude Code login | An API key the helper's `claude` uses instead; read from the environment or `data/secrets.env` |
| `VITRINE_HELPER_DEBUG` | off | `1`: Claude Code's standard error from the helper's runs goes to the server's log |
| `VITRINE_PROVIDER_SYNC` | on | `off`: the server never refreshes pull requests and tickets on its own; a manual sync still runs |
| `VITRINE_TOKEN_HELPERS` | on | `off`: no logins from `gh` or `glab`, only Vitrine's own secrets |
| `VITRINE_SESSION_SHELL` | your login shell | The shell whose startup files give a hosted terminal its environment (sh, bash, zsh, dash or ksh; anything else falls back to `/bin/sh`) |
| `VITRINE_SESSION_CLAUDE` | `claude` on the PATH that shell sets | The command a hosted terminal runs |
| `VITRINE_SESSION_LAUNCH` | none | `shell`: every hosted terminal starts the login shell on itself, which then runs `claude`, instead of `claude` with the environment read beforehand |
| `VITRINE_SESSIONS_SOCKET` | `<data>/terminals/daemon.sock` | The session daemon's socket |
| `VITRINE_HERDR_BIN` | `herdr` on `PATH` | The herdr `import-herdr` reads |
| `VITRINE_AWAKE_BIN`, `VITRINE_PMSET_BIN` | `/usr/bin/caffeinate`, `/usr/bin/pmset` | Tests only: the program Keep this Mac awake holds with (given caffeinate's arguments) and the one it reads the power source with |
| `VITRINE_IOREG_BIN` | `/usr/sbin/ioreg` | Tests only: the program `vitrine presence` reads the last input, the lid and the lock with on a Mac ([docs/machine.md](docs/machine.md)) |
| `VITRINE_COMPUTER_WORD` | `Mac` on macOS, else `computer` | What Vitrine calls the computer it runs on. The pages take it when they are built ([docs/web.md](docs/web.md#the-word-for-this-computer)) |
| `VITRINE_TAILSCALE_BIN` | `tailscale` on `PATH`, else the Mac app's binary | The program remote access's way in runs ([docs/remote.md](docs/remote.md)) |
| `VITRINE_GITHUB_TOKEN`, `VITRINE_GITLAB_TOKEN`, `VITRINE_GITLAB_URL`, `VITRINE_JIRA_URL`, `VITRINE_JIRA_EMAIL`, `VITRINE_JIRA_TOKEN`, `VITRINE_BOARD_TOKEN` | `data/secrets.env` | Secrets; the environment wins over the file, and both over a login added in Settings, Connections (`data/connections.json`). For servers and scripts; a person adds logins in the app |
| `VITRINE_JIRA_<LABEL>_URL`, `_EMAIL`, `_TOKEN`; `VITRINE_GITLAB_<LABEL>_URL`, `_TOKEN` | `data/secrets.env` | More Jira sites and GitLab hosts, one labelled group each (see [Pull requests and tickets](#pull-requests-and-tickets)) |

`install.sh` saves host, port, URL and the classifier model in `data/config.json`.

## Development

Working on Vitrine itself: start with [`CLAUDE.md`](CLAUDE.md) and [`docs/`](docs/). The parts and where each one lives: [docs/architecture.md](docs/architecture.md#parts).

```bash
bun install && (cd web && bun install)
bun src/cli/main.ts --help          # the command, from source
VITRINE_PORT=4748 bun src/server/serve.ts   # the API the dev UI talks to
cd web && bun run dev               # the UI with hot reload, in a second terminal
bun test tests/cli.test.ts          # one test file (also records-cli, hook, rules, card, classify, ...); scripts/pinned-bun test ... for the pinned Bun
bun test tests/session-cli.test.ts  # the session daemon with a fake claude (also session-daemon, terminal, terminal-bridge, hosted)
bun run build                       # web/dist and dist/vitrine
bun tests/e2e/seed.ts /tmp/demo     # a complete demo store; prints how to serve it
(cd web && bun run build) && bunx playwright test --project=chromium --workers=1   # the end-to-end test
```

CI runs Biome, the typecheck, every test, the UI build and the end-to-end test on each pull request.

`package.json` pins the Bun that builds and tests Vitrine: `devDependencies.bun`, an exact version that `bun install` fetches into `node_modules`. CI, `install.sh`, `./deploy` and the package scripts read it there; `scripts/build-bin` builds `dist/vitrine` with it and fails rather than use the machine's Bun, and `vitrine --version` names the Bun a binary was built with. It is not 1.3.8: that release sometimes hangs at startup, a transpiler thread spinning in mimalloc's v3 allocator ([microsoft/mimalloc#1206](https://github.com/microsoft/mimalloc/issues/1206), shipped by [oven-sh/bun#26519](https://github.com/oven-sh/bun/pull/26519), reverted in 1.3.9 by [#26783](https://github.com/oven-sh/bun/pull/26783)). To move it: `bun add -d -E bun@<version>`, then `scripts/pinned-bun test tests/bun-pin.test.ts`. Volta runs a project's own `bun` inside it, so before the first install there it refuses; start that install elsewhere: `(cd / && bun install --cwd "$OLDPWD")`.

The end-to-end test (`tests/e2e/app.e2e.ts`) opens the app in Chromium and walks the core journeys: the board and its groups, a session's rows, tiles, lightbox and player, editing, trash and undo, pin, sort, unread, search, the day view, usage, projects, a work item, settings, the data page, storage and the keyboard. It fails on any console error or failed request. Playwright starts the server (`tests/e2e/server.ts`) on a free port over a store `tests/e2e/seed.ts` builds in a temporary folder: sessions in every state, every item kind and record kind, tickets and pull requests, transcripts, a git repository, a trashed item. Nothing reaches the network or the real `~/.claude`. When it fails in CI, the run keeps the Playwright report and traces as an artifact.
