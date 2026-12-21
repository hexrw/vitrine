---
title: What a session can find with vitrine access
summary: How sessions check whether Vitrine already has a login, a 2FA code, a token, an account or a tool before asking you for it.
section: Vault, mailboxes and access
order: 1330
keywords: [vitrine access, missing login, missing token, session asks for password, credentials, tool missing, access, what does vitrine have]
---

Every session is told to run `vitrine access "<what it needs>"` before it stops or asks you for a login, a code, a token, an account or a tool.

## What it searches

- The vault's entries the session may use, and the mailboxes.
- The GitHub, GitLab and Jira connections.
- Composio's apps in the session's scope.
- The skills on the machine and Vitrine's own commands.
- The question tool.

For each thing found it prints what it is, where it lives, whether the session may use it and the command to use it, never a value. With nothing found it lists what it searched and tells the session to ask you.

## What you see

Fewer questions asking you for something Vitrine already has. A question that asks for something the session could have found is turned back to it with the answer. Each search is recorded in the vault's record.

You can run it yourself in a terminal:

```bash
vitrine access "staging admin login"
```

To give sessions something they lack: add a login to the vault ([The vault and 2FA codes](the-vault.md)), a mailbox ([Mailboxes for sessions](mailboxes.md)) or a connection ([Tickets and connections](../projects/tickets-and-connections.md)).
