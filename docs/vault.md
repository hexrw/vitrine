# The vault

Logins and 2FA codes for you and your sessions, in one encrypted file. How to, step by step, and what to do when it does not work: [The vault and 2FA codes](../guide/vault/the-vault.md), [Settings: Vault](../guide/settings/vault.md).

## How it works

Logins and 2FA secrets kept by Vitrine in one encrypted file, managed by the owner and used by sessions through `vitrine vault`, by preference without seeing them. Here: the file, unlock and lock, vaults and entries, 2FA codes, the record of uses, the page's routes, the Vault page ("The page"), the vault's file in the store's backup and the commands for sessions ("For sessions"), and the Vaultwarden accesses kept beside them ("Vaultwarden").

Off by default: the `vault` setting (Settings, Vault) turns it on.

## What is kept where

| What | Where | Readable without the master password |
|---|---|---|
| Entries and vaults, names included | `<data>/vault/vault.json`, encrypted | No: a locked vault shows nothing but how many records the file holds |
| The data key, while unlocked | The server's memory only | Gone on lock, on idle, after sleep, when the server stops |
| The record of uses | `vault_uses` in `vitrine.db` | Yes: who, when, which entry by id and name, what was done; never a value |
| The settings `vault`, `vaultLockMinutes` | The settings table in `vitrine.db` | Yes |

The store's backup (`vitrine backup`, `/api/backup`) holds `vault/vault.json` as it is on disk, still encrypted, beside `vitrine.db`, the stored files and `projects/`; the manifest gives its size (`counts.vaultBytes`). The backup opens the file once and copies from that open file: the vault only ever replaces it whole (a temporary file renamed over it), so the archive holds one complete version even when the vault is written meanwhile. Nothing reads or decrypts it. `vitrine restore` puts it back with the folder 0700 and the file 0600, locked: the master password or the recovery key of the vault as it was backed up opens it. A store with a vault counts as in use, so restoring over it needs `--force`, which keeps the current `vault/` in `before-restore-<time>/`; an archive without a vault leaves the current `vault/` where it is. `vitrine restore` refuses while the server answers, and no route restores through a running server; should the file still be replaced under a running server that holds the vault open (a restore the check missed, a copy from another Mac), the open vault notices before its next read or write and locks ("Unlock and lock"), so the restored file is never written over. The Data page reads only the store, so it shows the record and never an entry.

## The file and its crypto

```
{ "version": 1,
  "kdf": { "alg": "scrypt", "N": 131072, "r": 8, "p": 1, "salt": "<16 bytes, base64>" },
  "keys": { "password": { "nonce", "data" }, "recovery": { "nonce", "data" } },
  "vaults":  [ { "id", "v", "nonce", "data" } ],
  "entries": [ { "id", "v", "nonce", "data" } ],
  "sum": "<SHA-256 of the rest, hex>" }
```

| Part | How |
|---|---|
| Cipher | AES-256-GCM (`node:crypto`), a random 12-byte nonce per seal, the 16-byte tag after the ciphertext |
| Data key | 32 random bytes; seals every vault and entry |
| Key from the master password | scrypt, N = 2^17, r = 8, p = 1 (128 MiB, about half a second), a random 16-byte salt, 32-byte key; NFC-normalised password. The parameters are stored, and a file asking for less than N = 2^14 or more than 1 GiB is refused |
| Why scrypt | The pinned Bun has no raw-key Argon2id: `crypto.argon2` is absent from its `node:crypto`, and `Bun.password` makes a self-salted hash string, not a key. The stored `alg` lets a later version move to Argon2id |
| Key from the recovery key | HKDF-SHA-256 over its 32 random bytes; no slow derivation, as it holds 256 random bits |
| Recovery key | 32 random bytes shown once at setup as base32 in groups of four (`ABCD-EFGH-...`, 13 groups); any case, spaces or dashes are accepted back |
| Additional data | Each key: `key|password|1` or `key|recovery|1`. Each entry: `<id>|<v>`; each vault: `vault|<id>|<v>`; `v` goes up at every change, so a record cannot be swapped for another |
| Checksum | SHA-256 of the file without `sum`: a changed byte is refused before any key is derived. Not a secret and no defence against a deliberate change, which the seals catch |
| Writes | Folder 0700, file 0600; a temporary file in the same folder, synced, then renamed over the old one |

What it refuses, each with its own code: not JSON or cut short (`truncated`), a version newer than this one (`unknown-version`), a changed byte or a broken shape (`damaged`, also when a seal does not open after the password did), a wrong password (`wrong-password`), a wrong recovery key (`wrong-recovery-key`). Every refusal is fixed text: no message holds a password, a key, a secret or a value read from an entry.

## Unlock and lock

- **Setup** takes a master password of 10 to 1024 characters, makes the file with the Global vault, leaves it unlocked and answers the recovery key once. It is never shown again.
- **Unlock** with the master password or the recovery key. Every record is opened once to check the file, then only the data key stays in memory. Nothing decrypted is held: each act opens what it needs and lets it go.
- **Lock**: by the owner; after `vaultLockMinutes` without use (default 60; the page asking a 2FA code again by itself as a step ends is no use); when a 30-second check runs more than five minutes late, which means the machine slept; when the `vault` setting goes off; when the server stops. The data key's buffer is overwritten (as far as JavaScript allows). A server that starts finds it locked.
- **Changing the master password** takes the current one or the recovery key; the recovery key stays valid.
- **A new recovery key** takes the master password again (not the recovery key) on an unlocked vault: the data key is sealed with a fresh recovery key in place of the old one, which stops opening the vault, and the new one is answered once, like setup's.
- **The file on disk is the truth.** The open vault keeps a stamp of the file it last read or wrote (device, inode, size, modification and change times; every write is a new file renamed over the old one, so a new inode) and compares it before every use, every save, every status and every 30-second check. A file changed by anything else locks the vault, its data key dropped, with `changed` (423, "The vault's file changed on disk: unlock again"; the status says `changedOnDisk` until the next unlock, and the record a lock with detail `changed`); nothing is written over it. Unlocking again reads the file as it is now.
- **Wrong tries wait.** After wrong master passwords or recovery keys in a row (unlock, a password change, a new recovery key, an export: one count for all), the next try waits: none for the first three, then 1 s, 2 s, 4 s and on, doubling to 60 s. A try before the wait ends is refused unread with `too-soon` (429, its message says the seconds; the status's `retryAt` says until when), is neither counted nor recorded, and so never makes the wait longer: nothing can keep the owner out for more than a minute at a time. The count is in memory: a success or a server restart starts it again. Opening an exported file with its own password is not counted: that file is offline data anyway.

## Vaults and who may use them

- **Global**, made at setup: every session may use it. It cannot be renamed or deleted.
- **Project vaults**, any number, each scoped to one project of the store (never to one session). Deleting one needs it empty.
- `askFirst` per vault (default off) is stored for a later stage, which may ask the owner on a session's first use; nothing acts on it yet (the owner decided against a first-use card by default).
- `vaultsFor(projectId | null)` (`src/core/vault/contents.ts`) answers Global plus that project's vaults; outside a project, Global alone. The page's routes see every vault; a session's commands see `vaultsFor` its project, a shell outside any session Global alone ("For sessions").

An entry holds a name (required), a site, a user name, a password, a 2FA secret, notes and custom fields (name and value). Search matches the name and the site, any case. A change keeps what it does not name and clears what it sets to null; a new `vaultId` moves it.

**Kinds.** An entry is a `login` or a `mailbox` (`kind`; absent means a login, so every entry an older Vitrine wrote reads as one and a login is sealed exactly as before: the file's format version is unchanged). A mailbox entry adds its server, nothing secret: `mailbox: { address, host, port, security }`, security `tls` only (TLS from the first byte, 993 by default). Its user name defaults to the address and its password is the entry's own (an app password or the account's). For the common providers the address's domain fills host and port (`src/core/mail/providers.ts`); any other domain needs them. Giving `mailbox` makes an entry a mailbox; `kind: 'login'` turns one back and drops its server. A mailbox lives in a vault like any entry, so the same rule decides who reaches it: Global's by every session, a project vault's by that project's sessions (`mailboxesFor`, which is `vaultsFor` filtered to mailboxes). Its mail is read by Vitrine's server alone ([mail.md](mail.md)): `mailboxAccount` hands the server the sign-in and records act `mail`, and `vitrine vault get` and `run` refuse a mailbox's password, since the password itself could send, move or delete mail. Exports carry the kind and the server.

## Codes

RFC 6238 over RFC 4226's truncation: HMAC-SHA-1 by default, SHA-256 or SHA-512; 6 or 8 digits; a 30-second period by default (1 to 300 allowed). A secret is given as base32 (any case, spaces ignored) or as an `otpauth://totp/Issuer:account?secret=...&algorithm=...&digits=...&period=...` address; it is kept as canonical base32. `hotp` addresses are refused. A code answer carries the seconds left in its step.

## The record

`vault_uses`: id, at, who (`page`, `session`, `vitrine`, or `shell` for `vitrine vault` outside any session), the session's id and hosted id, act, outcome (`ok` or `refused`), vault id, entry id, the entry's name at the time, and detail: a field's name, the names of the fields a change set, a lock's cause, and for a command how its caller was found and the program `run` started. Recorded: setup, unlock (and a refused one), lock, password change, add, change, move, delete, reveal, code, a command's `listed` (find or list, at most one line a minute per session) and `run` (one line per value), a mailbox read through `vitrine mail` (`mail`: the kind of read and how the caller was found, never a mail's words; at most one line a minute per caller, mailbox and kind; [mail.md](mail.md)), vaults added, changed and deleted, a new recovery key (`recovery-key`), an export (`export`, detail `csv; <n> entries` or `vitrine; <n> entries`) and an exported file opened to import from (`import`, detail `vitrine file; <n> entries`); entries an import adds are each an `add` whose detail ends `import`. A reveal or a code is recorded before it answers; if the record cannot be written, the value is not answered.

## Routes

The page's, under `/api/vault` on the terminals bridge (those of `vitrine vault` are under `/api/vault/agent`, "For sessions"), with its checks (Origin, a loopback peer or the board token, the terminal token), and on top of them only from this board's page on this machine: `Sec-Fetch-Site: same-origin`, a loopback peer, no proxy header. With the `vault` setting off every route answers 403 before the file is read.

| Method and path | Answer |
|---|---|
| `GET /api/vault` | `{ status }`: set up, unlocked, by what, when it locks; never a name |
| `POST /api/vault/setup` `{ password }` | 201 `{ status, recoveryKey }` |
| `POST /api/vault/unlock` `{ password }` or `{ recoveryKey }` | `{ status }`; 401 when wrong |
| `POST /api/vault/lock` | `{ status }` |
| `POST /api/vault/password` `{ password or recoveryKey, newPassword }` | `{ status }` |
| `GET /api/vault/vaults` | `{ vaults }`, Global first, with their entry counts |
| `POST /api/vault/vaults` `{ name, projectId, askFirst? }` | 201 `{ vault }` |
| `PATCH /api/vault/vaults/:id` `{ name?, askFirst? }`, `DELETE /api/vault/vaults/:id` | `{ vault }`, `{ ok: true }` |
| `GET /api/vault/entries?q=&vault=` | `{ entries }`: summaries without a value |
| `POST /api/vault/entries`, `GET`, `PATCH`, `DELETE /api/vault/entries/:id` | `{ entry }` (201 on add), `{ ok: true }` on delete |
| `POST /api/vault/entries/:id/reveal` `{ field: password, notes, totp or field, name? }` | `{ field, name, value }`: the only answer with a value |
| `POST /api/vault/entries/:id/code` `{ refresh? }` | `{ code, secondsLeft, period, digits }`; `refresh` (the open sheet asking again) does not restart the idle time |
| `GET /api/vault/uses?entry=&limit=` | `{ uses }`, newest first; waits for an unlock like the rest |
| `POST /api/vault/entries` `{ entries: [...], note: 'import' }` | 201 `{ entries }`: up to 500 in one write, all or none; a refusal names the entry (`Entry 3: ...`) |
| `POST /api/vault/recovery` `{ password }` | `{ status, recoveryKey }`: the new key, once |
| `POST /api/vault/export` `{ password, format: 'csv' }` | `{ count, entries }`: every entry with its values (the 2FA secret as an `otpauth://` address) |
| `POST /api/vault/export` `{ password, format: 'vitrine', filePassword }` | `{ count, file }`: the encrypted file's text |
| `POST /api/vault/import/open` `{ file, password }` | `{ entries }`: an exported file's entries with their values, for the preview; adds nothing |

A body over 4 MiB is refused (400) before it is parsed, on these routes and those of `vitrine vault`; so are a master password over 1,024 characters, before any key is derived, and a 2FA secret or `otpauth://` address over 4,000.

Refusals are `{ error, code }`: 409 not set up or already set up, 423 locked or `changed` (the file changed on disk), 429 `too-soon` (the wait after wrong tries), 401 a wrong password or recovery key, 404 no such vault, entry or project, 400 bad input, 409 a vault still holding entries, 500 a damaged, truncated or newer file.

## The page

`/vault` (G E from anywhere; Vault in the palette; in the left column after Improvements while the `vault` setting is on). Files: `web/src/features/vault/`, `web/src/api/vault.ts`, its logic in `web/src/lib/vault.ts`, its words in `web/src/lib/glossary-vault.ts`.

| State | What it shows |
|---|---|
| Setting off | That the vault is off, what it is, a link to its setting |
| First time | A master password typed twice with a strength hint (10 to 1,024 characters, then weak, fair or strong), then the recovery key shown once with Copy; the page goes on only once "I have stored it" is ticked |
| Locked | One field, the master password or the recovery key (a value shaped like a recovery key is tried as one first), and nothing else: no name, no count. When the file changed on disk it says so; a try during the wait says how long to wait |
| Open | The vaults as tabs, Global first, then each project's by the project's name, with their counts and "New vault for a project…"; the entries of the chosen vault with search (name or site, any case); New entry, Import entries and Lock the vault in the header; Uses of the whole vault, Change master password, Import entries, Export the vault and New recovery key in its menu |

- **An entry's sheet**: site, user name (Copy), the password, notes and custom fields as dots with Reveal and Copy, the 2FA code with a ring counting down the seconds left in its step (asked again from the code route with `refresh` as each step ends, while the sheet is open: each ask is a line of the record, and none counts as a use, so an open sheet does not keep the vault from locking when idle), which vault holds it with Move, Edit, Delete (with a confirm), and its uses.
- **Reveal** shows a value for 30 seconds, then hides it; it hides at once when the tab is hidden, the sheet closes, another entry opens, the vault locks or the page is left. Copy without Reveal asks for the value once and does not keep it. The clipboard is the browser's: the page cannot clear it again reliably, so a copied value stays there until something else is copied.
- **New entry and Edit**: name (required), site, user name, a password with Generate (24 characters from 66, no 0/O/1/l/I, from `crypto.getRandomValues`), a 2FA secret as a setup key or an `otpauth://totp/` address (checked as the server checks it; an address fills an empty name and user name), notes, the vault. An edit shows no value: a field left empty keeps the stored one, and Remove clears it.
- **A row's actions** are one menu (`entryMenu` in `web/src/lib/vault.ts`): Open, Copy user name, Copy password, Copy 2FA code (each disabled, saying why, when the entry lacks it), Uses, Edit…, Move to (the other vaults), Delete…; the row's Copy buttons are the same entries. On the page, C is New entry, M Add mailbox, I Import entries, X Export the vault and L locks; the palette has Vault always, and Lock the vault, New entry, Add mailbox, Import entries, Export the vault and New recovery key while the setting is on (Add mailbox and the last three open their dialog through the address, `?open=mailbox|import|export|recovery`).
- **Uses**: when, who (this page, a session with a link to it, Vitrine), what was done, which entry and field; never a value.
- **Mailboxes** ([mail.md](mail.md), "The owner's side"): Add mailbox beside New entry (also in the page's menu, the palette and behind M) opens a dialog that takes the address first, fills the server from its provider's preset or asks for it, refuses a provider not supported yet and says, under the vault picker, who may read the mail. Test signs in once and answers only reached or not, the folders' count and the newest mail's time, or why not (`POST /api/vault/mailbox-test` with the typed sign-in, nothing recorded; `POST /api/vault/entries/:id/test` with a stored one, recorded as act `mail`). A mailbox row carries a mail icon, the word Mailbox and Test; its sheet shows address, server and user name, says sessions never get its password through `vitrine vault get` or `run`, and lists its mail reads alone. While the `mailboxes` setting is off, the dialog and the page (once it holds a mailbox) say sessions cannot read them yet, with the switch.

### Import and export

- **Import entries**: a file chosen in the browser and read there (`file.text()`); a CSV is parsed in the page (`web/src/lib/vault-import.ts`) and never sent anywhere as a file. Formats, told apart by the header row (any case; spaces, dashes and underscores alike): Bitwarden's CSV export, which Vaultwarden shares (`folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp`; rows of type `note` are skipped and counted, other non-login types are rows that cannot be read; the first of several addresses is the site; custom fields come from `fields`' `name: value` lines); 1Password's CSV (`Title,Url,Username,Password,OTPAuth,Notes` and its variants: `Website`, `Login URL`, `one-time password`, extra columns ignored); a generic one (`name,url,username,password,totp,notes`, any order, plus `fields` and `vault`, which the plain export writes). CSV is read as RFC 4180: quotes, doubled quotes, commas and line breaks inside quoted fields, a byte-order mark, CRLF, empty lines. A row with no name takes its site's host; one with neither, a value longer than the vault takes, more than 50 custom fields or a 2FA value that is neither an `otpauth://totp/` address nor base32 (checked as the entry form checks it) cannot be read, and the preview lists it with its line and the reason.
- **The preview**, before anything is written: the format, how many entries, the list of the entries Import adds (each one's name and its site's host, never a user name, password, 2FA secret, note or field; a duplicate imported too marked "in the vault already"; scrolled past 12 rem; `importList`), how many have a 2FA secret, the duplicates of the target vault's entries (and of earlier rows) by name in any case and the site's host, skipped unless "Import those too" is ticked, the secure notes skipped, the rows that cannot be read; the target vault (Global or a project's). Import sends the entries through `POST /api/vault/entries` in batches (at most 200 entries and about 3 MiB each, inside the route's 500 and 4 MiB), each batch all or none; a batch refused after others went in says how many were imported. The parsed values live in the dialog's state only, until it closes.
- **A file this vault exported** (a JSON vault file rather than a CSV) asks for that file's password; the server opens it (`POST /api/vault/import/open`, the file's text in the body: the vault's own route, nothing stored) and answers its entries for the same preview.
- **Export the vault** asks the master password again (it counts toward the wait), then makes, in the browser, a download of one of two kinds. **Encrypted file**: the vault's own format with a fresh data key, sealed with a password chosen now (10 to 1,024 characters, typed twice; its own scrypt salt), every vault and entry sealed again, and a recovery slot sealed with a random key nobody is given: Import entries on another install opens it with that password, and put in place as `vault.json` it unlocks with that password. The server seals it; the page only downloads the text. **Plain CSV**: the generic format with `fields` and `vault`, every value in the clear, only after a second confirmation saying the file is not protected. A plain CSV export is exactly as dangerous as it sounds: whatever can read the file (a synced folder, a backup, a mail attachment, another app) has every password, 2FA secret and note; delete it as soon as it is imported elsewhere. Both are recorded (kind and count) and nothing of them is kept on the server; the browser's download is released a few seconds after it starts.
- Moving between installs: export the encrypted file here, then Import entries on the other install, choose the file, give its password, choose the target vault. Custom fields come along; who added an entry and when do not (the import is the page's add).

**Where a secret lives on the page.** A revealed value and a 2FA code: the entry sheet's component state only. What is typed: each form's state, mounted only while its dialog is open and emptied once sent. The recovery key: the page's state until "I have stored it". The calls that send or answer a secret (setup, unlock, a password change, reveal, code, an entry's add or change) are plain functions, not react-query mutations, so neither what they send nor what they answer sits in the mutation cache. The query cache holds the status and, while open, the vaults, the entries' summaries and the record (no value in any); those are removed on Lock, when the page notices a lock (the status, asked every 30 seconds, says locked, or a call answers 423 or 403) and on leaving the page. The address holds only `new` (New entry open) and `open` (which of Import, Export and New recovery key is open). An import's parsed rows and an export's answer live in their dialog's state only, gone when it closes. The bridge's answers carry no ETag, so the page's answer memory (`web/src/api/client.ts`) keeps none.

## For sessions

`vitrine vault` (`src/cli/vault.ts`) lets a session use what the owner stored, and works from the owner's own shell too. The key is in the server's memory, so each command asks the server on this machine (`$VITRINE_URL` when set, else the loopback address it listens on) with the terminal token (`<data>/terminals/token`).

| Command | Does | Recorded as |
|---|---|---|
| `vitrine vault run --env NAME=<entry>.<field> [--env …] [--stdin <entry>.<field>] -- <command…>` | The recommended way. Runs the command (`runCommand`, stopped after `--timeout`, 600 s by default) with the values only in its environment or on its standard input (with a newline); prints its output, read to its end, with every exact match of a value of 4 characters or more replaced by `••••••••` (a shorter one is left as it is, with a line on standard error saying so); exits with its code (124 when stopped, 127 when it could not start) | `run`, one line per value, the program's name in the detail |
| `vitrine vault code <entry>` | The current 2FA code and the seconds it is still good for | `code` |
| `vitrine vault find <words>`, `vitrine vault list` | Names, sites, user names, the fields each entry holds, its vault and id; never a value. `find` exits 1 when nothing matches | `listed`, at most one line a minute per session, the words in the detail |
| `vitrine vault get <entry> [--field …]` | Prints one value: the password by default, the user name, the notes or a custom field; never a mailbox entry's password (nor does `run` hand it over). Its help sends to `run` and `code` first | `reveal` |
| `vitrine vault add <name> [--site …] [--user …] [--password-stdin \| --generate [--length N]] [--totp-stdin] [--vault global\|project\|<name>]` | Stores a login the session made or was given. Values come on standard input (the password first, the 2FA secret on the second line when both), or the server makes the password (24 characters, 12 to 128) and never answers it. `--password` and `--totp` exist only to refuse a value given as an argument, which the process list and the transcript would show. A name already in the target vault is refused. The owner gets one Inbox notification per entry a session adds | `add` |

`<entry>` is a name (any case) or an id. `<entry>.<field>` splits at the last dot, so an entry's name may hold dots and the field is always written. A name that fits several entries lists them (name, vault, id) and exits 2; no such entry exits 1 with one line pointing to `find`; other refusals exit 1 with the server's line.

**Who is asking.** An environment variable can be copied, so the server finds the caller by its process (`src/core/vault/caller.ts`): `lsof` (on Linux `/proc`, with no process started) names the process whose end of the loopback connection has the peer's port, then the walk up its parents (`parentPid`, `src/core/hosted.ts`) stops at the nearest process that one of Claude Code's live session files names (`readLive`, `src/core/sessions.ts`); a `claude -p` started inside a session is its own session. When that finds nothing (no `lsof` on a Mac, a process outside any session), the session id the command sends in `X-Vitrine-Session` (`$VITRINE_SESSION`, else `$CLAUDE_CODE_SESSION_ID`) is taken; with neither, the caller is a shell outside any session. The record's detail says which: "session found by its process", "session by the id the command sent" or "a shell outside any session".

**Which vaults.** As the owner decided, a session needs no card on first use. It uses Global and its project's vaults (`vaultsFor`, the project from the session's row in the store; a session the store does not know uses Global alone). A caller found as no session (a shell outside any session) uses Global alone: a session can look like one on purpose (a command left to run outside its process tree, such as a background job its shell let go or one started in `tmux`, with no id sent), so "no session" gets the narrowest scope; the owner reaches every vault on the Vault page. `add` goes into the session's project vault (the first by name when it has several), else Global. The 2FA secret itself is never handed out: `code` only.

**Locked, off, not set up.** Locked: 423 and a line saying the owner unlocks it on the Vault page, and one Inbox notification (kind `vault`, key `vault:locked`, so repeats fold into it). The `vault` setting off: 403 `{ code: 'off' }`, and an unlocked vault locks. Not set up: 409 `{ code: 'not-set-up' }`.

**Routes** (`src/server/vault-agent-routes.ts`): under `/api/vault/agent` on the bridge, with its checks, and on top of them only a command on this machine: a loopback peer, no proxy header, no `Origin` and no `Sec-Fetch-*` header, which every page sends. The page's routes refuse a command, and these refuse a page.

| Method and path | Body | Answer |
|---|---|---|
| `GET /api/vault/agent?q=` | | `{ caller: { sessionId, projectId, foundBy }, vaults, entries }`: summaries, never a value |
| `POST /api/vault/agent/code` | `{ entry }` | `{ code, secondsLeft, period, digits, entry: { id, name } }` |
| `POST /api/vault/agent/get` | `{ entry, field? }` | `{ entry, field, value }` |
| `POST /api/vault/agent/run` | `{ program, uses: [{ entry, field }] }`, 1 to 20 | `{ values }` in the order asked; every entry is found before any value goes out |
| `POST /api/vault/agent/add` | `{ name, site?, username?, password?, generate?: true or a length, totp?, notes?, vault? }` | 201 `{ entry }`, never the password |

Refusals as the page's, plus 403 `{ code: 'off' }` or `{ code: 'refused' }`, 423 `{ code: 'locked' }` and 409 `{ code: 'ambiguous', matches: [{ id, name, vault }] }`.

**What cannot be hidden.**
- A value `get` printed is in the session's transcript and in what is sent to the model; so is one the session typed itself.
- A program that prints its environment, or a value in another form (URL-encoded, base64, JSON-escaped, split across lines), shows it: only exact matches become dots, and only in what `run` prints, not in what the program writes elsewhere.
- A value under 4 characters is not masked: dots for each of its matches would garble the output and, by where they fall, show it. `run` says so on standard error.
- `run` keeps at most 16 MiB of each stream; a value cut at that point shows in part.
- Any process running as the owner can read another's environment and forge what the routes check (Limits).
- On a Mac the process walk needs `lsof`. Without it, when it and the walk take over 1.5 s ([sessions.md](sessions.md#what-a-session-is-refused)), or for a command outside the session's process tree, the session id sent is believed: a session can send another session's id and reach that session's project vaults. One that sends none counts as a shell, which reaches Global alone.

**Telling sessions.** While the `vault` setting is on, `vitrine hooks install` adds an allow rule for each command that starts nothing (`VAULT_RULES` in `src/hooks/settings.ts`: `code`, `find`, `list`, `get`, `add`), so those run without a permission prompt. `vitrine vault run` has none: a rule matches any arguments, so one that covered it would let a session run any command unasked while the vault is unlocked. An install or a switch of the setting takes out `Bash(vitrine vault *)`, which earlier versions wrote. The rules decide what Claude Code asks about; they are no wall against another process of the owner's (Limits). The installed instructions' first rule, which tells every session to run `vitrine access` ([access.md](access.md)) before saying a login, a code, a token or a tool is missing, goes on: use the vault's logins and codes with `run` or `code` rather than printing a value; store a login you create with `add`. Those sentences are marked in `instructions.md` (`<!-- if vault -->` ... `<!-- end vault -->`, `src/hooks/instructions.ts`), so the block holds them only while the vault is on. With the vault off (the default) neither is there: installing takes the rules out and writes the block without them. Switching the setting in Settings or with `vitrine settings set vault` does both at once (`src/hooks/follow-settings.ts`): the rules go into or out of `settings.json` where Vitrine's hooks are installed, and a Vitrine block already in `~/.claude/CLAUDE.md` is written again from `instructions.md`; a file the install left alone stays as it is. `vitrine doctor` expects the rules only while the vault is on.

## Vaultwarden

A Vaultwarden (or Bitwarden) account the owner lets sessions read through the `bw` command, beside the vault's own entries (`src/core/vault/warden.ts`; both kinds together: `src/core/vault/stores.ts`). As the owner decided: both stores exist side by side; no separate account for agents and no collection rules (the owner adds the access once, for every session or for one project's, like a vault); one-time codes come from both. Vitrine never writes to Vaultwarden: no add, change or delete goes there, and `vitrine vault add` stores in Vitrine's own vault only.

**What is kept where.**

| What | Where |
|---|---|
| An access: its name, the server's address, the account's API key (client id and client secret), its master password, its scope (every session, or one project) | Sealed inside `vault.json`, in `accesses` (each record sealed as `access|<id>|<v>`, like an entry). Never in a setting, `connections.json`, the store or a log. So there is none until the vault is set up, and none is usable while it is locked |
| `bw`'s own state for an access (its login, its encrypted copy of the account) | `<data>/vaultwarden/<access id>/` (0700), Vitrine's own `BITWARDENCLI_APPDATA_DIR`. Never the person's own Bitwarden CLI folder |
| The `bw` session key | The server's memory only, dropped on lock |
| The names of an access's items (id, name, user name, addresses, which fields it holds, whether it has a one-time code) | The server's memory, for 5 minutes per access; never a password, a note, a field's value, a 2FA secret or a code |
| Where `bw` is | The `vaultBw` setting (Settings, Vault; Mac-only, the helper never changes it); empty: PATH, then `/opt/homebrew/bin` and `/usr/local/bin` |

**The file.** `accesses` is written only when there is at least one, after `entries`, and the checksum covers it then; a file without accesses is byte for byte what an older Vitrine wrote, and the format's version stays 1. An older file loads as one without accesses. An older Vitrine reading a newer file opens it (its checksum covers whatever fields the file holds) but drops the accesses at its first write: after a rollback, add them again. The exports leave the accesses out: the encrypted file carries the vaults and entries alone, the CSV the entries; an access is added again on the other install. The store's backup copies `vault.json` as it is, accesses included, still sealed; `bw`'s folders are not in the backup (a restored access logs in again at its first use).

**`bw`, isolated.** Every call sets `BITWARDENCLI_APPDATA_DIR` to the access's own folder (even `bw --version` writes its folder: it gets `<data>/vaultwarden/.probe`), passes `--nointeraction`, and gets an environment of its own: `PATH`, `HOME`, `TMPDIR`, `LANG`, `NODE_EXTRA_CA_CERTS` and the proxy variables from the server's, nothing else (no `BW_SESSION` or other `BW_*` of the person's), plus the secrets of that call. Secrets go only in the environment, never on a command line: `BW_CLIENTID` and `BW_CLIENTSECRET` for the login, the master password in `VITRINE_BW_PASSWORD`, which `--passwordenv` names, `BW_SESSION` for the rest. `bw`'s words are scrubbed before they are shown (the call's secrets, and any run of 24 or more key-like characters, become dots; one line, 200 characters at most). Each call goes through `runCommand` with a 30-second limit, one at a time per access.

| Call | When | Environment (names) |
|---|---|---|
| `bw --version` | Before the first call, again after 10 minutes; older than 2023.2.0 is refused | `BITWARDENCLI_APPDATA_DIR` |
| `bw config server <url>` | Once per server start, before the login; "log out first" means it is already set | `BITWARDENCLI_APPDATA_DIR` |
| `bw login --apikey` | Once per server start; "already logged in" is fine | `+ BW_CLIENTID, BW_CLIENTSECRET` |
| `bw unlock --passwordenv VITRINE_BW_PASSWORD --raw` | When no session is open: answers the session key | `+ VITRINE_BW_PASSWORD` |
| `bw sync` | At most every 5 minutes as names are listed, and at each Test and Sync now | `+ BW_SESSION` |
| `bw list items` | When the names are older than 5 minutes; its answer holds values, which are parsed into names and dropped | `+ BW_SESSION` |
| `bw get item <id>` | For one `get` or `run` value | `+ BW_SESSION` |
| `bw get totp <id>` | For one `code` | `+ BW_SESSION` |
| `bw lock` | When the vault locks, for each access with an open session | `BITWARDENCLI_APPDATA_DIR` |
| `bw logout` | When the access is removed; its folder is then deleted | `BITWARDENCLI_APPDATA_DIR` |

Kept: logins and secure notes; cards, identities and SSH keys are left out. Failures are said in plain words (`VaultwardenFailure`): `bw` missing (how to install it: `brew install bitwarden-cli` or `npm install -g @bitwarden/cli`, or its path in the setting) or too old, the API key refused, the master password refused, the server not reached, a second login step asked (Vitrine logs in with the account's personal API key, which needs none), no answer in time, the item gone, or `bw`'s scrubbed words.

**Used the same way.** `vitrine vault find|list|get|code|run`, `vitrine access` and the ask-time check ([access.md](access.md)) find Vaultwarden entries by the same rules as the vault's own: a session uses the every-session accesses and its project's, a shell outside any session the every-session ones alone; an entry by its id (`vaultwarden:<access>:<item>`) or its name (any case), find and list by name or address. The same refusals and never-print rules hold: a value only through `get` and `run`, a code only through `code` (from `bw get totp`), never the 2FA secret. `find` and `list` show an access as `Vaultwarden <name>` beside the vaults, and an access that cannot be read now is said on standard error (`notes` in the answer) while the rest is listed. Every use is a line of `vault_uses`, as the vault's own: the access's id in `vault_id`, the entry's id and name, and in the detail the field, `Vaultwarden <access>` and how the caller was found. No migration: the record's columns fit. Adding and removing an access are `vault-add` and `vault-delete` with detail `Vaultwarden access <name>`; Test and Sync now are `listed` with `Vaultwarden test|sync <name>; <n> items` (refused when they fail).

**When a name is in both.** A name that fits entries of one kind only is found as before (several of them: ambiguous, exit 2). A name in both Vitrine's vault and Vaultwarden is picked by the order: the project's before every session's (Global), then Vitrine's own before Vaultwarden's. The one picked is used when it is alone at the best rank (else all are listed, ambiguous), and the answer names the others (`also`); `vitrine vault` says so on standard error, with their ids.

**Lock.** Locking the vault, for any cause (the owner, idle, sleep, the setting off, the file changed, the server stopping), drops every `bw` session and name list and runs `bw lock` for each access that had one; an answer under way is dropped. The next use after an unlock unlocks `bw` again (a second or two).

**The page.** While the vault is unlocked, a Vaultwarden part under the entries (`web/src/features/vault/vaultwarden-part.tsx`, logic in `web/src/lib/vaultwarden.ts`): each access with its server, scope, last sync (this server's; none since it started until the first) and counts; Test (logs in, unlocks, syncs, says how many items and how many with a one-time code), Sync now, Entries (its entries by name, site and user name, marked "Kept in Vaultwarden", read-only: no reveal, no edit), Remove (confirmed: `bw logout`, its folder deleted). Add Vaultwarden access asks name, server address, client id, client secret, master password and who may use it, then runs Test. `bw` missing or too old is said, with how to install or update it.

**Routes** (the page's, under `/api/vault/vaultwarden`, behind the same guard: the `vault` setting on, this board's page on this Mac, the unlock; Mac-only as `/api/vault/*`):

| Method and path | Answer |
|---|---|
| `GET /api/vault/vaultwarden` | `{ accesses, bw }`: no API key or password |
| `POST /api/vault/vaultwarden` `{ name, url, clientId, clientSecret, password, projectId? }` | 201 `{ access }` |
| `POST /api/vault/vaultwarden/:id/test`, `/sync` | `{ ok, items, withCode, failure, message, access }` |
| `DELETE /api/vault/vaultwarden/:id` | `{ ok: true }` |
| `GET /api/vault/vaultwarden/entries?access=&q=` | `{ entries }`: names only, `store: 'vaultwarden'` |

A failure of `bw` elsewhere (`vitrine vault`'s routes, the entries' route) answers `{ error, code: 'vaultwarden', failure }`: 503 `bw` missing or too old, 404 an item gone, 502 otherwise.

**What it cannot hide.** `bw list items` answers every item with its values: Vitrine parses that answer into names and drops it, but the text is in the server's memory until the garbage collector takes it. A value fetched for one use is in memory the same way. `bw`'s folder holds the account's encrypted copy and its login, protected by the master password, as the Bitwarden CLI keeps them for anyone. Any process of the owner's can read the vault's routes' answers as described in "Limits".

## What it never does

- Writes anything in the clear, logs a value, or puts one in an error or in the store (a plain CSV export is written by the browser, on the owner's second confirmation).
- Answers a value outside reveal and code, an export and an exported file opened for import (the page's routes, the master password or the file's own again), and for `vitrine vault` get and run. The commands of `vitrine vault` have no import, export or recovery key.
- Answers a remote device or another site: the page's routes answer only this board's page on this machine, those of `vitrine vault` only a command on this machine.
- Hands a session the 2FA secret itself: codes only.
- Writes to Vaultwarden, or uses the person's own `bw` login or folder.
- Lets the helper change its settings (both are `helper: never`), or `vitrine settings` change them inside a Claude Code session, as with the Scheduling settings.

## Limits

- Vitrine and every session run as the same user: while the vault is unlocked, a process set on attacking can reach what the server reaches, and can forge the headers the routes check. The vault protects against mistakes and tricks through its own paths, and against a lost disk or file.
- In particular a session can call the page's routes: it can read the terminal token (`<data>/terminals/token`) and send `Sec-Fetch-Site: same-origin` like the page. What changes or reveals something there is refused to a process below a `claude` ([sessions.md](sessions.md#what-a-session-is-refused)), its lists of names are not, and a process that left its session is not held. So the scopes of `vitrine vault` (a session's project vaults, Global alone for a shell, codes and never the 2FA secret) keep honest sessions on the intended path; they do not stop one set on getting around them.
- Who is asking rests on what the owner's processes can change: the process walk believes Claude Code's live session files, which any of them can write, and the session id a command sends is only a claim.
- Wrong master passwords wait (up to 60 s, "Unlock and lock") but are never locked out: a lockout would let any local process keep the owner out. The wait slows guessing through the routes only; guessing against the file, which any process of the owner's can read, is limited by scrypt alone.
- The disk check sees a file replaced or rewritten; a change that keeps the inode, the size and both times (within the clock's resolution) would go unseen until the seals or the next unlock catch it.
- A session's command is a use like the page's own acts, so sessions that keep using the vault keep it from locking when idle.
- `vitrine vault` sends the terminal token to `$VITRINE_URL` when that is set; the routes answer only a loopback peer, but the token goes wherever the variable points.
- Strings decrypted for one act (a revealed value, an entry's JSON) live until the garbage collector takes them; JavaScript cannot overwrite them.
- Someone who can write the file can delete a record or put back an older copy of one; the seals catch changes, not a whole older file or a removed record.
- Reveal does not ask for the master password again yet.

## Not built yet

- Masking of values in Vitrine's own views (the chat view, Activity, the search index, recordings, the terminal stream), filling a login into a browser page without the session seeing it, `askFirst` acted on, a check at the moment a session asks or reports a blocker (the instruction and the lookup, `vitrine access`, are in [access.md](access.md)).
- On the page: custom fields' editing (they show and reveal; the form leaves them as they are), "Stay unlocked for" (the setting `vaultLockMinutes` decides), asking the master password again before Reveal.
- Unlock with the Mac's login, staying unlocked across deploys.
