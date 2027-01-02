---
title: Get going again when something is stuck
summary: What to do when a session is stuck, Vitrine's page does not open, an update went wrong, or data must come back.
section: Troubleshooting
order: 1905
keywords: [session frozen, session stuck, session disappeared, session is gone, missing session, stuck, frozen, hangs, does not react, not answering, broken, crashed, server down, page does not open, not working, cannot connect, localhost, recover, repair, fix, undo update, roll back, go back to an earlier version, downgrade, lost, help]
---

## A session is stuck

Try these in order. None of them loses the conversation.

1. Look whether it waits for you: a card in its **Chat**, or a line in **To do**. Answer it.
2. Open its **Terminal** view. It shows Claude Code itself, so also what the chat cannot show, such as a question of your shell. Answer it there.
3. Press **Interrupt** in the chat, or Esc in the terminal, then write what it should do.
4. Choose **Stop** in its menu, then **Wake**. Claude Code starts anew with the same conversation. A command that ran in it ends.
5. If it went the wrong way: **Rewind to before this** on one of your prompts takes it back ([Go back to an earlier prompt](../sessions/rewind-a-session.md)).

A session that does not start at all: [A session will not start](a-session-will-not-start.md). One that stopped as the Mac slept: [Nothing happened after the Mac slept](nothing-happened-after-the-mac-slept.md).

## The page does not open

1. Check the address: `http://localhost:4747` on the computer Vitrine runs on, unless you chose another.
2. In a terminal, run `vitrine doctor`. Its first lines say what does not work, and what to do ([vitrine doctor](vitrine-doctor.md)).
3. If the server does not run, run `./install.sh` in Vitrine's folder. It starts what does not run and changes nothing else that is right.
4. If it stops again, its log says why: `server.log` in the data folder on a Mac, `journalctl --user -u vitrine.service` on Linux.

Your sessions keep working meanwhile: they run in a service of their own.

On a phone: [A phone cannot connect](a-phone-cannot-connect.md).

## An update went wrong

Go back to the version you had:

1. In Vitrine's folder, run `git log --oneline -20` and find the commit from before the update. The changes are listed newest first.
2. Run `git checkout <commit> && ./install.sh`.
3. Check with `vitrine doctor`. Your data stays. An earlier version shows it without what the newer one added.

To update again later: `git switch main`, then `vitrine update`.

An install from a release goes back with the script that installed it, `sh get.sh --version <number>` ([Install from a release](../start/install-update-remove.md#install-from-a-release)).

## Something was deleted

| What | How it comes back |
|---|---|
| A session that is gone from the list | It is most likely archived: **View** over the list, **Archived**, then **Bring back** |
| A picture, video or file of a session | **Trash**, for 30 days ([Storage and the trash](../search-and-data/storage-and-trash.md)) |
| A skill | The trash on the **Skills** page, for 30 days |
| A session removed for good | Only from a backup |
| Everything, or the database | [Restore a backup](../search-and-data/backup-and-restore.md#restore) |

## Ask for help

Send the person who gave you Vitrine what you did, what you saw, and the output of these two:

```bash
vitrine --version
vitrine doctor
```

Read the second one first and take out what is private: it names your folders, accounts and projects.
