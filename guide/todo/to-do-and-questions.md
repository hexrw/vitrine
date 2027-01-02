---
title: To do and questions
summary: Everything sessions wait on you for, in one list: questions to answer, action items to do, dialogs and reminders.
section: To do and the Inbox
order: 510
keywords: [late answer, answer later, went on, to do, todo, keyboard, shortcuts, questions, answer question, action items, tasks for me, waiting on me, what needs me, needs you, drafts, reminder due, open items]
---

The **To do** page (G I, the count beside it in the sidebar) lists everything that waits on you, so a count of nothing means nothing waits: a line each at the left, and the whole of the current one at the right, with its answer box and its buttons. In a narrow window it opens under its line; on a phone a press opens it as a page of its own, with Back at the top.

Items stand under the title of their session, the most urgent first, and a heading says why it stands where it does: "waits for you now" while a session is stopped at your answer, "cache until 14:32" when answering later costs more, "expires tomorrow". The order holds while you work in the list; what comes in above meanwhile waits behind "2 new above".

At the top of the page: **Find in this list** (/), **Filters** (F), which keeps one **Kind** or lists the items **Newest first**, **By project** or **By ticket**, **Remind me…**, and a menu with the rest. **Open**, **Later** and **Closed** stand over the list once something was put off or closed.

## What it lists

- **Blocked**, first on the page: what a session cannot go on without, why, and the step that lifts it, with a field for your answer ([A blocked session](../sessions/blocked-sessions.md)).
- **Claude Code asks**: dialogs and permission prompts a session is stopped at until you answer. A session that asks before Claude has started, such as whether to trust its folder, has a line there with **Open the session**: you answer it in its terminal. **Answer one by one** in the page's menu shows them one at a time ([Answer what waits, one by one](answer-one-by-one.md)); it is off while no session waits on an answer.
- **Asks to open something here**: a page, its folder or a file a session wants on your screen, with **Allow once**, **Allow in this session**, **Allow in this project** and **Don’t allow** ([Let a session open something for you](../start/the-desktop-app.md)). Answer it at the computer.
- **Routines and wake-ups**: a routine a session proposed (**Accept** or **Decline**, with its whole prompt, folder and times shown first), one that paused itself after failures (**Resume**), a run that was missed (**Run now** or **Leave it**), and a session's wake-up that was held back (**Wake now** or **Cancel**).
- **Questions** a session asked you, with its suggested answers.
- **Answer when you can: the session went on**: questions a session did not wait for, with what it went on with. They stay open and can be answered, and are not in the count.
- **Action items**: things to do outside the conversation, such as **Post a comment**, **Send a message**, **Review or approve**, **Provide something** or something **By hand**. Each shows the exact text to use with a copy button, where it goes as a link, its session and its age.
- Reminders that came due ([Reminders](../scheduling/reminders.md)).
- Sessions reported done that you have not checked: **Waiting for your check**, under the items, with **Look at the checks**.
- **Improvements to decide**: changes a reviewer drafted, with **Decide** ([Improvements](../improvements/improvements.md)).

## Answer a question

1. Write in **Your answer**, or pick one of **Its suggested answers**. Enter sends; Shift+Enter starts a new line.
2. Send it:
   - **Answer** while the session's cache is still warm: it goes at once.
   - Once the cache has expired: **Send with the next prompt** (it waits for the next time you prompt the session, at no extra cost) or **Send now and wake** (it shows what that will read again).

When the question says what the session does meanwhile, **Go with its default** beside those words agrees to it in one press. It goes at once while the session's cache is warm, else with your next prompt; it never wakes a session. With several questions selected, **Go with their defaults** lists each question and its default before you agree.

An answer kept for the next prompt shows on To do under the items, on the session's page and in its bar, with **Send now**, **Edit** and **Withdraw**; the session's row counts them. An answer you have begun is kept while you look at another line.

## Answer after a long time

Answer whenever you like. A session that asked hours ago may have been compacted, may have slept or may have gone on with its default, so an answer that comes late brings it what it needs to remember: the whole question with its options, what the session noted for itself, and what it did since. It compares your answer with that, says what changing now costs, and then follows your answer.

Before you answer, a line under the question says how it stands: "Asked 6 h ago; the session went on with: …; it was compacted since and gets your answer with its own notes". **What the session noted for itself** opens its note. When the folder of a session is gone, the box says that your answer is kept on its card and nobody is told.

An answer counts as late after **An answer is late after** (`answerLateAfterMinutes`, 30 minutes), and always after a compaction, a sleep, or once the session went on.

## Change an answer you gave

You changed your mind about something you answered, and the session has heard it already:

1. Open the session's page and **You answered**, or find the question under **Closed** in To do, or its answered card in the chat.
2. Press **Change answer**. The question's own form opens with the answer you gave.
3. Change it, say why if you like, and send it: **Tell it now** or **Send with the next prompt**. A session that does not run is not woken unless you press **Wake it and tell it**.

The session is told that you changed your mind, with both answers. It does not forget the first one, and what it did with it stays done until it redoes it. Both answers stay in the list. **Withdraw**, while the change still waits, brings the answer before it back.

A permission cannot be changed, since the command has run, and neither can a plan: stop the session and write what to do. An action item you marked done has **Reopen**.

## Close an action item

**Mark done** or **Drop**; the next line is then the current one. **Undo** in the message at the edge of the window takes it back for ten seconds, and so does Z; it cannot where a session was waiting for the answer, since it has heard it. To close several, tick the box that shows in front of a line under the pointer (or press X) and use the buttons over the list. **Closed** lists them newest first; **Reopen** is on each. **Close older items…** in the page's menu drops every open item nobody changed for as many days as you type.

Open items expire after **Expire open items after** (`todoExpiryDays`, 30 days) unchanged.

## Check finished work

On a session's **Overview**, open **Verified** in the index: what was checked and how. Press **Looks right**, or **Not right** with a note; the session hears it at its next prompt. When you told a session in the chat that you checked its work, the block says "The session says you checked it: looks right" with its words, and the card "Reported as checked by you". It counts as your check, and the session stops waiting for one, once you press **Confirm** there. **That is not what I said** takes the report back and tells the session.

## Put something off

**Later** on an item puts it off for an hour, until this evening, tomorrow morning or Monday morning, or until a time you pick; several selected go together. It leaves the list and the count, waits under **Later** beside **Open** and **Closed**, and comes back by itself, saying since when. It also comes back when its session changes it. **Bring back** ends the wait now. A dialog, or a question a session is stopped at, cannot be put off. On a phone **Later** and **Drop** are in the menu at the top of the item's page (the three dots), which opens from the list too: hold a finger on the line.

## Keys

| Key | Does |
|---|---|
| J, K or ↓, ↑ | Next line, previous line |
| Enter | On a question into its answer box; on an action item its link |
| 1 to 9 | Choose that option of the question; nothing is sent |
| E | **Mark done**, or **Mark answered** |
| D | **Drop** |
| L | **Later**: then choose the time (on a reminder, **Snooze**) |
| Y | **Go with its default** |
| C | **Copy the draft** |
| O | **Open the session** |
| X | **Select** the line; E and D then act on all selected |
| Z | **Undo**, while the message that offers it shows |
| V | The next view |
| / and F | Find in the list; filters |
| . | The line's menu |
| Esc | From an answer back to the list |

While you write in a field, the keys write. No key answers a permission or a plan here.

Related: [The Inbox](the-inbox.md) for what happened and needs nothing from you.
