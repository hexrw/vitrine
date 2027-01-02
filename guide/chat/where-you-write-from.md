---
title: Where you write from
summary: See on each of your messages where you wrote it, and how a session knows that you went on from your phone.
section: The chat view
order: 315
keywords: [where am I writing from, sent from, phone, iphone app, desktop app, browser, terminal, paired device, tablet, short answers, does claude know I am on my phone, presence, mark beside the time]
since: 2027-01
---

You start at the desk and go on from your phone. Vitrine keeps where you wrote each message, shows it to you, and tells the session when it changes, so that it answers in a way that fits.

## See it

A small mark stands beside the time of each of your messages in the chat. Hold the pointer over it to read it: "Sent from the iPhone app, 10:22".

The places are:

- the desktop app
- a browser on this computer
- the iPhone app
- a paired device, by the name you gave it, as a phone, a tablet or a computer
- a linked computer, by its name
- a terminal, for what you type in a terminal outside Vitrine or send with a command there
- this computer, when no more is known

A message from before this was there has no mark, and neither has one where the place is not known. Nothing is guessed. What you answered to a question says it too, in the list of what you answered on the session's page.

## What the session hears

When you go on from another place, the session gets one line with your message, such as "the owner now writes from the iPhone app: a small screen, keep it short and ask nothing that needs the computer". The next message from the same place says nothing. A session can also ask at any time, with `vitrine presence`.

It hears the kind of place and the device's name, never an address.

To turn the line off: **Settings**, **Sessions**, **Tell sessions where I write from**. The marks stay.

## If it does not work

- The desktop app shows as "this computer". The app is from before this feature: update it ([The desktop app](../start/the-desktop-app.md)).
- A message typed in the terminal has no mark. The mark comes once the session has read the message. Slash commands have none.
- The iPhone shows as a paired phone. You wrote in the phone's browser and not in the app.
