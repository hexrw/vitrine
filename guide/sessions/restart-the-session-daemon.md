---
title: Restart the session daemon when nothing works
summary: Have Vitrine's session daemon take up an update at a quiet moment, without cutting off a session.
section: Sessions
order: 257
keywords: [session daemon, restart daemon, restart sessions, daemon older, older version, apply update, quiet moment, when idle, when nothing works, new features, vitrine daemon restart]
---

The session daemon is the part of Vitrine that runs your sessions. An update leaves it alone, so that your sessions go on, and it keeps the version it started with. What is new in it works only after a restart, which ends each running session's process. Ask for the restart once, and Vitrine does it when nobody is in the middle of anything.

1. Open **Settings**, **Sessions**, and find **Restart the session daemon** (or the palette, ⌘K: **Restart the session daemon…**).
2. Choose how long it may wait, a day if you choose nothing.
3. Press **When nothing works**.

The line under it says what it waits for, such as "2 sessions are working (Shop, Docs)", since when and until when. **Cancel restart** calls it off; asking again in a terminal gives it a new latest moment.

## What counts as quiet

For a whole minute, all of this:

- no session is in a turn, is starting, or has a permission prompt or a question on its screen;
- no session has text typed and not sent, or runs something in the background;
- nobody typed into a session in the last 2 minutes;
- no routine runs, and no wake-up or routine is due within 3 minutes;
- this computer is not under too much load.

## What happens then

Each session keeps its conversation. Those with a live prompt cache come back by themselves, as many as **Resume after a forced restart** (`sessionEagerResume`) says, and wait for you: nothing is sent to them. The others sleep until you open them. The Inbox says when it was done, how many came back and what is new in the daemon.

If no quiet minute comes in time, nothing is restarted and the Inbox says so once, with what was in the way. Turn on **Restart anyway at the latest moment** (`daemonRestartAnyway`) to have it restarted then all the same, which cuts off the turns of the sessions that work.

## In a terminal

| Command | Does |
|---|---|
| `vitrine daemon status` | Says which version runs, and what a restart waits for |
| `vitrine daemon restart --when-idle` | Asks for it; `--by 12h` or `--by 07:00` sets the latest moment, at most 7 days away |
| `vitrine daemon restart --cancel` | Calls it off |

A session may ask too, for instance after it installed an update for you. The Inbox then names it and has **Cancel restart**. It cannot change what you asked for. Nor can it stop the daemon at once: `vitrine session daemon --stop` inside a session is refused, since it would cut off every other session, and the refusal names `vitrine daemon restart --when-idle` in its place.

To restart it at once yourself, run `./install.sh --restart-sessions` in Vitrine's folder, or `vitrine session daemon --stop` in a terminal of your own. Both end what works now, and the sessions sleep until you open them. On Linux the second only stops it: `systemctl --user start vitrine-sessions.service` starts it again.

If it says that no service runs the session daemon, you started it by hand: stop it there and start it again.
