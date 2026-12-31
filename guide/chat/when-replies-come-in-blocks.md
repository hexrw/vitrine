---
title: When replies come a block at a time
summary: The chat normally shows a reply line by line and prompts as cards; what to do when it does not.
section: The chat view
order: 360
keywords: [chat hooks, reply appears late, block at a time, slow chat, no streaming, no cards, permission card missing, line by line, hooks]
---

Two hooks in Claude Code's settings send the chat each line as Claude writes it, and its permission prompts and questions as cards. The install puts them there. When one is missing, the chat says "Replies show a block at a time" and why.

## Put them back

1. On the Mac, open **Settings** and type "chat hooks" in **Search settings**.
2. Under **Chat hooks**, each hook has a line that says whether it is in place.
3. Press **Install the chat hooks**. Sessions use them from their next reply.

In a terminal: `vitrine hooks install`.

## If it stays so

| The chat says | What to do |
|---|---|
| "the chat hooks post to" another address, "not to this server" | Another Vitrine on this computer put them there. Install them again from the one you use |
| "Claude Code’s settings could not be read" | The file has a mistake in it, which the message names. Correct it, then install them again |
| "this server listens beyond this machine only" | Vitrine was set to an address that is not this computer's own. Set `VITRINE_HOST` back to `127.0.0.1` and run `./install.sh` in Vitrine's folder |

Nothing is lost meanwhile: the reply shows once Claude has written it, and prompts can be answered in the terminal.
