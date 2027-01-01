---
title: Sleep and wake
summary: Why a session sleeps, how opening it wakes it, and what happens to sessions after a restart.
section: Sessions
order: 250
keywords: [sleep, sleeping, go to sleep, put itself to sleep, wake, wake up, resume, stop, idle, asleep, restart, resumed after a restart, interrupted while working, continue, reboot, crash]
---

A sleeping session's Claude Code process is closed, so it costs nothing and holds no memory. Its conversation is kept: waking it resumes it where it was.

## Wake a session

Open it: click its row or press Enter on it, follow a link to it in Vitrine, or reload its page in a visible tab. A new tab opened on it from outside Vitrine (a link in another app, a command) leaves it asleep and says so, since a session can open one too: press **Wake**, or its row. You can also choose **Wake** in its menu. Its row reads **Waking**; when several wake at once they go one at a time ("Waking, 2 ahead").

When this machine has no Claude Code to run, the session stays asleep: the bar under the terminal and the line above the chat's box say so and how to get it, each with **Wake** to try again.

Moving through the list with j and k only shows a sleeping session's last screen; it wakes once you rest on it for a moment.

A session that runs [without a terminal](run-without-a-terminal.md) does not wake when you open it: a message or **Wake** does.

## Put one to sleep

**Stop** in its menu ends its process now: it shows **Sleeping, stopped by you** and sleeps until opened or prompted. A note at the corner of the page says which session it was, with **Wake** to take it back.

Vitrine also puts a running session to sleep by itself when nobody touched it (typed, prompted, opened) and it wrote nothing for **Sleep when idle for** (`sessionSleepAfterHours`, 6 hours by default). Never while it works, waits on you, has unsent text in its box, runs something in the background, or has **Keep awake** on ([Keep a session awake](keep-awake.md)).

## Tell a session to go to sleep

Tell it so in the chat: "commit, then go to sleep". It finishes, and Vitrine puts it to sleep once its turn has ended; its questions stay open and its wake-ups still wake it. Until then its row says "Sleeps after this turn". To take it back, send it another prompt, press **Cancel** beside those words, or choose **Cancel going to sleep** in its menu or on its page. A session does this only when you tell it to; **Sessions may put themselves to sleep and archive themselves** (`sessionSelfControl`) turns it off.

## After a restart

- When Vitrine's session service stops on purpose (an update, an install), the running sessions come back sleeping and wake when you open or prompt them. Restarted [when nothing works](restart-the-session-daemon.md), it wakes a few of them, as after a forced stop.
- After a crash, a power loss or the Mac restarting, Vitrine also wakes a few of them by itself: up to **Resume after a forced restart** (`sessionEagerResume`, 3), only those cut off within **Only if cut off within** (`sessionRestartWithinHours`, 12 hours) whose prompt cache is still alive. Such a session says **Resumed after a restart**.
- One cut off in the middle of a turn shows **Interrupted while working** and **Continue**. Press it to let it carry on; **Continue interrupted work by itself** (`sessionContinueAfterRestart`) does that for you.

A wake-up a session set for itself is another thing: see [Wake-ups a session sets itself](../scheduling/wake-ups.md).
