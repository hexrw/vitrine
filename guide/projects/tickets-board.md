---
title: See a project's tickets by status
summary: A project's open GitHub issues and Jira tickets in columns, each with the session that works on it, its pull request and whether it waits for you.
section: Projects and tickets
order: 1025
keywords: [tickets, ticket board, board, kanban, issues, github issues, jira, jira board, backlog, status, columns, to do, in review, sprint, what to work on next, start a ticket]
since: 2027-01
---

The board shows what is open, who works on it and what waits for you. It only reads: nothing changes at GitHub or Jira.

## Open it

1. Open the project's page (**Projects**, in Advanced mode) and press **Tickets**. That line says how many are to do, in work and in review, and how many wait for you.
2. Or right-click the project's name in the Sessions list and choose **Open its tickets** (in Advanced mode, with the list by project).
3. Or press ⌘K and type "tickets" and the project's name.

GitHub and Jira are asked as the page opens, and every two minutes while you look at it. **Refresh** asks now. The line under the buttons says when they were last read.

With both connected, **GitHub** and **Jira** over the tickets choose whose you see. With neither, the page says why and leads to **Ticket sources**, where you say what belongs to the project ([Tickets and connections](tickets-and-connections.md#ticket-sources-of-a-project)).

## Read it

- Jira's columns are your own statuses, in your words.
- GitHub knows only open and closed, so its columns are worked out: **Done** is closed, **In review** has an open pull request, **In work** has a session or a draft pull request, and **To do** is the rest.
- **Done** holds those finished in the last 14 days and starts folded. Press its name to open it.
- **Not on the board any more** holds, for seven days, those that were deleted, were moved or left the filter.

A card has the ticket's key and title, and under them its session, its pull request and its first label. An orange diamond means that the session waits for you: the list says for what, and a column's heading how many of its tickets do.

Some cards say where the ticket and the work do not agree. The ticket stays in its column, for you to put right at GitHub or Jira:

| A card says | It means |
|---|---|
| **Merged, ticket open** | Its pull request is merged, and nobody closed the ticket |
| **Closed, pull request open** | The ticket is done, and a pull request of it is still open |
| **Quiet for 3 days** | It is in work, and its session did nothing for three days |

**Board** and **List** change how it is laid out. In a window at least 1280 px wide up to six statuses stand side by side; when they need more room, scroll the board sideways and its first column stays in view. In a narrower window, or with more statuses than fit, it is a list until you choose **Board**. **Filter the tickets** narrows it by key, title, label or session.

## Work on a ticket

1. Point at the ticket and press **Start**. New session opens with the ticket filled in.
2. Change what you like and start it there. Nothing starts before that ([On a ticket](../sessions/start-a-session.md#on-a-ticket)).

A ticket that has a session offers **Open session** in its place; **Start** is then in its menu, for a second session on the same ticket. The menu (a right-click, or the "more" button) also has **Open the ticket**, the way to GitHub or Jira, and **Copy the ticket key**.

Press the title for the ticket's page in Vitrine, with every session that worked on it. A ticket no session had yet opens at GitHub or Jira, in a new tab.

| Key | Does |
|---|---|
| The arrows | The ticket beside, above or below |
| Enter | Opens the ticket |
| s | **Start** |
| . | The ticket's menu |
| / | **Filter the tickets** |

## When something is missing

- "The last reading failed" and a reason: the tickets you see are the last ones that were read, and the line says from when. A login that ran out is renewed in Settings, **Connections**.
- "The newest 300": the project has more open tickets than are read. Narrow it in **Ticket sources**, with a **JQL filter** for Jira.
- A ticket that is missing may belong to another repository or Jira project than the one in **Ticket sources**.
- A paired device does not have the board yet: open it on the Mac.

Related: [Tickets and connections](tickets-and-connections.md), [Start a session](../sessions/start-a-session.md), [Everything](../search-and-data/everything.md).
