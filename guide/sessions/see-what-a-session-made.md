---
title: See what a session made, and say if it is right
summary: Find a session's screenshots, videos, files and checks, ask it for a picture or a video, and tell it whether the work is right.
section: Sessions
order: 242
keywords: [show me, proof, evidence, video, recording, screenshot, picture, demo, result, output, what did it do, review work, check work, looks right, not right, verified, files changed, diff, publish, attach a file]
---

A session can put screenshots, videos, files, links and a record of its checks on its own page, so you see the result without reading the whole conversation.

## See it

1. Open the session and choose **Overview** (V).
2. At the top: what it asks of you, its goal and summary, its newest evidence and the files it changed. Press a picture or a video to open it.
3. Below is its story, day by day, with an index of all the rest: **Verified** (its checks), the goal and its criteria, decisions, evidence ([A session's three views](a-sessions-views.md)).

A changed file opens to its changes, and its lines take [your comments](comment-on-changes.md). The page with no session open shows the newest pictures and videos of every session, under **New since you last looked**.

## Ask for it

Sessions do this by themselves when work ends in something you can see. To ask, write it in the chat:

- "show me", or "show me with vitrine"
- "take a screenshot of the cart on a phone and on a desktop"
- "record a video of the checkout with a coupon"
- "how did you check this?"

Screenshots and videos are made in a browser of Vitrine's own, not on your screen. Run `vitrine setup-browser` in a terminal once: it gets that browser, and needs Node.

## Say if it is right

1. On the **Overview**, open **Verified**. Each check says how it was done: **Ran**, **Seen**, **Read only** or **Not checked**.
2. Press **Looks right**, or **Not right** and write what is wrong.

The session reads your word with your next prompt. **To do** lists the finished work you have not looked at, under **Waiting for your check**.

## Add something yourself

In a terminal on the Mac: `vitrine add report.pdf --session <id> -t "The signed report"`. `vitrine link <address> --session <id>` adds a link. The id is in the session's menu, under **Copy**.

## Change or remove an item

An item's menu has **Edit the title and caption** and the way to the trash. What is in the **Trash** can be put back for 30 days ([Storage and the trash](../search-and-data/storage-and-trash.md)).

## If something is missing

| What you see | What to do |
|---|---|
| No pictures or videos | Ask for them. If the session says that no browser was found, run `vitrine setup-browser` |
| The session does not know Vitrine | It started before Vitrine was installed: start a new one. Else see whether **Instructions for Claude** (**Settings**, **Sessions**) is **Off**. One you started yourself outside Vitrine is told only where to look: **Sessions started outside Vitrine** there |
| A video does not play | **Download the video** under it |
