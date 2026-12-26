---
title: Ask a session
summary: Put a question to any session without waking it; a copy answers, and nothing is written to the session.
section: Sessions
order: 237
keywords: [ask, question, without waking, sleeping, archived, what did it do, what is left, summary, cost, stop]
since: 2026-12
---

Ask puts a question to a session from everything it knows, and leaves the session alone. A copy of its conversation answers and is not saved: the session is not woken, nothing is written to it, and it never learns that it was asked. It works while the session runs, sleeps or is archived.

## Ask

1. On the Sessions page, right-click the session, or press its "more" button, and choose **Ask**. The open session's bar and the palette (⌘K) have it too. On the Mac, Ask is part of Advanced mode; a phone or another paired device always has it.
2. Type the **Question** and press **Ask**, or ⌘Enter.
3. The answer comes in the same panel, usually within a minute. **Stop** ends it early. You may close the panel meanwhile: the answer is there when you open it again.

**Copy** copies the answer. **Asked before** holds the last 20 questions to the session, and all of today’s, with their answers, what each cost and when it was.

If the session is in the middle of a turn, the answer knows what has been written to its conversation so far.

## What it costs

While the session was used within about the last hour, a question costs little: Claude reads the conversation from its prompt cache. When it was idle for longer, the whole conversation is read again at full price, and the panel says how large it is before you ask. After each answer the panel says what it cost and which of the two happened.

One question may cost at most what **Spend per question** says in Settings, Sessions: 1 US dollar unless you change it. A question that would cost more than that only to read the conversation again is refused before anything is spent. All questions of one day together may cost at most what **Spend per day, all questions** says there: 5 US dollars unless you change it. After that, ask again the next day or raise it.

## It can read, never change

The copy may read, search and list files, and nothing else. It cannot run a command, edit or write a file, open a web page, use a connected app or start another agent, whatever the session itself may do and whatever your Claude Code settings allow. If its answer says something was refused to it, that is why. For work, write to the session, or [branch it](branch-a-session.md).

## If it does not work

- "This session is being asked something already": one question at a time for each session, and two at once on the Mac.
- "No answer within 5 minutes": it was ended. Ask something narrower.
- "This session cannot be asked: its transcript is gone from this machine": Claude Code has deleted the conversation.
- "A question cannot start with /": Claude Code would take it for a command and run it. Put a word before it, also before a path.
- "Not asked: this machine’s managed Claude Code settings turn off the hook": your organization's settings allow only its own hooks, and without Vitrine's the copy could change things.
- "Not asked: Claude Code has not been told to trust this session’s folder": answering would run that folder's own hooks and servers. Start a session there in a terminal, answer Claude Code's question about the folder, then ask again.
- "Not asked: Claude Code’s hooks are turned off": your settings or the project's say `"disableAllHooks": true`, and a hook is what keeps the copy from changing things.
- **Ask** is grey until the session's conversation is known.

In a terminal on the Mac: `vitrine session ask <id> "<question>"` prints the answer and its cost. Only you can ask this way: a session is refused, by the command and by Vitrine’s server.
