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
| `vitrine session list` | The sessions Vitrine runs (`--archived`, `--all`, `--sdk`, `--terminal`, `--json`); a branch says which session it was copied from |
| `vitrine session new <folder>` | Starts one: `-t` title, `-p` first prompt, `-m` model, `--ticket PRJ-123`, `--trust` answers the folder trust dialog, `--permission-mode`, `--effort`, `--add-dir`, `--sdk` or `--terminal` for what it runs in, `--long` for a long-living one |
| `vitrine session attach <id>` | Shows it in this terminal; Ctrl+\ detaches; not from inside a session |
| `vitrine session prompt <id> "<text>"` | Types a prompt and submits it (`--wait` until the turn ends) |
| `vitrine session keys <id> esc` | Presses keys: enter, esc, tab, up, ctrl-c, y… |
| `vitrine session wait <id> --until idle` | Waits until it is idle, waits on you, or exited |
| `vitrine session read <id>` | Prints its screen as text (`--conversation` without the input box) |
| `vitrine session branch <id>` | Starts a copy of its conversation as a session of its own: `--name`, `--prompt`, `--at` ends it at an earlier message; not from inside a session ([Branch a session](../sessions/branch-a-session.md)) |
| `vitrine session ask <id> "<question>"` | Prints an answer from a copy that is not saved, and its cost; the session is not touched; not from inside a session ([Ask a session](../sessions/ask-a-session.md)) |
| `vitrine session switch <id> --to sdk` | Moves it out of its terminal, or back with `--to terminal` ([Run a session without a terminal](../sessions/run-without-a-terminal.md)) |
| `vitrine session stop <id>` | Ends it; `vitrine session wake` resumes it later |
| `vitrine session wake <id>` | Resumes a sleeping or exited session |
| `vitrine session rename <id> "<title>"` | Changes its title |
| `vitrine session archive <id>`, `unarchive <id>` | Archives it or brings it back |
| `vitrine session sleep`, `vitrine session archive --why "<text>"` | Run by a session on itself, when you tell it to: asleep or archived once its turn has ended (`--cancel`, `--status`) |
| `vitrine session sleep --status <id>`, `--cancel <id>` | Run by you, outside a session: what that session scheduled for itself, sleep or archive, and taking it back |
| `vitrine session mode`, `mode long <id>`, `mode normal <id>` | Whether it is [long-living](../sessions/long-living-sessions.md), and changing it (`--purpose` says what it is for); a session may only go back to normal |
| `vitrine session memory export <id>` | A long-living session's charter, playbook and last handoff as Markdown (`--out FILE`, `--part charter`) |
| `vitrine charter` | What a long-living session is for: `set`, `keep` and `drop` are yours, with `--session <id>`; inside a session `propose` asks you for a change |
| `vitrine lesson` | Its notes about its own work: `list`, `add`, `again`, `drop`, `merge`, `show`, `import` |
| `vitrine next` | What a [long-living session](../sessions/long-living-sessions.md) has left to do: the list, `add`, `start`, `done`, `drop`, `wait`, `move` |
| `vitrine session mode --pause <id>`, `--go-on <id>`, `--pause-all`, `--go-on-all` | Stops a long-living session, or all of them, from going on by itself, and has it go on again. Only you |
| `vitrine session rm <id>` | Ends it and forgets its record and screen. Yours alone: refused inside a session |

Inside a session Vitrine runs, `$VITRINE_TERMINAL` is that session's own id.

Moving from herdr: `vitrine session import-herdr --dry-run` lists herdr's Claude panes; without `--dry-run` it adds each as a sleeping session.
