---
title: To do and questions
summary: Everything sessions wait on you for, in one list: questions to answer, action items to do, dialogs and reminders.
section: To do and the Inbox
order: 510
keywords: [to do, todo, questions, answer question, action items, tasks for me, waiting on me, what needs me, needs you, drafts, reminder due, open items]
---

The **To do** page (G I, the count beside it in the sidebar: what Claude Code asks now, questions, action items and sessions waiting for your check) lists what sessions wait on you for, newest change first, each item under the title of its session. One row over the list holds **Open** and **Closed**, and **Filters**, which shows one **Kind**, or lists the items **Newest first**, **By project** or **By ticket**, and counts what is on.

On a phone a session's title is one line over its items, with their number when there is more than one; press it to open the session. An item is short: its title, why, and its main button. **Show more** (**Answer** on a question) unfolds the rest of it.

## What it lists

- **Claude Code asks**, first on the page: dialogs and permission prompts a session is stopped at until you answer. A session that asks before Claude has started, such as whether to trust its folder, has a row there with **Open**: you answer it in its terminal. **Answer one by one** at the top of the page shows them one at a time ([Answer what waits, one by one](answer-one-by-one.md)); it is off while no session waits on an answer.
- **Asks to open something here**: a page, its folder or a file a session wants on your screen, with **Allow once**, **Allow in this session**, **Allow in this project** and **Don’t allow** ([Let a session open something for you](../start/the-desktop-app.md)). Answer it at the computer.
- **Questions** a session asked you, with its suggested answers.
- **Action items**: things to do outside the conversation, such as **Post a comment**, **Send a message**, **Review or approve**, **Provide something** or something **By hand**. Each shows the exact text to use with a copy button, where it goes as a link, its session and its age.
- Reminders that came due ([Reminders](../scheduling/reminders.md)).
- Sessions reported done that you have not checked: **Waiting for your check**, one line above the items; press it to list them.
- **Improvements to decide**: changes a reviewer drafted, with **Decide** ([Improvements](../improvements/improvements.md)).

## Answer a question

1. Write in **Your answer**, or pick one of **Its suggested answers**. Enter sends; Shift+Enter starts a new line.
2. Send it:
   - **Answer** while the session's cache is still warm: it goes at once.
   - Once the cache has expired: **Send with the next prompt** (it waits for the next time you prompt the session, at no extra cost) or **Send now and wake** (it shows what that will read again).

An answer kept for the next prompt shows on To do, the session's page and its bar, with **Send now**, **Edit** and **Withdraw**; the session's row counts them. When more than one waits, To do shows them as one line above the items; press it to list them.

## Close an action item

**Mark done** or **Drop**. Several chosen rows close together. **Closed** lists them newest first, a line each, with **Reopen** (on a phone, in the item's menu); press a line to read the whole item. "Close older items" at the top of the page drops every open item nobody changed for as many days as you type.

Open items expire after **Expire open items after** (`todoExpiryDays`, 30 days) unchanged.

## Check finished work

A session's page opens with its **Verified** block: what was checked and how. Press **Looks right**, or **Not right** with a note; the session hears it at its next prompt. When you told a session in the chat that you checked its work, the block says "The session recorded that you checked it" with its words, and the card "Recorded as checked by you": press **Looks right** to make it your own word.

Related: [The Inbox](the-inbox.md) for what happened and needs nothing from you.
