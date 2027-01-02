---
title: The heavy slot
summary: Let only a few heavy commands (dev servers, test runs, builds, installs) run at once across all your sessions, so the Mac does not run out of memory.
section: The heavy slot
order: 1510
keywords: [heavy slot, heavy commands, slot, too many builds, slow mac, memory, dev server, tests, builds, queue, coordinate heavy commands, vitrine slot]
---

Several sessions each starting a dev server, a test run or a build can exhaust the Mac's memory. The heavy slot lets only a few heavy commands run at a time across every session; the others wait their turn.

## Turn it on

1. Open **Settings** and choose the group **Heavy commands** (Advanced mode).
2. Turn on **Coordinate heavy commands**.
3. Run `vitrine hooks install` in a terminal (it says when this is needed).

Or in a terminal: `vitrine slot on`, then `vitrine hooks install`.

## How it works

Before each shell command a session runs, Vitrine checks it against the **Patterns** (dev servers, test runs, builds, installs, deploys; edit them in Settings, or **Back to the defaults**). A light command goes through untouched. A heavy one gets a slot while one is free; once every slot is held, it is refused with what to do, and the session waits with `vitrine slot acquire`, in the order the sessions came. One that stops asking for half a minute leaves the queue, so it never keeps the slot from the others; `vitrine slot status` says so. A hold ends when the session releases it, after 3 hours, when its session ends, or when nothing heavy ran for five minutes: a session that runs one thing after another keeps it.

It does not matter how a command is written: a tool by its path, a loop over files, `docker compose` with options, a command given to `tmux`. A package script (`npm run check`) and a shell script of your repository count by what they run, which Vitrine reads from the file. When it is wrong about one command, put `VITRINE_SLOT=light` or `VITRINE_SLOT=heavy` in front of it.

### Tests that start servers

A test run counts as heavy by its command (`npm run test:integration`), so a single test file that starts a server passes as light. List such files in `.vitrine/heavy-tests.txt` at the root of your repository, one path a line, and a run of any of them takes the slot:

```text
tests/api.test.ts
tests/checkout.test.ts
```

A script of yours that is not a shell script, such as `scripts/load-test.ts`, can stand there too.

## How many at once

**Heavy commands at once**: automatic by default (one per 16 GB of memory and per 4 performance cores, whichever is fewer: one on a 16 GB laptop), or a number from 1 to 8. More lets heavy commands run side by side; on a small machine that is how memory runs out.

## Where you see it

In Advanced mode the foot of the sidebar shows how many slots are held while one is held or waited for; at other times **Heavy slot** is under **More pages** there. Either opens a panel that lists each slot, has **Release** and **Keep** for a hold, and changes the count. The row of a session that holds one or waits says so.

```bash
vitrine slot status        # who holds each slot, who waits
vitrine slot count 2       # or auto
vitrine slot queue         # who waits, in order
vitrine slot keep 120      # keep a dev server up to look at
vitrine slot unkeep        # let it end by itself again
vitrine slot release
```

While this machine is critical, no new session gets a slot: [When this machine is under load](when-the-machine-is-loaded.md).

The helper does not change it.
