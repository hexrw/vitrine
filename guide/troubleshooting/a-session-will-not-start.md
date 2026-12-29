---
title: A session will not start
summary: What to do when a new or sleeping session does not start, by what its row or pane says.
section: Troubleshooting
order: 1920
keywords: [session will not start, won't start, stuck starting, not starting, cannot wake, failed to start, trust folder, daemon not running, running elsewhere, exited, crashed]
---

Look at what the session's row or pane says.

| It says | What to do |
|---|---|
| **Asks to trust this folder** | Claude Code asks whether to trust the folder. Open the session's terminal and answer, or start it again with **Trust this folder** ticked |
| **Folder not trusted** | It was answered "No". Start a new session in that folder with **Trust this folder** ticked |
| **Waiting in the shell before Claude starts** | Your shell's startup files ask something (an update, a passphrase). Open the terminal and answer it |
| **Close it where it runs first** | Its Claude Code still runs in another terminal. Quit it there, then wake it here |
| **The session daemon is not running** | The service that runs the terminals is down. Run `./install.sh` in Vitrine's folder, which starts it |
| **Folder gone** | The folder it ran in no longer exists. Start a new session elsewhere |
| "Claude Code not found, code 127", or "no claude command was found" | There is no `claude` where your login shell looks. Install Claude Code from [claude.com/claude-code](https://claude.com/claude-code), run `claude` once in a terminal and log in, then press **Wake**. Before your first session the Sessions page says that it is missing too: press **Check again** there |
| **Exited** or **Crashed, code** with a number | Claude Code ended by itself; its last screen stays. **Wake** starts it again; the last screen often says why |
| **Sessions are off on this server** | This server cannot run terminals; open Vitrine on the Mac itself, at `http://localhost:4747` |
| **The terminal could not be opened** | Press **Try again**; if it repeats, run `vitrine doctor` |

## It starts, then nothing happens

- Waking goes one session at a time: "Waking, 2 ahead" means it waits its turn.
- A session waiting on you (a permission, a question) shows it in its chat and in To do.
- Start options (**New sessions: permissions**, **New sessions: effort**, **New sessions: other folders**) apply only once the session service runs a version that has them; until then a session that asks for them is refused in words.

Still stuck: [Get going again when something is stuck](get-going-again.md), [Check Vitrine with vitrine doctor](vitrine-doctor.md).
