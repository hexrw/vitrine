---
title: Tickets and connections
summary: Connect GitHub, GitLab and Jira so Vitrine shows pull requests and tickets, and so New session can search a project's tickets.
section: Projects and tickets
order: 1020
keywords: [ticket, jira, github, gitlab, connect, connection, login, token, pull request, issue, ticket sources, api token, enterprise]
---

Vitrine reads pull requests and tickets from GitHub, GitLab and Jira: titles, states, CI and reviews. It never writes to them.

## Add a connection

1. Open **Settings** and choose the group "Pull requests and tickets" (Advanced mode); **Connections** is in it.
2. Press **Add a connection**.
3. Choose the provider and fill in what it asks:
   - GitHub: a **Token** (with the **Host** for GitHub Enterprise). To see the columns of a [GitHub Project](tickets-board.md#a-github-projects-columns) it needs the right to read Projects too.
   - GitLab: the **Host** and a **Token** with the read_api scope.
   - Jira: the **Site address** (`example.atlassian.net`), the **Account email** and an **API token**.
   Each form links to the provider's page that makes the token and says what it must read.
4. Press **Save**. Vitrine asks the provider who the login is first, and keeps nothing when it refuses.

Each login shows where it comes from, who it is and which projects use it (**Used by**), with **Test**, **Edit** and **Remove**. A login from the environment, or the machine's own gh or glab login, has **Test** and **Move into Vitrine**.

## Ticket sources of a project

New session's **Ticket**, the last row of the group under the first prompt, searches each project's tickets as you type. On the project's page, under **Ticket sources**:

- **GitHub**: the repository's issues and pull requests. **GitHub Project** under it says which of GitHub's own boards gives the tickets board its columns.
- **GitLab**: the repository's issues. It stands in GitHub's place where the repository is on GitLab.
- **Jira**: a **Site** and a **Project key**, or a **JQL filter**.
- **Automatic** (the default) picks them from the repository and the connected Jira site.

A line under each says what it searches, or why not. **Connect a Jira site**, **Connect GitHub** or **Connect GitLab** opens the connection form right there.

The same sources fill the project's board, where its tickets stand by status: [See a project's tickets by status](tickets-board.md).

## A ticket's page

Press a ticket's key, on a session's row, its page or a card. The ticket's page shows every session that worked on it, with what each produced, and **New session** there starts another one on the same ticket.

## From a terminal

```bash
vitrine connections
pbpaste | vitrine connections add github     # in your own terminal: refused inside a session
vitrine connections test
vitrine connections move github.com           # copy a login from the environment into Vitrine
vitrine connections remove example.atlassian.net
```

Other apps (a mailbox, a calendar, a chat): [Composio's apps](composio-apps.md).
