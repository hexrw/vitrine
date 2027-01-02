---
title: Commands never run
summary: A short list of commands no session runs on this computer, whatever its permission mode, Bypass included.
section: The chat view
order: 357
keywords: [never run, block a command, forbid a command, dangerous commands, bypass permissions, rm -rf, erase disk, safety, blocklist, deny list]
---

Some commands are never wanted from a session: erasing a disk, removing your home folder. Vitrine refuses them before they run, in every permission mode, Bypass included. The session reads why and is told to ask you.

## What is on the list

At first: erasing a disk or a volume, removing everything, your home folder or a whole user's folder, a fork bomb, turning the firewall or System Integrity Protection off, and running a download as root. Everyday commands pass: `rm -rf node_modules`, dd from one file to another.

## Change it

1. On the Mac, open **Settings**, group **Permission prompts** (Advanced mode).
2. Under **Never run**, write one command per line, as you would type it: `terraform destroy`, `git push --force`.
3. Type a command in **Try a command** to see whether it would be refused, and by which line. Nothing runs.
4. Press **Save the list**. It holds from the next command of every session.

How a line is read:

- The words after the program may stand in any order, with others between them: `git push --force` also refuses `git push origin main --force`.
- `git push --force` is every push that overwrites: `git push -f` and `git push origin +main` too. `--force-with-lease` is another option; write `git push --force*` to refuse that as well.
- A command is found behind what starts it, such as `npx <command>`, `pnpm exec`, `sudo -u me`, a lock script, `bash -c`, a loop or a variable the line sets.
- `*` is any text: `mkfs*`.
- A folder is that folder however it is written (`~`, `$HOME`, `..`), and not what is in it.
- `curl | sudo sh` is a download run as root; a line with only sudo is every command run as another user.

**Use the default list** puts the first list back; save it then.

## When one is refused

The session's Activity shows **Refused: never run** with the command and the line. The Inbox tells you once per session and line. Only you change the list: no session, the helper nor the master can.

A command that is too long, or nested too deep to be read to its end, is refused as well while a line is on the list: the session is told to write it in simpler parts.

It is a seat belt and not a wall: a script file, or a program that deletes by itself, gets past it.

When the page says that it is not in place yet, run `vitrine hooks install` in a terminal.
