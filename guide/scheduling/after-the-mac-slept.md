---
title: Carry on after the Mac slept
summary: What happens to a session that was in the middle of a response when the Mac went to sleep, and the Carry on button.
section: Reminders, routines and wake-ups
order: 740
keywords: [mac slept, sleep, lid closed, session stopped, stopped when the mac slept, stopped mid-response, carry on, computer went to sleep, nothing happened, resume after sleep]
---

When the Mac sleeps while a session Vitrine runs is in the middle of a response, Claude Code stops it, and the session waits for you once the Mac is back.

## What Vitrine does

It can type one prompt so the session carries on, marked as Vitrine's, never as yours. **Carry on after the Mac slept** (Settings, **Scheduling**) decides when:

- **Only while the cache is still valid** (the default): carried on while carrying on is cheap; otherwise held for you.
- **Always**: carried on either way, unless reading the conversation again would cost more than a wake-up may spend.
- **Never**: it waits for you.

## When it is held

The session's page shows it in its **Scheduled** block, with what carrying on would read again and cost, and a **Carry on** button. The Inbox says so too. Press **Carry on** to let it continue, or simply write to the session yourself.

**Carry on** is also in the session's menu (its row's menu and its page's menu), and the palette (⌘K) lists **Carry on after the Mac slept** for each session that has one held.

## If nothing happened

- The setting is **Never**, or the cache had expired: look for **Carry on** on the session's page.
- The session had unsent text in its box, or a question waiting: it waits for you.
- The session is not run by Vitrine, or runs in another terminal: Vitrine leaves it alone.
- At most three carry-ons a day per session.

To keep the Mac from sleeping while sessions work: [Keep this Mac awake](../remote/keep-this-mac-awake.md).

See also [Nothing happened after the Mac slept](../troubleshooting/nothing-happened-after-the-mac-slept.md).
