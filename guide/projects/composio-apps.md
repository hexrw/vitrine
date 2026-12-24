---
title: Composio's apps
summary: Connect other apps, such as a mailbox or a calendar, through Composio, and choose which projects' sessions may use them and how.
section: Projects and tickets
order: 1030
keywords: [composio, apps, gmail, calendar, slack, connect app, integrations, outlook, notion, third party]
---

GitHub, GitLab and Jira are Vitrine's own connections. Other apps come through Composio, a service that holds the apps' logins behind one project API key.

## Turn it on

1. In **Settings**, group **Composio** (Advanced mode, only on the Mac), turn on **Composio**.
2. Paste your **Project API key** (from Composio's dashboard), choose the **Region**, and save. It is tested before it is kept.

## Connect an app

1. Under **Apps**, press **Connect an app**.
2. Search Composio's apps and choose one; optionally a **Name for this account (optional)** to tell two accounts apart.
3. Its sign-in page opens in a new tab: sign in there.
4. The row reads **Connected** once done.

A new app is read only, for **All projects**. Change that on its row: **Mode…** (read only, or every tool of the app, sending and deleting too) and **Scope…** (all projects, or some). **Remove** revokes its access at the app and forgets it.

## Sessions using them

While Composio is on, sessions in an app's scope can use its tools. A session finds them with `vitrine access "gmail"`. Reading tools run without a permission prompt; writing ones (in all-tools mode) ask as usual. Calls per session and per day are capped (Settings, **Composio**).

From a terminal: `pbpaste | vitrine connections add composio eu`.
