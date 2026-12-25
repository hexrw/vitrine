---
title: "Settings: Vault"
summary: Logins and 2FA secrets kept encrypted on this Mac, opened with a master password. Only you change these, here or with vitrine settings outside a session.
section: Settings
order: 1715
keywords: [vault, settings, preferences, options, lock the vault after, bitwarden command, mailboxes]
---

Open **Settings** (at the foot of the sidebar), choose **Vault** (in the simple view it shows only while the vault is on), or type a setting's name in **Search settings**. A setting changed from its default shows a way back to it. From a terminal: `vitrine settings set <key> <value>`.

- **Vault** (`vault`): Keep logins and 2FA secrets in an encrypted file on this Mac. On, sessions are told of it and run vitrine vault without a permission prompt. Off, the vault answers nothing and its file is left as it is. Default: off. Only on the Mac. Only you change it.
- **Lock the vault after** (`vaultLockMinutes`): How long the unlocked vault stays open without use before it locks itself. Default: 60 minutes. Takes 1 to 1440 minutes. Only on the Mac. Only you change it.
- **Bitwarden command** (`vaultBw`): Where the bw command is, for the vault’s Vaultwarden accesses. Empty: looked for on PATH and in Homebrew’s folders. Default: empty. Only on the Mac. Only you change it.
- **Mailboxes** (`mailboxes`): Let sessions read the mailboxes you add to the vault: every folder and every mail, whole, including sign-in codes and password-reset links. A mailbox in the Global vault is read by every session, one in a project’s vault by that project’s sessions alone. Each read is recorded; nothing is ever sent, moved, deleted or marked read. Off, no session reads any mail. Default: off. Only on the Mac. Only you change it.
