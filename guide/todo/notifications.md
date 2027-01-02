---
title: Notifications on your computer
summary: What a system notification looks like, where it comes from, what its buttons do, and how to get more, fewer or none.
section: To do and the Inbox
order: 525
keywords: [notifications, system notification, banner, alert, allow, deny, reply, answer from a notification, buttons, icon, colour, sound, silent, too many notifications, fewer notifications, turn off notifications, no notifications, not showing, terminal-notifier, notify-send, browser notifications, iphone, phone, test notification, focus, do not disturb]
---

While you do something else, your computer tells you when a session needs you or is done. Each notification looks like the session it comes from: its icon on its colour, its title, and under that what kind it is and the project. Then comes what is asked, or the last words of a turn that ended.

## See one now

1. Open **Settings**, **Notifications**.
2. Press **Send a test notification**.

The line under it says by which way it came. If nothing shows, see "When none come" below.

## What you are told of

- A session asks a question, has a plan for you, or waits for you to allow something.
- A session is blocked: something it needs was refused or is missing ([A blocked session](../sessions/blocked-sessions.md)).
- A session ends its turn after working 45 seconds or more.
- Something you did not answer is still waiting ([When nobody answers](../chat/when-nobody-answers.md)).
- Something begins to wait on a linked computer while you are at this one.

**Notify me about** in Settings, **Notifications** has a switch for each, and more that are off until you want them: limits, routines, reminders, sessions that stopped, teams, and what a session tells you with `vitrine notify`. Those come into the Inbox either way.

A session has at most one in 30 seconds, and all together at most six a minute. A newer one of the same kind takes the older one's place, so they do not pile up.

## Where it comes from

Each comes once, by the first of these that is there:

| | Picture | Click opens the session | Buttons | Goes when you answer elsewhere |
|---|---|---|---|---|
| The desktop app on a Mac | yes | yes | yes | yes |
| The desktop app on Linux | where the desktop shows one | yes | **Open** | yes |
| A page in a browser, with **Browser notifications** on | yes, but not in Safari | yes | no | no |
| Vitrine's server, on a Mac with `terminal-notifier` | yes | yes | no | no |
| Vitrine's server, on a Mac without it | no | no | no | no |
| Vitrine's server on Linux, with `notify-send` | yes | no | no | no |

The iPhone app shows them as well while it is open, beside the one here, with the picture and a tap to the session ([The iPhone app](../iphone/the-iphone-app.md#notifications)).

The desktop app is the best of them ([The desktop app](../start/the-desktop-app.md)). Without it, `brew install terminal-notifier` gives a Mac the picture and the click.

## Answer from one

In the desktop app on a Mac, point at the notification to see its buttons:

- **Allow once** and **Deny** for a command, an address or a file to read that stands in it whole.
- The choices of a question, when there are up to four short ones.
- **Reply** for any other single question: type your answer and send it.
- **Open** on every one.

The answer goes to the session as if you had given it on its card. When the session asks something else by then, or you answered already, nothing is sent and its page opens instead. What the notification cannot show whole has no button for it: a change to a file, a long command, several questions, a plan, and what cannot be taken back.

On a locked Mac, allowing and answering ask you to unlock it first.

## Quieter, or more private

- **Sound** is off until you turn it on, and then only what waits for your answer makes one.
- **What the session said** set to **Hidden** leaves the title and the kind alone, for a screen others can see.
- **System notifications** turns them all off. What waits is still on **To do** and in the Inbox.

There is none for a session whose page is in front of you, or whose terminal you typed in a moment ago.

## When none come

- In the desktop app: **Settings**, **Notifications** says under **Notifications from the desktop app** whether the system lets it. On a Mac look in System Settings, Notifications, for Vitrine.
- In a browser: the browser asks once whether the page may. If you said no, allow it in the page's site settings.
- A Focus or Do Not Disturb of your computer holds them back, those that wait for your answer too.
- On a paired phone: in a browser none ever come. In the iPhone app turn on **Notifications in this app** in its **Settings**; they come while the app is open and for a few moments after you leave it, never once it is closed.
