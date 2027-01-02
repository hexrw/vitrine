---
title: Give Vitrine to a friend
summary: What to send somebody who wants Vitrine on their own computer, and why you never share yours.
section: Start here
order: 130
keywords: [friend, colleague, share vitrine, give access, invite, other people, another user, team, multiple users, let someone in, someone else, install for a friend]
---

Vitrine is for one person on their own computer. A friend installs their own; nobody is let into yours.

## Send them this

1. What they need: a Mac or a Linux machine that they alone use, Bun 1.3 or newer, git, and Claude Code, logged in to their own account.
2. The address: `https://github.com/hexrw/vitrine`. If GitHub tells them that it is not there, they have no access to it yet: the repository's owner invites their GitHub account.
3. Ask them to read [Read this before you install](https://github.com/hexrw/vitrine#read-this-before-you-install) first. Vitrine adds to Claude Code's own files, and its page has no password.
4. The steps: [Install, update or remove Vitrine](install-update-remove.md). Once there is a release with a finished program, one line is enough and they need neither Bun nor git ([Install from a release](install-update-remove.md#install-from-a-release)). Then [Your first ten minutes](start-here.md#your-first-ten-minutes).

If something does not work, ask them for the output of `vitrine --version` and `vitrine doctor` ([Ask for help](../troubleshooting/get-going-again.md#ask-for-help)).

## Do not let them into yours

Whoever opens your Vitrine reads every session and can type into them, and that runs commands as you. So:

- Pair only devices of your own. Remote access lets in your own Tailscale login alone.
- Never put the page on the open internet, and do not forward its port.
- To show somebody one result, download the picture or the video from the session's page and send that.

Vitrine has no accounts for several people, and no way to share a session with somebody else.
