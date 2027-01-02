---
title: A blocked session
summary: See at once what a session cannot go on with and why, lift it with a word, and read everything sessions were refused.
section: Sessions
order: 241
keywords: [blocked, blocker, stuck, refused, denied, permission denied, safety check, auto mode, classifier, not allowed, cannot merge, why did it stop, never run, missing login, unblock, lift, what was blocked, vitrine blocked]
since: 2027-01
---

A session is blocked when something it needs was refused or is missing, and it cannot go on without it: Claude Code's own safety check refused to merge a pull request, a command is on your list of commands no session runs, nobody is signed in to GitHub. Often one word from you is enough.

## See it

- At the top of the session's page, and over its chat and terminal, a band with a stop sign says what is blocked, why in the words of whoever refused, and what lifts it.
- In the Sessions list the session stands under **Needs you**, and its row says it: "Blocked: merging pull request 99: the safety check refused". That comes before whether it works or sleeps. The Map shows the same.
- **To do** lists it first, and so does the page you see with no session open.
- The Inbox gets it once, and a system notification comes unless you turn "Blocked sessions" off ([Notifications on your computer](../todo/notifications.md)).

## Lift it

1. Read what lifts it, in the band.
2. Write what the session should do in the field and press **Send**. It reaches the session as a message of yours, and wakes it when it sleeps.

Where the step is known there is a button for it:

- **Allow it** sends the words the safety check wants to see from you. They stand above the button, with the whole command: what you read there is what you allow.
- **Copy the command** copies what you run yourself, such as the command that signs you in. **I signed in** then tells the session.
- **Open the setting** opens the setting that refuses it.

The title may be the session's own words, so the band also says what was **Refused**, as it was tried. When that is too long to show whole, or a password in it is hidden, there is no **Allow it**: write in your own words what the session may do.

The band goes once you answered, and by itself when the session gets it done after all. If it is refused again, the same band comes back and says how often.

**Not a blocker** takes the band away without a word to the session. The same refusal does not bring it back for a day.

A session that runs in a terminal of your own cannot be told from here: the band says what lifts it, and you write it there.

## When a refusal becomes a blocker

Sessions are told to say so at once. Vitrine also watches by itself: a refusal becomes a blocker when the same thing is refused a second time, or when the session ends its turn within ten minutes and says that it cannot go on. A refusal the session worked around is only a line in the list below. Your own No at a prompt never comes back to you as a blocker, and neither does waiting for the heavy slot.

## Read everything that was refused

- On a session's page, under **Blocked**: what it tried, who refused, and why, newest first. Press a line to see each time.
- For every session together: open **Blocked** under **More pages** at the sidebar's foot (**More** on a phone), with the number that is blocked now; or choose "Blocked: what was refused" in **View** above the Sessions list, press ⌘K and type "blocked", or press **All that was refused** in a band. Choose who refused and which session above the list.

Who refused is one of these:

- **Safety check**: Claude Code's automatic check, which looks at each action in auto mode.
- **Permission rule**: a rule in Claude Code's own permissions.
- **You**: a No of yours.
- **Vitrine**: one of its own guards, by name, such as the list of commands no session runs ([Commands never run](../chat/commands-never-run.md)).
- **Another hook**: a program you or a plugin added to Claude Code.
- **Missing login**: the program said plainly that nobody is signed in.

Passwords and tokens in a command are left out of the list.
