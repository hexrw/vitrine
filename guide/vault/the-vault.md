---
title: The vault and 2FA codes
summary: Keep logins and 2FA secrets in one encrypted file on your Mac, for you and for your sessions.
section: Vault, mailboxes and access
order: 1310
keywords: [vault, password, passwords, login, credentials, 2fa, totp, one-time code, otp, secret, master password, recovery key, password manager, import, export, bitwarden, 1password]
---

The vault keeps logins and 2FA secrets in one encrypted file on your Mac, opened with your master password. Sessions can use them without seeing them.

## Turn it on and set it up

1. On the Mac, in **Settings**, group **Vault** (in the simple view it shows only once the vault is on: [turn on Advanced mode](../start/start-here.md#advanced-mode) first), turn on **Vault**.
2. Open the **Vault** page: its icon at the top of the sidebar, or under **More pages** (G E, or the palette).
3. **Set up the vault**: type a **Master password** twice (at least 10 characters).
4. **Your recovery key** shows once. Copy it somewhere safe, tick **I have stored it**, then **Open the vault**. It is the only way in if you forget the master password.

## Add a login

1. Press **New entry** (or C).
2. Fill in **Name**, **Site**, **User name**, **Password** (**Generate** makes one), a **2FA secret** (the setup key, or an `otpauth://` address), **Notes**, and the **Vault** it goes in.
3. Press **Add entry**.

Entries go in Global, which every session may use, or in a vault per project (**New vault for a project…**), which only that project's sessions may use.

## Use it yourself

Open an entry: values stay hidden until you **Reveal** one, which hides itself again after 30 seconds. **Copy user name**, **Copy password** and **Copy 2FA code** copy without showing. The 2FA code shows with its countdown. **Uses** lists every use: when, who, which field; never a value.

## Locking

The vault locks itself after **Lock the vault after** (an hour unused by default), when the Mac sleeps and when Vitrine stops. Unlock with the master password or the recovery key. **Lock the vault** (L) locks it now.

## Move in and out

**Import entries** reads a Bitwarden, Vaultwarden or 1Password CSV export, or a file this vault exported; you see a preview first. **Export the vault** makes an encrypted file (or, after a second confirmation, a plain CSV).

## Sessions

Sessions find entries with `vitrine vault find`, get a 2FA code with `vitrine vault code`, and hand a password to a program without seeing it with `vitrine vault run`. Every use is recorded. `vitrine vault run` starts a program, so Claude Code asks you before it, as before any command; the others run without a prompt. Before a session asks you for a login, it checks with `vitrine access` ([vitrine access](vitrine-access.md)).

Only the Mac opens the vault; a paired phone cannot.
