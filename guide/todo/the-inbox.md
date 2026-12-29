---
title: The Inbox and notifications
summary: What happened and is worth knowing, in one list you read and dismiss, and the notifications on your Mac.
section: To do and the Inbox
order: 520
keywords: [inbox, notifications, alerts, warnings, messages, unread, dismiss, mute, toast, system notification, bell, what happened]
---

The **Inbox** (G N, its unread count beside it) holds what happened and is worth knowing: an answer that could not be sent, a session resumed after a restart, sessions archived by themselves (or by their own command, with what they finished), a device paired, a plugin update, a session using far more than usual, a cache about to run out while answers wait, a question still open after a while, a command that was refused or a prompt declined while you were away ([When nobody answers](../chat/when-nobody-answers.md)), what sessions and scripts send. Nothing in it waits on you: that is To do. Until the first one comes it says "Finished work, problems and limits show here as sessions report them."

## Read and tidy

- Newest first, by day. The chosen line's whole text stands beside the list, with what it is about and what you can do; on a phone it opens on a page of its own.
- A session that worked ten minutes or more and ended while nobody looked says so here: its last words in full, what it made and its newest picture, read without opening it. **Tell of finished work after** in Settings, **Inbox** changes the ten minutes.
- What can be settled is settled there: **Run now** for a routine that missed its time or failed, **Resume** for one that paused itself, **Wake now with its note**, **Carry on**. A proposed routine shows its whole prompt, folder and times over **Accept** and **Decline**. Once nothing is left to do, the line says Settled.
- The icon at the left is that of the session or the project it is about; a bell is Vitrine's own. The mark beside the time says what it is: a cross for a failure, a diamond for a warning, a tick for finished work, a ring for the rest. An unread title is bold.
- **Dismiss** one, or **Dismiss read** for every read one. **Mark all read** marks read every one the filters list. Each offers **Undo** for a few seconds, or press z.
- On a phone, swipe a line to the left to dismiss it, or use its menu.
- **Keep quiet** a kind you do not want counted: new ones arrive read, and a warning still counts. **Mute** a kind so it no longer comes in. **Kinds of notification** in Settings, **Inbox** has the choice for each: **Counted**, **Quiet** or **Off**.
- Look for one you saw before with the search (/): it reads dismissed ones too. **Dismissed** lists those alone, and **Bring back** returns one as it was.
- **Mute this session** hushes one talkative session: its notices arrive read, and its warnings still count. **Muted sessions** in Settings, **Inbox** lists them.
- **Group** in **Filters** puts a heading over each session's, **By session**, with **Dismiss these**.
- Show **All**, **Unread** or **Dismissed**; **Filters** holds **Kind**, **Severity** and **Group** and counts what is on.
- Once read, Vitrine's own housekeeping, such as **Archived**, folds into one line at the end of its day, "14 quiet": press it to list each of them.

| Key | Does |
|---|---|
| j, k | Next, previous |
| Enter | Read it, or open a folded line |
| o | Go to what it is about |
| y | Do what its first button says (never Accept) |
| r | Read or unread |
| e | Dismiss, or bring back |
| z | Undo |
| q | Keep this kind quiet |
| m | Mute this kind |
| s | Mute this session |
| . | Its menu |
| v | The next view |
| u | Only unread |
| / | Search |
| f | Filters |
| a | Mark all read |
| c | Dismiss read |

A repeated event folds into one line whose count grows. What Vitrine finds to tell as it starts is one line per kind, with a count and the names in it. Choose that line and press a name to go to its page. Notifications go after **Keep notifications for** (`inboxKeepDays`, 30 days).

## On sessions

A session's row says on hover how many unread notices it has, and its menu then has "Its notifications", which opens the Inbox with that session's alone. Its page and terminal show a strip of its unread warnings. A new warning shows once as a toast (**Show new warnings**).

## System notifications

When a running session starts waiting on you, or finishes a turn after working 45 seconds or more, your Mac shows a notification; clicking it opens the session. At most one per session per 30 seconds, none while you are typing in it. **System notifications** in Settings, **Sessions** turns them off.

**Browser notifications**, in the same group, is a switch of its own for each browser: the same moments, while Vitrine's page is in the background. Neither reaches a paired device: notifications show on the Mac.

## From a session or a script

```bash
vitrine notify "Deployed the shop to staging" --kind done
```
