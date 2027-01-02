# Vitrine

Vitrine is a page on your own computer for your Claude Code sessions: it runs them, each in its own terminal that keeps going when you close the browser, and it shows what each one did. You look at the result (videos, screenshots, diagrams, files and links) and answer its questions there, in place of reading a report in a terminal.

<!-- A picture of the Sessions page goes here: docs/images/sessions.png, taken from the demo store (bun run demo-seed). -->

**Who it is for:** a person who runs several Claude Code sessions a day on a computer of their own, and wants to see what each one did, what it asks and what it needs next. It is for one person: there are no accounts, and its teams are of sessions, not of people.

**The state it is in:** early (0.3), and changing often. It was built on one Mac first, and macOS gets most of the use. Linux works, also as a server without a screen; its desktop parts are the least tested. Windows is not supported. You install it from this repository and build it on your machine; there is no download to run.

**The licence:** source available, free for non-commercial use ([below](#licence)).

**Documentation:** [vitrine.hexrw.com](https://vitrine.hexrw.com). The same user guide is in [`guide/`](guide/) and inside the app, and how the code works is in [`docs/`](docs/). **Help and faults:** [below](#versions-and-reporting-a-problem).

**You need** a Mac or a Linux machine that you alone use, Bun 1.3 or newer, git, and Claude Code 2.1.326 or newer, logged in ([how to check each](#before-you-start)).

Three things to know before you install:

- **It writes into Claude Code's own files:** instructions, skills, hooks, allow rules and a tool, besides a command and two background services. The install prints the list with your real paths and asks before it writes any of it; `./install.sh --uninstall` takes it out again ([the list](#what-it-changes-on-your-machine)).
- **It uses a little of your Claude plan:** a small model reads the first prompts of each new session, and once a month Claude Code audits your instructions, usually for a dollar or two ([what runs by itself, and how to turn it off](#what-runs-by-itself)).
- **The page has no password,** and it holds what your sessions did, any secret on their screens too. Install it only on a computer that you alone use ([read this before you install](#read-this-before-you-install)).

Then, in a terminal:

```bash
git clone https://github.com/hexrw/vitrine && cd vitrine && ./install.sh
```

`vitrine open` opens the page. Then: your first ten minutes there, step by step, in [Start here](guide/start/start-here.md); what people do in Vitrine, each with its steps, in [I want to …](guide/start/i-want-to.md). The install in detail, with its flags: [Install on a machine](#install-on-a-machine).

## Read this before you install

- Vitrine runs on your computer, under your user account, for you alone.
- It adds instructions, skills, hooks, allow rules and a tool to Claude Code. Every Claude Code session you run on this computer reads the instructions, also the ones you start outside Vitrine, so each one uses slightly more of your plan.
- It keeps a local copy of what your sessions did, in `data/` in this folder. That includes any secret that was shown on their screens.
- The page has no password. Anyone who can use your user account can read it and type into your sessions, and typing into a session runs commands as you.
- Another user account on the same computer can change nothing without the board access token ([On a server](#on-a-server)), and gets no terminal, vault, mailbox, SQL page or backup. It can still open the page's address and read the rest: every session with its whole conversation, its changes and the text of the files in them, attachments and published files, records, projects and tickets, skills, settings, and the live updates. When Vitrine cannot tell whose request it is, it lets it in ([how a request is checked](docs/architecture.md#how-a-request-is-checked)). So install Vitrine only on a computer that you alone use.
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

Install from a clone, as below. A shorter way, one line without Bun, git or a build, starts with the first release that brings a finished program; the [releases page](https://github.com/hexrw/vitrine/releases) has none yet ([From a release](#from-a-release)).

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
| `--restart-sessions` | Restarts the session daemon even when nothing requires it, so it runs the new build; its running sessions end and come back sleeping. `vitrine daemon restart --when-idle` waits until nothing works |
| `--no-instructions` | Sessions are told nothing when they start, now and after updates: turns the setting **Instructions for Claude** off, and takes out a block an older version left in `~/.claude/CLAUDE.md`. With `--uninstall` it leaves that block |
| `--no-hooks` | Leaves `~/.claude/settings.json` and the `ask_owner` entry alone: no Vitrine hooks or rules added, updated or removed. Sessions are then told nothing of Vitrine, except by a block that an older version left in `~/.claude/CLAUDE.md`, which stays |
| `--desktop` | Also builds the desktop app, a window of its own for the page ([docs/desktop.md](docs/desktop.md)); needs Rust. Remembered for the next updates |
| `--dry-run` | Changes nothing and asks nothing; prints a `would change:` line for each change, and how to go on |
| `--plan` | The same, and first says which kind of install this is: a checkout at a commit, or a release with its version |
| `--uninstall` | Removes what the install wrote outside this folder (below). Keeps your data |

It prints a `changed:` line for each change and is safe to run again: it changes only what differs. `./install.sh --help` lists the flags and the settings it reads from the environment ([Settings](#settings)). `setup-browser` runs `bun install` here and downloads the Chromium of the Playwright version pinned in `package.json`, unless it is already cached; without it, the Playwright of the project the command runs from is tried, with the installed Google Chrome as the browser.

### From a release

**Not yet:** this works from the first release on that has archives on the [releases page](https://github.com/hexrw/vitrine/releases). Until then the line says that there is none and changes nothing.

```bash
curl -fsSL https://raw.githubusercontent.com/hexrw/vitrine/main/get.sh | sh
```

It needs macOS 13 or newer, or a Linux with glibc, on arm64 or x64; `curl`, `tar`, and Claude Code, logged in. No Bun, no git, no `sudo` and no GitHub login. [get.sh](get.sh) downloads this machine's archive into `~/.vitrine/versions/<version>`, compares its checksum with the release's before it opens it, and starts the `install.sh` inside. That one asks one question, and shows the whole list of the next section when you answer `d`. It also downloads the Claude Agent SDK, which is Anthropic's and under [its own terms](https://code.claude.com/docs/en/legal-and-compliance), from the public npm registry; the program does not bring it.

To read the script before it runs, take it in two steps. A tag in place of `main` gives the script of that version:

```bash
curl -fsSLO https://raw.githubusercontent.com/hexrw/vitrine/main/get.sh
less get.sh                 # read it
sh get.sh --plan            # what it would download, and where to; changes nothing
sh get.sh
```

The checksum lies beside the archive, on the same page. It tells you that the download is whole and is the file the release names. It does not tell you who made that file: somebody who could exchange the archive there could exchange the checksum too. The macOS programs are signed without an Apple developer's name (ad hoc), so the signature says no more than that either.

| | From a clone | From a release |
|---|---|---|
| The program | Built here, in the folder you cloned | `~/.vitrine/versions/<version>`; the link `~/.vitrine/current` names the one in use |
| Your data | `data/` in that folder | `~/.vitrine/data` |
| Update | `vitrine update` | The same line again; `vitrine update` prints it |
| Another version | `git checkout v<number> && ./install.sh` | `sh get.sh --version <number>` |
| The desktop app, and the browser of `vitrine shot` and `vitrine record` | `./install.sh --desktop`, `vitrine setup-browser` | Not yet. `shot` and `record` use the Playwright of the project they run in |

The installer's flags go behind the line: `... | sh -s -- --no-hooks`. `--yes` goes ahead without asking, as where there is no terminal. An update leaves the older versions in `~/.vitrine/versions`; delete one once `vitrine doctor` no longer says that the session daemon runs older code. `vitrine doctor` says which of the two kinds your install is. Beside an install from a clone the line stops: a release would start with no sessions.

### What it changes on your machine

Outside this folder, and only after you say yes. The install prints this list with your real paths before it asks; an update lists only what changes.

| What | Where | Why |
|---|---|---|
| The `vitrine` command | `~/.local/bin/vitrine`, a link to `dist/vitrine` (`VITRINE_BIN_DIR` moves it) | You and your sessions run it |
| Skills | One link per folder of `skills/` in `~/.claude/skills` | They teach Claude Code how to publish, record, ask and keep the card |
| Instructions | Nothing in your `CLAUDE.md`. A hook tells each session when it starts: one Vitrine runs about a dozen short rules (look in Vitrine before saying something is missing, show the work on the session's page, keep its card, ask, verify), at most 2,400 characters; one you start elsewhere three sentences; a subagent two. Settings, Sessions: **Instructions for Claude** and **Sessions started outside Vitrine**. `vitrine instructions` prints them. An update takes out the block that older versions wrote in `~/.claude/CLAUDE.md`, and nothing else in that file, and keeps a copy beside it | The skills the text names carry the detail |
| Hooks and allow rules | `~/.claude/settings.json`, copied first to `settings.json.vitrine-backup` | Listed below. Everything else in the file stays as it was |
| The `ask_owner` tool | A user-scope MCP server named `vitrine` in `~/.claude.json` (`claude mcp add --scope user`) | Sessions ask you questions on the board ([docs/questions.md](docs/questions.md)) |
| Two background services | launchd agents `com.vitrine.server` and `com.vitrine.sessions` in `~/Library/LaunchAgents` (macOS); systemd user units `vitrine.service` and `vitrine-sessions.service` in `~/.config/systemd/user`, or under `XDG_CONFIG_HOME` when that is set (Linux) | The web app at `http://localhost:4747` (it opens on Sessions; the board is Everything, `/everything`), listening on `127.0.0.1:4747` only ([On a server](#on-a-server)), and the terminals of the sessions Vitrine runs |
| Your data | `data/` in this folder (`VITRINE_HOME` moves it) | The database, files, settings and logs |

The task-type classifier sends each session's first prompts to a small model (`haiku` by default) through your own `claude` login, so it counts against your Claude plan. Turn it off in Settings (Sessions, Task-type classifier) or with `vitrine settings set classifier off`; `VITRINE_CLASSIFIER_MODEL=off ./install.sh` keeps it off whatever the setting says. `vitrine doctor` says whether it is on.

Hooks in `settings.json`. The command hooks run `~/.local/bin/vitrine hook <name>` and are marked by that command, so installing again changes nothing and uninstalling removes only them; the `http` hooks post to the board with a secret of their own (`<data>/hooks/token`), and a board that is down makes them fail silently.

| Hook | What it is for |
|---|---|
| `SessionStart` | What Vitrine tells the session, by where it was started (**Instructions for Claude**), and its card, both again after compaction, with its handoff; for a long-living session its charter and playbook ([docs/long-living.md](docs/long-living.md)). Each is an answer of its own |
| `SubagentStart` | Two sentences for a subagent: look in Vitrine before saying that something is missing |
| `UserPromptSubmit` | Your answers waiting for the next prompt, the task-type classifier, compaction reminders |
| `PostToolUse` | On Bash, file edits and MCP tools: reminders to record changes outside version control and how the work was confirmed, an icon, compaction reminders |
| `PostToolUseFailure` | On Bash: the same command failing again and again ([docs/improvements.md](docs/improvements.md)), and a command that says a login is missing ([docs/blocked.md](docs/blocked.md)) |
| `PermissionDenied` | What the check of auto mode refused the session, and why: kept in the list of what was refused, and shown to you when the session cannot go on ([docs/blocked.md](docs/blocked.md)). It says nothing to the session |
| `PreCompact` | Before Claude Code compacts by itself: what the summary of a long-living session, or of a run of a routine that keeps a memory, must keep ([docs/long-living.md](docs/long-living.md#before-claude-code-compacts-by-itself)); nothing for any other session |
| `Stop` | What was refused in the turn and whether it ended because of that ([docs/blocked.md](docs/blocked.md)); a compaction reminder that went unanswered ([Compaction and handoffs](guide/sessions/compaction-and-handoffs.md)) |
| `MessageDisplay` | `http`: the chat view's lines ([docs/chat.md](docs/chat.md)) |
| `PermissionRequest` | `http`: permission prompts answered from the board ([docs/chat.md](docs/chat.md)) |
| `PreToolUse` | On `AskUserQuestion` while the question tool is on (the default); on Bash and Monitor while the never-run list has a line (it does by default, [docs/chat.md](docs/chat.md#the-never-run-list)) or "Coordinate heavy commands" is on ([The heavy slot](guide/slot/the-heavy-slot.md)), or while a session is long-living, for what it may not do with nobody there ([docs/long-living.md](docs/long-living.md#the-guard)) |
| `SessionEnd` | Frees a session's heavy slot; only while "Coordinate heavy commands" is on |

Allow rules in `permissions.allow`, so a session does these without a permission prompt:

| Allow rule | Lets a session |
|---|---|
| `Bash(vitrine compact *)` | Compact itself with a handoff ([Compaction and handoffs](guide/sessions/compaction-and-handoffs.md)) |
| `Bash(vitrine wake *)` | Ask to be woken later ([Wake-ups](guide/scheduling/wake-ups.md)). `vitrine wake-check`, which has Vitrine run a command, has no rule |
| `Bash(vitrine session sleep *)` | Put itself to sleep once its turn has ended; the command takes no other session |
| `Bash(vitrine session archive --why *)` | Archive itself once its turn has ended; `--why` is refused with another session's id, and `session archive <id>` and `session stop` have no rule |
| `Bash(vitrine remind *)` | Set a reminder for you |
| `Bash(vitrine routine *)` | Propose a routine; it runs nothing until you accept it ([Routines](guide/scheduling/routines.md)) |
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
| `Bash(vitrine blocked *)` | Say what it cannot go on without, take its own back, and read what it was refused ([docs/blocked.md](docs/blocked.md)); it allows it nothing |
| `Bash(vitrine next *)` | Keep a long-living session's own list of what is left to do, which allows it nothing ([docs/long-living.md](docs/long-living.md)) |
| `Bash(vitrine charter propose *)` | Propose a change of its charter, which waits for your Keep or Drop; the rest of `vitrine charter` has no rule |
| `Bash(vitrine team)` | Read who is in its team and what each does ([docs/teams.md](docs/teams.md)). Making a team or changing one has no rule |
| `Bash(vitrine team list *)` | List the teams |
| `Bash(vitrine team on *)` | Say in its team what it works on |
| `Bash(vitrine team blocked *)` | Say in its team that it is blocked, and on what |
| `Bash(vitrine team done *)` | Say in its team that its task is done |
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
| Wake-ups: a session asks to be woken later, at a time or once something has happened, and goes on then | **Let Vitrine wake and start sessions by itself** (Scheduling): on | Yes, when a session has set one. It needs no permission prompt for that, but for one that waits on a command (`vitrine wake-check`) | 5 in a row, 12 a session a day, 40 a day in all; $5 each, $25 a day |
| Routines: sessions on a schedule | The same setting: on | Only routines you added or accepted; a new install has none | 30 runs a day, 60 minutes and $5 a run, the same $25 a day |
| Audits once a month what Claude Code is told here: your instructions and skills, and those of the three projects you use most, with Sonnet. It changes nothing | **Prompt audit** (Improvements): on | Yes, once a calendar month, the first time about ten minutes after the server starts | $1.50 a folder, $5 an audit, less what the week's reviews spent |
| Reviews the improvements that sessions suggest | **Review suggestions** (Improvements): off, with Opus | Only once you turn it on | $1.50 a batch, 4 batches and $5 a week |
| Reads how much of your plan is used | **Read plan limits** (Usage): on. **Refresh plan limits by themselves**: off | Only along with a run above. The refresh asks every 10 minutes while a page is open | Sends Claude nothing to answer |
| Reads the limits an account switcher keeps of your other Claude subscriptions | **Show every subscription an account switcher knows** (Usage): on | At most once a minute, when a page asks or its timer runs | Nothing: one file on this machine, read only; names, shares and reset times |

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

An install [from a release](#from-a-release) is updated with the line that installed it. In a clone, `vitrine update` fetches, shows what would come and asks, then pulls and runs the install, and ends with the new version, or says that the new server does not answer (exit status 3). `vitrine update --check` only says whether an update waits (exit status 0 none, 10 some), and `--yes` goes ahead without asking. It refuses when the folder has local changes or is on a branch that follows no remote one, and inside a Claude Code session. Nothing looks for updates by itself.

By hand, in Vitrine's folder, also when you installed with a flag such as `--no-hooks` (give it again):

```bash
git pull && ./install.sh
```

Run the install right after the pull: the skills are links into this folder, so the pull changes what every session reads at once, and the hooks call the built command. The install rebuilds when the sources changed and restarts the server. It lists and asks only when something outside the folder changes (a new hook, rule or skill, a changed service); otherwise it asks nothing.

The session daemon keeps running the build it started with, so the sessions in its terminals go on. The install restarts it by itself only when its protocol changed, and names that restart in its list before it asks. `vitrine daemon restart --when-idle` restarts it once nothing works. `./install.sh --restart-sessions` restarts it now, to run the new build: every terminal it runs ends, and those sessions come back sleeping and resume when you open or prompt them. `vitrine doctor` says when the daemon runs older code.

### Versions and reporting a problem

`vitrine --version` prints one line: the version, the commit it was built from and the Bun that built it, such as `vitrine 0.3.0 (1a2b3c4d), built with Bun 1.3.14`. The version number does not change with every update; the commit does, and `+changes` after it means the folder had changes of its own when Vitrine was built. `vitrine doctor` starts with the same line. [CHANGELOG.md](CHANGELOG.md) says what each version changed, what may surprise you after an update, and the known limits.

```bash
vitrine --version
vitrine doctor
```

Something is broken, or you cannot get on: [open an issue](https://github.com/hexrw/vitrine/issues/new/choose) with the output of both, what you did and what you saw. An issue is public. Read the output of `vitrine doctor` first and take out what is private: it prints folder paths with your user name, the GitHub, GitLab and Jira hosts and accounts you use, and your projects' names. A way to get past one of Vitrine's protections is reported in private instead: [SECURITY.md](SECURITY.md).

When an update changes the database's schema, the install first keeps a copy of the database in `data/backups/` (the last three). An older Vitrine still runs on a database that a newer one changed: it leaves out what it does not know, and `vitrine doctor` warns about it. To keep the stored files too, run `vitrine backup ~/vitrine-backup.tar` before the update ([Back up and restore](guide/search-and-data/backup-and-restore.md)).

### Uninstall and what stays

```bash
vitrine uninstall                 # from any folder, in your own terminal
./install.sh --uninstall          # the same, from the checkout
```

`vitrine uninstall` runs the uninstall of the checkout it was built in. It lists what it will remove and what stays, and asks the same way (`--yes` goes ahead without asking; without a terminal and without `--yes` it stops with exit 2, and inside a Claude Code session it is refused): the command link, the skill links, the `CLAUDE.md` block (a copy of the file as it was stays beside it), the hooks and allow rules with `settings.json.vitrine-backup`, the `ask_owner` entry, both services (the sessions running in the daemon end), and the desktop app with its settings when there is one; remote access, when it is on, is turned off, or the command that does it printed. `CLAUDE.md`, `settings.json`, the skills folder and `~/.local/bin` go too when nothing at all is left in them (`{}` for the settings); one with anything of yours in it stays. It leaves, and prints where: your data (`data/`, or `VITRINE_HOME`), Playwright's browsers if `vitrine setup-browser` downloaded them (`~/Library/Caches/ms-playwright` on macOS, `~/.cache/ms-playwright` on Linux, shared with any other project using Playwright), and this folder. `vitrine uninstall` then prints each of those with its size where it counts and the `rm -rf` that removes it; `vitrine uninstall --delete-data` also deletes the data folder once you type its name (never with `--yes` alone). Nothing else of Vitrine's stays on the machine. Settings ends with the same command to copy.

### For the repository's own deploy

`./deploy` and the Ansible role install Vitrine with the provider tokens from an encrypted vault, on this machine or others over SSH. They need a vault of your own and its password, and are not for a normal install. The role runs `./install.sh --yes` for the shared steps, so both ways install the same thing.

```bash
git clone https://github.com/hexrw/vitrine && cd vitrine
./deploy --check --diff     # what would change
./deploy                    # this machine, from this checkout
./deploy -l server          # a machine listed in ansible/inventory.yml, over SSH
./deploy system -K          # optional, Linux, sudo: ffmpeg, Chromium's libraries, linger
```

Needs `ansible-core` on the machine running it, and the vault password. On another machine the role installs Bun when it is missing, clones the repo into `~/vitrine` at `vitrine_version`, writes the secrets and, with `vitrine_tailscale_serve`, serves the board on the tailnet. Every path, port, URL, version and switch is a role variable, so another playbook can install it for several users on one machine. Variables, vault commands and the home-server example: [`ansible/README.md`](ansible/README.md).

### Secrets

You need no token or password to install Vitrine. Logins for GitHub, GitLab and Jira are added later, on the Settings page under **Connections** ([Tickets and connections](guide/projects/tickets-and-connections.md)), and are never stored in the database.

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

`tailscale serve` cannot add a header, so by itself it shows the board and changes nothing. To work on the server from your own devices, leave that command out and turn on [remote access](guide/remote/turn-on-remote-access.md) instead, which serves the same port itself and lets in only the devices you pair; `ansible/README.md`, ["A server beside your own computer"](ansible/README.md#a-server-beside-your-own-computer), has the steps for a server without a browser.

### From the browser

Typing into a session runs commands as you, so the page takes that only from this computer and your own account, from a device you paired, or with the board access token. A request from another site in your browser, from another computer or from another account is refused; one whose sender Vitrine cannot tell is let in. How each request is checked, and what that does not stop: [docs/architecture.md](docs/architecture.md#how-a-request-is-checked).

### The service on Linux

The systemd user unit restarts the server when it fails (`Restart=on-failure`, after 5 s) and gets a `PATH` of its own, built at install time: the folders `bun`, `node`, `ffmpeg`, `gh`, `glab` and `claude` were found in, those of snap, Linuxbrew, `~/.local/bin`, `~/.cargo/bin` and `~/.bun/bin` that exist, and the system's. A folder everybody may write to is left out. `vitrine doctor` lists which of these tools the server finds; after installing one somewhere new, run `./install.sh` again.

To move an existing Vitrine, make a backup and restore it there: [Move to a new machine](guide/search-and-data/backup-and-restore.md#move-to-a-new-machine). Copying the whole folder including `data/`, with Vitrine stopped, and running `./install.sh` there works too.

## Use

Open the page with `vitrine open`. It starts in the simple view: Sessions, the Map, To do, the Inbox, Search, Usage, the Guide and the Settings you need first. **Advanced mode**, under **More pages** at the foot of the sidebar, shows the rest. A phone always shows the simple view.

| I want to | How |
|---|---|
| take the first steps | [Start here](guide/start/start-here.md) |
| start a session, or go on with an old one | [Start a session](guide/sessions/start-a-session.md), [Resume a session](guide/sessions/resume-a-session.md) |
| see and answer what waits on me | [To do and questions](guide/todo/to-do-and-questions.md) |
| be told when a session needs me, and answer there | [Notifications on your computer](guide/todo/notifications.md) |
| see every session at once, as one picture | [The Map](guide/sessions/the-map.md) |
| have several sessions work on one goal | [Teams](guide/sessions/teams.md) |
| see what a session made, and say if it is right | [See what a session made](guide/sessions/see-what-a-session-made.md) |
| leave a session to work alone, safely | [Leave a session to work alone](guide/sessions/leave-a-session-to-work-alone.md) |
| keep one session going for days or weeks | [Long-living sessions](guide/sessions/long-living-sessions.md) |
| run something every day | [Routines](guide/scheduling/routines.md) |
| keep the computer awake while sessions work | [Keep this Mac awake](guide/remote/keep-this-mac-awake.md) |
| use it from my phone, also away from home | [Use Vitrine away from home](guide/remote/away-from-home.md) |
| join two computers, or move a session to the other one | [Link two computers](guide/remote/link-two-computers.md), [Move a session](guide/remote/move-a-session.md) |
| have it in a window of its own | [The desktop app](guide/start/the-desktop-app.md) |
| connect GitHub, GitLab or Jira | [Tickets and connections](guide/projects/tickets-and-connections.md) |
| give sessions logins and 2FA codes | [The vault](guide/vault/the-vault.md) |
| see which of my Claude subscriptions I can use now | [Plan limits and several accounts](guide/usage/plan-limits.md) |
| spend less | [Keep costs down](guide/usage/keep-costs-down.md) |
| back up, or move to another machine | [Back up and restore](guide/search-and-data/backup-and-restore.md) |
| fix something that is stuck, or undo an update | [Get going again](guide/troubleshooting/get-going-again.md) |
| give it to a friend | [Give Vitrine to a friend](guide/start/give-vitrine-to-a-friend.md) |

All of them: [I want to …](guide/start/i-want-to.md).

## The user guide

[`guide/`](guide/) has one page per task, in the words the app shows. Read it where you are:

- in the app: **Guide**, under **More pages** at the foot of the sidebar, with a search;
- by asking the helper (⌘J) or the master, "how do I pair my phone": both answer from it;
- in a terminal: `vitrine guide pair a device` searches it, `vitrine guide --read remote/pair-a-device` prints a page, `vitrine guide --list` lists them all.

How it is written and kept true: [guide/README.md](guide/README.md) and [docs/guide.md](docs/guide.md).

## The command

`vitrine` does in a terminal what the page does, and it is how sessions put their work on their page.

```bash
vitrine session new ~/Work/shop -p "Fix the coupon total"   # start a session
vitrine session list                                         # the sessions Vitrine runs
vitrine shot --url http://localhost:3000 -t "The cart"       # a screenshot, on the session's page
vitrine record flow.mjs --url http://localhost:3000 -t "Checkout with a coupon"
vitrine settings                                             # every setting and its value
vitrine --help                                               # every command; vitrine <command> --help for one
```

| Commands | Page |
|---|---|
| That you use | [Commands you use](guide/commands/commands-for-you.md) |
| That drive sessions | [Session commands](guide/commands/session-commands.md) |
| That you see sessions run | [Commands sessions run](guide/commands/commands-sessions-run.md) |

## How it works

For people who work on Vitrine or want to know what it does inside. Where to begin: [docs/architecture.md](docs/architecture.md).

| Area | Page |
|---|---|
| Sessions: terminals, sleep, branches, the command | [docs/sessions.md](docs/sessions.md) |
| The chat, permission prompts | [docs/chat.md](docs/chat.md) |
| Records, checks, and what each hook adds to a session | [docs/records.md](docs/records.md), [docs/project-sections.md](docs/project-sections.md) |
| Questions, the Inbox, system notifications | [docs/questions.md](docs/questions.md), [docs/inbox.md](docs/inbox.md), [docs/notifications.md](docs/notifications.md) |
| Compaction; wake-ups, routines, reminders | [docs/compaction.md](docs/compaction.md), [docs/scheduling.md](docs/scheduling.md) |
| The helper and the master | [docs/helper.md](docs/helper.md), [docs/master.md](docs/master.md) |
| The vault, mailboxes, access, connected apps | [docs/vault.md](docs/vault.md), [docs/mail.md](docs/mail.md), [docs/access.md](docs/access.md), [docs/composio.md](docs/composio.md) |
| Remote access, linked computers, presence | [docs/remote.md](docs/remote.md), [docs/computers.md](docs/computers.md), [docs/machine.md](docs/machine.md) |
| The desktop app, the iPhone app | [docs/desktop.md](docs/desktop.md), [docs/ios.md](docs/ios.md) |
| Pull requests, tickets, the settings' API, backups | [docs/data-and-sync.md](docs/data-and-sync.md) |
| Usage, skills, improvements, the heavy slot, icons | [docs/usage.md](docs/usage.md), [docs/skills.md](docs/skills.md), [docs/improvements.md](docs/improvements.md), [docs/slot.md](docs/slot.md), [docs/icons.md](docs/icons.md) |

## Settings

What you choose in the app stands on its **Settings** page, one group at a time, with a search; the guide has [a page for each group](guide/settings/mode.md). In a terminal: `vitrine settings`, `vitrine settings set <key> <value>`.

The variables below are for the install, for servers and for scripts. A person rarely needs one.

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
| `VITRINE_SWITCHER_HOME` | your home folder | Tests only: the home folder an account switcher's file is looked for under ([docs/usage.md](docs/usage.md)), so that no test reads yours |
| `VITRINE_TEST_LOAD`, `VITRINE_LOAD_SAMPLE_MS` | unset, 15000 | Tests only: a file with a reading that stands for this machine's load, and the time between two readings ([docs/machine.md](docs/machine.md#its-load)) |
| `VITRINE_COMPUTER_WORD` | `Mac` on macOS, else `computer` | What Vitrine calls the computer it runs on. The pages take it when they are built ([docs/web.md](docs/web.md#the-word-for-this-computer)) |
| `VITRINE_TAILSCALE_BIN` | `tailscale` on `PATH`, else the Mac app's binary | The program remote access's way in runs ([docs/remote.md](docs/remote.md)) |
| `VITRINE_GITHUB_TOKEN`, `VITRINE_GITLAB_TOKEN`, `VITRINE_GITLAB_URL`, `VITRINE_JIRA_URL`, `VITRINE_JIRA_EMAIL`, `VITRINE_JIRA_TOKEN`, `VITRINE_BOARD_TOKEN` | `data/secrets.env` | Secrets; the environment wins over the file, and both over a login added in Settings, Connections (`data/connections.json`). For servers and scripts; a person adds logins in the app |
| `VITRINE_JIRA_<LABEL>_URL`, `_EMAIL`, `_TOKEN`; `VITRINE_GITLAB_<LABEL>_URL`, `_TOKEN` | `data/secrets.env` | More Jira sites and GitLab hosts, one labelled group each. A label is capital letters and digits, such as `VITRINE_JIRA_TEAM_URL`; a group missing a part is ignored |

`install.sh` saves host, port, URL and the classifier model in `data/config.json`.

## Development

Working on Vitrine itself: how to propose a change is in [`CONTRIBUTING.md`](CONTRIBUTING.md); for the code, start with [`CLAUDE.md`](CLAUDE.md) and [`docs/`](docs/). The parts and where each one lives: [docs/architecture.md](docs/architecture.md#parts).

```bash
bun install && (cd web && bun install)
scripts/pinned-bun src/cli/main.ts --help                    # the command, from source
VITRINE_PORT=4748 scripts/pinned-bun src/server/serve.ts     # the API the dev UI talks to
cd web && bun run dev                                        # the UI with hot reload, in a second terminal
scripts/pinned-bun test tests/prices.test.ts                 # one test file
bun run demo-seed /tmp/vitrine-demo                          # a complete demo store; prints how to serve it
bun run build                                                # web/dist and dist/vitrine
bunx playwright test tests/e2e/todo.e2e.ts --project=chromium --workers=1   # one end-to-end spec, on a fresh web/dist
```

Recipes for each kind of change: [docs/dev/README.md](docs/dev/README.md). The tests and which of them are heavy: [docs/testing.md](docs/testing.md).

CI runs Biome, the typecheck, every test, the UI build and the end-to-end specs on each pull request.

`package.json` pins the Bun that builds and tests Vitrine: `devDependencies.bun`, an exact version that `bun install` fetches into `node_modules`. CI, `install.sh`, `./deploy` and the package scripts read it there; `scripts/build-bin` builds `dist/vitrine` with it and fails rather than use the machine's Bun, and `vitrine --version` names the Bun a binary was built with. It is not 1.3.8: that release sometimes hangs at startup, a transpiler thread spinning in mimalloc's v3 allocator ([microsoft/mimalloc#1206](https://github.com/microsoft/mimalloc/issues/1206), shipped by [oven-sh/bun#26519](https://github.com/oven-sh/bun/pull/26519), reverted in 1.3.9 by [#26783](https://github.com/oven-sh/bun/pull/26783)). To move it: `bun add -d -E bun@<version>`, then `scripts/pinned-bun test tests/bun-pin.test.ts`. Volta runs a project's own `bun` inside it, so before the first install there it refuses; start that install elsewhere: `(cd / && bun install --cwd "$OLDPWD")`.

The end-to-end specs (`tests/e2e/*.e2e.ts`) open the app in Chromium and walk its journeys; each fails on a console error or a failed request. Playwright starts the server (`tests/e2e/server.ts`) on a free port over a store that `tests/e2e/seed.ts` builds in a temporary folder. Nothing reaches the network or the real `~/.claude`.

## Licence

Vitrine is source available, free for non-commercial use: [PolyForm Noncommercial 1.0.0](LICENSE). You may use it, change it and pass it on for any non-commercial purpose, which includes personal use and use by schools, charities and public institutions. The licence gives no right to use it commercially. Its text decides, not this summary.

What comes from others keeps its own licence: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). Vitrine is not made by Anthropic. It runs the Claude Code you installed, under your own agreement with Anthropic.
