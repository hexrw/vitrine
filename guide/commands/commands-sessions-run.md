---
title: Commands sessions run
summary: What each vitrine command does that you see a session run, so you know what you allow, and which of them you can run too.
section: Commands
order: 1830
keywords: [what does this command do, vitrine add, vitrine shot, vitrine record, vitrine verify, vitrine goal, vitrine decision, vitrine summary, vitrine card, vitrine action, vitrine question, vitrine compact, agent commands, publish, attach]
---

Sessions use `vitrine` to put their work on their page, ask you things and arrange their own work. They learn it from the skills the install adds. You may run most of these too: add `--session <id>` to say whose page is meant. `vitrine <command> --help` has every option.

## Put something on the page

| Command | Does |
|---|---|
| `vitrine add <file>` | Attaches a file: a picture, a video, a PDF, a log |
| `vitrine shot --url <address>` | Takes a screenshot in a browser that does not show, and attaches it |
| `vitrine record <script>` | Records a video of a script's clicks in such a browser, and attaches it |
| `vitrine diagram <file>` | Attaches a diagram |
| `vitrine link <address>` | Attaches a link, such as a pull request or a ticket |
| `vitrine batch <file>` | Attaches many things at once |
| `vitrine ls`, `vitrine edit <id>`, `vitrine rm <id>` | Lists the items, changes one's words, moves one to the trash |
| `vitrine url`, `vitrine open` | Prints or opens the page's address |

## Keep its card

| Command | Does |
|---|---|
| `vitrine goal`, `vitrine criterion` | What the work is for, and when it is done |
| `vitrine decision` | What it decided or found out, and why |
| `vitrine verify` | How it checked something, and the result |
| `vitrine untracked` | A change outside version control, with how to undo it |
| `vitrine human` | What you told it you did or decided |
| `vitrine summary`, `vitrine section` | The summary; a section your project asks for |
| `vitrine type`, `vitrine icon` | The kind of work; its icon and colour |
| `vitrine mark` | Changes one of these records |
| `vitrine card`, `vitrine verified` | Prints the card, or the checks alone |

## Ask you, tell you

| Command | Does |
|---|---|
| `vitrine question` | A question for you, on **To do** |
| `vitrine blocked` | Something was refused or is missing and the session cannot go on: what, why, and the step that lifts it ([A blocked session](../sessions/blocked-sessions.md)). `--list` shows what was refused |
| `vitrine action` | Something for you to do outside the chat, on **To do** |
| `vitrine notify` | A line in your **Inbox** |
| `vitrine remind` | A reminder for you |
| `vitrine suggest` | A suggestion for **Improvements** |
| `vitrine routine` | Proposes a routine; it runs only once you accept it |
| `vitrine system` | Asks to open a page, a folder or a file on your screen; you decide |
| `vitrine master tell`, `vitrine master ask` | A message or a question to the master |

A session cannot answer for you: `vitrine answer` is yours alone, as are changing your settings that hold sessions, branching, moving and removing a session.

## Arrange its own work

| Command | Does |
|---|---|
| `vitrine compact` | Saves a handoff and shortens its conversation ([Compaction and handoffs](../sessions/compaction-and-handoffs.md)) |
| `vitrine wake` | Asks to be woken later ([Wake-ups](../scheduling/wake-ups.md)) |
| `vitrine session sleep`, `vitrine session archive --why` | Goes to sleep or archives itself, when you told it to |
| `vitrine slot acquire`, `vitrine slot release` | Waits for its turn with heavy work, and gives it back ([The heavy slot](../slot/the-heavy-slot.md)) |
| `vitrine team` | Reads who is in its [team](../sessions/teams.md) and what each does; `team on`, `team blocked` and `team done` say how its own part goes; `team new` makes a team of itself and of sessions it started, and your Inbox says so; `team tell lead` and `team tell all` write to teammates, and a lead gives a task with `team assign` |
| `vitrine daemon restart --when-idle` | Asks for a restart of the session daemon once nothing works, after an update say; your Inbox says so, with **Cancel restart** ([Restart the session daemon when nothing works](../sessions/restart-the-session-daemon.md)) |
| `vitrine limits`, `vitrine usage` | Reads how much of your plan is left ([Plan limits](../usage/plan-limits.md)) |
| `vitrine presence` | Asks whether you are at the computer, and where you wrote from last |

A session cannot stop the session daemon at once, which would end the turns of all the others: `vitrine session daemon --stop` is refused inside one.

## Look for a login or a code

| Command | Does |
|---|---|
| `vitrine access "<what>"` | Whether Vitrine has it, and how to use it; never the value ([vitrine access](../vault/vitrine-access.md)) |
| `vitrine vault` | Uses an entry of the vault; each use is recorded ([The vault](../vault/the-vault.md)) |
| `vitrine mail` | Reads a code or a mail from a mailbox you added ([Mailboxes](../vault/mailboxes.md)) |

`vitrine hook`, `vitrine mcp`, `vitrine classify` and `vitrine serve` are run by Vitrine itself.
