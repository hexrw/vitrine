---
title: Session commands
summary: Start, open, prompt, read, stop and archive the sessions Vitrine runs, from a terminal.
section: Commands
order: 1820
keywords: [vitrine session, session commands, attach, prompt from terminal, script sessions, session new, session list, keys, wait, read screen]
---

`vitrine session <command>` drives the sessions Vitrine runs, from any terminal on the Mac. A session id is its id or the start of it, or its Claude session id.

| Command | Does |
|---|---|
| `vitrine session list` | The sessions Vitrine runs (`--archived`, `--all`, `--sdk`, `--terminal`, `--long`, `--short`, `--json`); a long-living one says so, and a branch says which session it was copied from |
| `vitrine session new <folder>` | Starts one: `-t` title, `-p` first prompt, `-m` model, `--ticket PRJ-123`, `--trust` answers the folder trust dialog, `--permission-mode`, `--effort`, `--add-dir`, `--sdk` or `--terminal` for what it runs in, `--carry-on` to go on after a plan limit, `--long` for a long-living one. Run by a session it is capped, and held while this machine is critical (`--wait` waits; [When this machine is under load](../slot/when-the-machine-is-loaded.md)). While the rest of the 5-hour window is kept for you, it starts at the reset by itself ([Plan limits](../usage/plan-limits.md)) |
| `vitrine session attach <id>` | Shows it in this terminal; Ctrl+\ detaches; not from inside a session |
| `vitrine session review <id> -m "<file>:12-18 <comment>"` | Comments on lines another session changed, sent to it as one prompt that says it is not from you; without `-m` it lists what that session changed |
| `vitrine session prompt <id> "<text>"` | Types a prompt and submits it (`--wait` until the turn ends). From inside a session, the other one is told who wrote it, and takes at most 20 such prompts an hour from it |
| `vitrine session keys <id> esc` | Presses keys: enter, esc, tab, up, ctrl-c, y… |
| `vitrine session wait <id> --until idle` | Waits until it is idle, waits on you, or exited |
| `vitrine session read <id>` | Prints its screen as text (`--conversation` without the input box) |
| `vitrine session branch <id>` | Starts a copy of its conversation as a session of its own: `--name`, `--prompt`, `--at` ends it at an earlier message; not from inside a session ([Branch a session](../sessions/branch-a-session.md)) |
| `vitrine session ask <id> "<question>"` | Prints an answer from a copy that is not saved, and its cost; the session is not touched; not from inside a session ([Ask a session](../sessions/ask-a-session.md)) |
| `vitrine session switch <id> --to sdk` | Moves it out of its terminal, or back with `--to terminal` ([Run a session without a terminal](../sessions/run-without-a-terminal.md)) |
| `vitrine session move <id> --to <computer>` | Sends it to a linked computer, where it goes on; `--plan` only shows what would go; not from inside a session ([Move a session](../remote/move-a-session.md)) |
| `vitrine session stop <id>` | Ends it; `vitrine session wake` resumes it later |
| `vitrine session wake <id>` | Resumes a sleeping or exited session |
| `vitrine session rename <id> "<title>"` | Changes its title |
| `vitrine session archive <id>`, `unarchive <id>` | Archives it or brings it back |
| `vitrine session sleep`, `vitrine session archive --why "<text>"` | Run by a session on itself, when you tell it to: asleep or archived once its turn has ended (`--cancel`, `--status`) |
| `vitrine session sleep --status <id>`, `--cancel <id>` | Run by you, outside a session: what that session scheduled for itself, sleep or archive, and taking it back |
| `vitrine team` | Your [teams](../sessions/teams.md), or one of them: `--team "<name>"`. `team new "<name>" --goal "<text>" --with <id>` makes one, `team add <id> --team "<name>"`, `team leave <id>` and `team lead <id>` change it, `team dissolve --team "<name>"` ends it |
| `vitrine team tell all "<text>" --team "<name>"` | Writes to all its sessions; `team tell lead` to its lead, `team tell <id>` to one; `team assign <id> "<task>"` gives one a task. One that sleeps gets it once it runs again, `--wake` wakes it |
| `vitrine team pause --team "<name>"` | Nothing starts by itself in its sessions; `team go-on` lifts it |
| `vitrine team limits --team "<name>" --budget 20 --running 3` | What its sessions spend a day in turns you did not start, and how many that they started run at once; `--budget none` takes one away |
| `vitrine session new <folder> --in-team <id>` | Starts one in that team; inside a session of a team a new one joins it, `--no-team` keeps it out |
| `vitrine session mode`, `mode long <id>`, `mode short <id>` | Its type, [long-living or short-living](../sessions/long-living-sessions.md), and changing it (`--purpose` says what it is for); a session may only make itself short-living, while you are there and it is neither paused nor stopped |
| `vitrine session memory export <id>` | A long-living session's charter, playbook and last handoff as Markdown (`--out FILE`, `--part charter`) |
| `vitrine charter` | What a long-living session is for: `charter set`, `charter keep` and `charter drop` are yours, with `--session <id>`; inside a session `charter propose` asks you for a change |
| `vitrine lesson` | Its notes about its own work: `lesson list`, `lesson add`, `lesson again`, `lesson drop`, `lesson merge`, `lesson show`, `lesson import`; `lesson propose` asks you to share one with the project, `lesson against` says that a shared one does not hold there; `lesson look` shows what Vitrine recorded of its work since it last looked back, and takes the session's answer |
| `vitrine next` | What a [long-living session](../sessions/long-living-sessions.md) has left to do: the list, `next add`, `next start`, `next done`, `next drop`, `next wait`, `next move` |
| `vitrine session mode --pause <id>`, `--go-on <id>`, `--pause-all`, `--go-on-all` | Stops a long-living session, or all of them, from going on by itself, and has it go on again. Only you |
| `vitrine session rm <id>` | Ends it and forgets its record and screen. Yours alone: refused inside a session |

Inside a session Vitrine runs, `$VITRINE_TERMINAL` is that session's own id.

Moving from herdr: `vitrine session import-herdr --dry-run` lists herdr's Claude panes; without `--dry-run` it adds each as a sleeping session.
