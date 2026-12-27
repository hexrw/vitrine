---
title: Branch a session
summary: Try another way from where a session is, or from an earlier message, in a copy that leaves the original as it is.
section: Sessions
order: 235
keywords: [branch, branch from here, fork, copy a session, duplicate, another way, try again, earlier message, thread]
since: 2026-12
---

A branch is a copy of a session's conversation that goes on as a session of its own. Claude knows everything said up to where the copy ends. The original stays as it is: you can go on in both.

## Branch a whole session

1. On the Sessions page, right-click the session, or press its "more" button, and choose **Branch**. The open session's bar and the palette (⌘K) have it too.
2. Give it a **Name**, and a **First prompt (optional)** if you know what this one should do.
3. Press **Branch**.

The new session starts in the same folder, in a terminal or without one as the original does, with the same model. It opens, under the session it came from ([Threads](the-sessions-page.md#threads-a-session-and-its-branches)). **Open original** in the message that appears leads back.

If the session is in the middle of a turn, the copy ends at its last finished reply. A session that has not finished its first reply cannot be branched yet.

## Branch from an earlier message

1. In the Chat, right-click the message the copy should end at, or press its "more" button (on a phone, always the button). With the keyboard, move to the message and press the menu key or Shift+F10.
2. Choose **Branch from here**. The dialog says which message the copy ends at.
3. Press **Branch**.

The copy holds the conversation up to and including that message, and nothing after it. A prompt another session had sent still says so in the copy. The same menu has **Copy the text** and, on your own prompts, **Rewind to before this**, which takes the session itself back ([Go back to an earlier prompt](rewind-a-session.md)).

## What it costs

A branch reads the original's conversation cheaply for as long as the original itself could. When the original was idle for more than about an hour, the first turn of the branch reads the whole conversation again at full price, and the dialog says so. From an earlier message that can happen at any time.

## Files are not copied

Only the conversation is copied. Both sessions work in the same folder, on the same files, and branching from an earlier message does not put files back as they were then. If both should change files at the same time, start one of them in a worktree instead ([Start a session](start-a-session.md)).

## If it does not work

- "This session cannot be branched: its transcript is gone from this machine": Claude Code has deleted the conversation, so there is nothing to copy.
- **Branch** is grey while the session daemon is not running, or until the session's conversation is known.
- From a phone, a branch never starts with looser permissions than a new session would.

In a terminal on the Mac: `vitrine session branch <id>`, with `--name`, `--prompt` and `--at`. Only you can branch a session: the command refuses to run inside one.
