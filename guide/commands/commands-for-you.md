---
title: Commands you use
summary: The vitrine commands a person runs in a terminal on the Mac to check, configure and look things up.
section: Commands
order: 1810
keywords: [commands, command line, cli, terminal, vitrine command, help, vitrine --help, settings command, doctor, backup]
---

Vitrine's command is `vitrine`. Most commands are for sessions to publish their work; these are the ones a person uses. `vitrine --help` lists every command, and `vitrine <command> --help` its options and examples.

## Look things up

| Command | Does |
|---|---|
| `vitrine guide <words>` | Searches this guide; `--read <id>` prints a page, `--list` every page |
| `vitrine doctor` | Checks the install ([Check Vitrine with vitrine doctor](../troubleshooting/vitrine-doctor.md)) |
| `vitrine daemon status` | Which version of the session daemon runs, and what its restart waits for |
| `vitrine presence` | Whether you are at this computer now, as agents ask before they show a window or start long heavy work, what this computer is (**This computer** in **Settings**, **Sessions**), and how loaded it is ([When this machine is under load](../slot/when-the-machine-is-loaded.md)). Also where you wrote your last message from, `--from` in one word ([Where you write from](../chat/where-you-write-from.md)) |
| `vitrine worktrees` | Which git worktrees of your projects can go, and why the others cannot; `--conflicts` lists files two sessions change ([See which worktrees can go](../projects/worktrees.md)) |
| `vitrine limits` | A line for each of your Claude subscriptions: usable now or not, how much of its 5-hour window and week is used, when they reset ([Plan limits](../usage/plan-limits.md)) |
| `vitrine usage` | How much of your plan's limits is used, when each runs out at this rate, and whether work that starts by itself waits ([Plan limits](../usage/plan-limits.md)) |
| `vitrine access "<what>"` | Whether Vitrine has a login, a code, a token or a tool ([vitrine access](../vault/vitrine-access.md)) |
| `vitrine connections` | The GitHub, GitLab, Jira and Composio logins, and where each comes from |
| `vitrine issue-keys` | The ticket keys each project's own issues go by, such as WEB-142; `vitrine issue-keys <project> WEB` sets one |
| `vitrine sql "SELECT …"` | One read-only statement on the store; what you have written and not sent, and what you asked with Ask, are not read there |

## Settings

| Command | Does |
|---|---|
| `vitrine settings` | Every setting, its value, and the default when changed |
| `vitrine settings get <key>` | One setting's value |
| `vitrine settings set <key> <value>` | Changes one, such as `vitrine settings set terminalFontSize 15` |
| `vitrine settings reset [key]` | One setting, or every one, back to its default. A session that runs `vitrine settings set` or `vitrine settings reset` is refused the settings that hold sessions, such as accepting permission prompts or spending limits |
| `vitrine master off`, `vitrine master on`, `vitrine master status` | The master's stop switch. A session may only ask its status |
| `vitrine slot status`, `vitrine slot count`, `vitrine slot on`, `vitrine slot off` | The heavy slot ([The heavy slot](../slot/the-heavy-slot.md)). A session may only ask its status and count |

## Keep it running

| Command | Does |
|---|---|
| `vitrine daemon restart --when-idle` | Restarts the session daemon once nothing works; `--cancel` calls it off ([Restart the session daemon when nothing works](../sessions/restart-the-session-daemon.md)) |
| `vitrine session daemon --stop` | Stops it at once, which ends what works now. Yours alone: refused inside a session |
| `vitrine backup [file]`, `vitrine restore <file>` | One archive of everything ([Back up and restore](../search-and-data/backup-and-restore.md)) |
| `vitrine hooks install` | Puts Vitrine's hooks into Claude Code's settings; `vitrine hooks` shows them. Takes out the block that older versions wrote in your CLAUDE.md, once the hooks answer |
| `vitrine instructions` | Shows what Vitrine tells a session when it starts, and how long that is; `--outside` for one you start elsewhere, `--subagent` for a subagent. `--as-block` keeps the text in your CLAUDE.md instead, `--as-hook` goes back |
| `vitrine sync --providers` | Reads pull requests and tickets once, now |
| `vitrine import-history --days 30` | Adds past sessions from Claude Code's transcripts ([Bring in older sessions](../start/install-update-remove.md#bring-in-older-sessions)) |
| `vitrine setup-browser` | Installs the browser screenshots and recordings use |
| `vitrine reindex` | Makes the small previews of pictures stored before Vitrine had them |
| `vitrine update` | Brings an install from a clone up to date; `--check` only says whether an update waits. In one from a release it prints the line that updates it ([Install, update or remove Vitrine](../start/install-update-remove.md)) |
| `vitrine uninstall` | Takes Vitrine off this machine ([Install, update or remove Vitrine](../start/install-update-remove.md)) |

## Reminders and routines

`vitrine remind --at "tomorrow 9" "Review the release notes"` and `vitrine routine add …` ([Reminders and events](../scheduling/reminders.md), [Routines](../scheduling/routines.md)).

Sessions: [Session commands](session-commands.md). What a session runs by itself: [Commands sessions run](commands-sessions-run.md).
