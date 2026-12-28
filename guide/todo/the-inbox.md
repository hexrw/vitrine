---
title: The Inbox and notifications
summary: What happened and is worth knowing, in one list you read and dismiss, and the notifications on your Mac.
section: To do and the Inbox
order: 520
keywords: [inbox, notifications, alerts, warnings, messages, unread, dismiss, mute, toast, system notification, bell, what happened]
---

The **Inbox** (G N, its unread count in the sidebar) holds what happened and is worth knowing: an answer that could not be sent, a session resumed after a restart, sessions archived by themselves (or by their own command, with what they finished), a device paired, a plugin update, a session using far more than usual, a cache about to run out while answers wait, what sessions and scripts send. Nothing in it waits on you: that is To do. Until the first one comes it says "Finished work, problems and limits show here as sessions report them."

## Read and tidy

- Newest first, by day. Open a row to read it; it links to what it is about.
- **Dismiss** one, or **Dismiss read** for every read one. **Mark all read** marks read every one the filters list, with **Undo**.
- On a phone, swipe a row to the left to dismiss it, or use its menu.
- **Mute** a kind so it no longer comes in; **Muted kinds** in Settings, **Inbox** brings it back.
- Show **All** or **Unread**; **Filters** holds **Kind** and **Severity** and counts what is on.
- Several notices of Vitrine's own housekeeping in one day, such as **Archived**, stand as one row with a count: press it to list each of them.

| Key | Does |
|---|---|
| j, k | Next, previous |
| Enter | Open |
| o | Go to what it is about |
| r | Read or unread |
| e | Dismiss |
| c | Dismiss read |
| a | Mark all read |
| m | Mute this kind |
| u | Only unread |

A repeated event folds into one row whose count grows. What Vitrine finds to tell as it starts is one row per kind, with a count and the names in it. Open that row and press a name to go to its page. Notifications go after **Keep notifications for** (`inboxKeepDays`, 30 days).

## On sessions

A session's row counts its unread notices with a bell, while nothing more pressing stands there; its page and terminal show a strip of its unread warnings. A new warning shows once as a toast (**Show new warnings**).

## System notifications

When a running session starts waiting on you, or finishes a turn after working 45 seconds or more, your Mac shows a notification; clicking it opens the session. At most one per session per 30 seconds, none while you are typing in it. **System notifications** in Settings, **Sessions** turns them off.

**Browser notifications**, in the same group, is a switch of its own for each browser: the same moments, while Vitrine's page is in the background. Neither reaches a paired device: notifications show on the Mac.

## From a session or a script

```bash
vitrine notify "Deployed the shop to staging" --kind done
```
