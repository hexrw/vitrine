---
title: "Settings: Notifications"
summary: What the system tells you while you do something else, which kinds, whether with a sound, and how much one says.
section: Settings
order: 1720
keywords: [notifications, settings, preferences, options, system notifications, notify me about, what is told, kinds, sound, silent, answer in a notification, allow, deny, reply, privacy, hide, what the session said, browser notifications, notifications from the desktop app, notifications in this app, iphone, send a test notification, try it]
---

Open **Settings** (at the foot of the sidebar), choose **Notifications**, or type a setting's name in **Search settings**. From a terminal: `vitrine settings set <key> <value>`. What they look like and what their buttons do: [Notifications on your computer](../todo/notifications.md).

- **System notifications** (`systemNotifications`): A notification on this computer when a session Vitrine runs needs you, or finishes a turn after working a while, with the session's own icon and colour. A click opens the session. Default: on.
- **Notifications in this app**: In the iPhone app alone: whether that phone shows them too, while the app is open and for a few moments after you leave it. The phone asks you once whether Vitrine may notify, and the line under the switch says how it stands. Default: off. ([The iPhone app](../iphone/the-iphone-app.md#notifications))
- **Try it**: **Send a test notification** shows one now, as the session that moved last would send it, and says by which way it came.
- **Notifications from the desktop app** (`desktopNotifications`): While the desktop app runs, it shows them, with buttons to answer. Counts once the system lets the app send any, and only with **System notifications** on. Default: on. Only on the Mac. Only you change it.
- **Browser notifications**: In this browser only: an open page shows them, with the session's picture, while the desktop app does not. The browser asks you once whether the page may. No buttons: a browser has none for a page. Default: off.
- **Notify me about** (`notifyKinds`): Each kind on or off. Default: "Questions", "Permission prompts", "Blocked sessions", "Finished turns", "Still waiting", "Linked computers". Off until you turn them on: "Limits and heavy use", "Routines", "Reminders and events", "Stopped or held back", "Teams", "What a session tells you", "Vitrine itself". What is off here still waits in To do or comes into the Inbox. A kind you muted or made quiet there is not told here either. Only on the Mac. Only you change it.
- **Sound** (`notificationSound`): A notification that waits for your answer makes the system's sound. One about a finished turn or from the Inbox never does. Default: off. Only on the Mac. Only you change it.
- **Answer in a notification** (`notificationAnswers`): On a Mac the desktop app's notifications have buttons: **Allow once** and **Deny** when all that is asked fits in one (a command, an address or a file to read), the choices of a question when they are few and short, else **Reply**. A change to a file, anything longer, and what cannot be taken back are answered on the session's page. On Linux everything is: another program could press the button there. Default: on. Only on the Mac. Only you change it.
- **What the session said** (`notificationsHide`): Hidden, a notification says the session's title and the kind alone, for a screen others can see, and has no buttons to answer. Default: "Shown". Takes "Hidden", "Shown". Only on the Mac. Only you change it.

What nobody answered is told again after a while, which is set in [Settings: Sessions](sessions.md), under **Questions**.
