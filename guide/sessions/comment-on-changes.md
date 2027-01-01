---
title: Comment on a session's changes
summary: Read what a session changed, write comments on the lines, send them all as one prompt, and see later which of those lines changed.
section: Sessions
order: 243
keywords: [review, code review, comment, diff, changes, lines, feedback, since my last review, what changed]
since: 2027-01
---

Instead of describing in the chat which line you mean, write on the line itself. Your comments collect until you send them, and the session gets all of them at once, each with its file, its lines and what they say.

## Write a comment

1. Open the session's **Overview** and choose **Changes**.
2. Open a file.
3. Choose the lines:
   - With a mouse, press a line's number. For several lines, drag over the numbers, or press the first one and then the last one with Shift.
   - On a phone, tap the line. Tap another one to take in all between.
   - With the keyboard, go to **Comment** above the file's changes and write the lines into **Lines**: `12`, or `12-18`. Left empty, the comment is on the whole file.
4. Write it and press **Add comment** (Cmd+Enter, Ctrl+Enter elsewhere than on a Mac). Esc closes the box and keeps your words for the next one you open.

Lines the session removed take a comment too. Until you send it, a comment has **Edit** and **Delete**.

## Send them

At the foot of the changes stands how many comments wait, "3 comments". Press it to read them together. **Send to the session** types them as one prompt. A session that works takes it when its turn ends, as any prompt you send; one that sleeps wakes for it.

Nothing is lost when it cannot be sent: the comments stay, and the bar says why. They also stay when you close the page, and **Changes** says "3 comments not sent" before you open it.

## See what became of them

**Your last review**, above the changes, says how many of your comments are on lines that changed since. Open it to see each one:

- **These lines changed since**: most likely dealt with. Look at it once.
- **Something next to these lines changed since**: within three lines of them.
- **Not changed since**: the session may have answered in the chat instead.

**Since your last review** shows only what changed after you began that review, committed or not. Comment there as anywhere else, and send the next round.

The comparison is with the files as they were when you wrote the review's first comment, so nothing that changed while you were reading is missed. Vitrine keeps that state in its own folder and writes nothing into your repository. It is in no backup: after a restore your comments are there, and this comparison is not.

## Who can write them

Only you, at this computer or on a [paired device](../remote/pair-a-device.md). A Claude Code session can neither read nor write your comments. Asked to review another session's work, it uses a command of its own, and what it sends says that it is not from you ([Commands for sessions](../commands/session-commands.md)).

A session of a [linked computer](../remote/link-two-computers.md) opens on that computer, and you comment on its changes there.
