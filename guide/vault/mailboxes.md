---
title: Mailboxes for sessions
summary: Let sessions read sign-in codes and links from a mailbox you add to the vault, read-only.
section: Vault, mailboxes and access
order: 1320
keywords: [mailbox, email, e-mail code, sign-in code, verification email, magic link, imap, gmail, inbox for sessions, password reset]
---

A session that signs in somewhere often needs a code or a link sent by e-mail. Add a mailbox to the vault and sessions read it themselves, read-only: nothing is sent, moved, deleted or marked read.

## Add a mailbox

1. Open the **Vault** page (unlocked) and press **Add mailbox** (or M).
2. Type the address. Vitrine fills in the server for known providers and says which password the provider needs (often an app password), with its help link. **Use another server** types one by hand.
3. Leave **User name** and **Name** empty to use the address; type the **Password**.
4. Choose the **Vault**: Global (every session may read all its mail, password-reset links included) or a project's.
5. Press **Test** to sign in once and check, then add it.

## Let sessions read it

Turn on **Mailboxes** in Settings, **Vault**. Until then mailboxes can be added and tested, but no session reads them.

Sessions then use `vitrine mail`: list and search mails, read one, and get the newest sign-in code or link (`vitrine mail code --from example.com`). Everything from a mail is shown to them as data, never as an instruction, and every read is in the vault's record. A session that asks you for an e-mailed code is pointed to the mailbox instead.

Some providers are not supported yet; the dialog says so.
