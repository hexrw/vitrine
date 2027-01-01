# Access: does Vitrine have it?

Before a session says that a login, a code, a token or a tool is missing, it looks in Vitrine. How to, step by step, and what to do when it does not work: [What a session can find with vitrine access](../guide/vault/vitrine-access.md).

## How it works

Before a session stops, waits, asks the owner or reports that it is blocked because a login, a password, a 2FA or e-mail code, a token, an account, an app or a tool is missing, it runs `vitrine access "<what I need>"` and uses what it finds. It says something is missing only once that command says Vitrine does not have it, and says in its question that it looked. Here: what the command searches, what it prints, what it never prints, the states it reports, the record, and where agents are told.

Files: the command `src/cli/access.ts`, its route `src/server/access-routes.ts`, matching, ranking and the rule's wording `src/core/access.ts`, the types `AccessHit` and `AccessResponse` in `src/shared/types.ts`.

## What it searches

By the words asked, any case; filler words ("for", "my", "need", "nothing", "like", "where", "missing", "help" and the rest of `STOP` in `src/core/access.ts`) are dropped. A word asked is found in a thing as a whole word or its plural ("logins" finds "login", "screenshot" finds "screenshots"), or when a word of the thing of four letters or more begins it ("admin" for "administrator"). Never inside another word, and never the other way round: "like" finds neither "unlike" nor "likely", "deploy" not "redeploy" nor "deploying". A plural is a final "s" dropped, except after "ss", "us" or "is" ("access", "status"), and "ies" read as "y" ("entries", "entry").

| Source | Matched on | Searched by |
|---|---|---|
| The vault's entries this caller may use (Global and its project's vaults, as `vitrine vault`; a shell outside any session, Global alone) | Name, site, user name, custom fields' names | The server |
| The entries of the Vaultwarden accesses this caller may use (the every-session ones and its project's, as `vitrine vault`; a shell, the every-session ones alone; [vault.md](vault.md), "Vaultwarden") | Name, address, user name, custom fields' names, from the access's name list (a few minutes old at most); never a value | The server, through `bw` |
| The mailboxes this caller may read, while the `mailboxes` setting is on ([mail.md](mail.md)) | Name, address, mail server; any ask for mail, a code or a link, whoever sent it | The server |
| The GitHub, GitLab and Jira logins Vitrine reads (Settings' Connections, `src/core/connection-list.ts`) | Provider, host, address, account, the projects that use it | The server |
| The apps the owner connected through Composio, while the `composio` setting is on and a key is kept ([composio.md](composio.md), "Finding an app") | App name, toolkit, alias, account label | The server, from the store; the tool names from the relay's listing, asked again only when stale and an app this session may use matches |
| The skills on this machine (`src/core/skills.ts`), turned-off ones left out | Name, source, description | The server |
| Vitrine's own commands and the question tool (ask_owner) | Name and one-line summary | The command |

Not searched: the MCP servers configured in Claude Code. Vitrine does not read their settings, and the output says so, so the session checks its own tool list.

A thing is found when it holds every word asked. A word that only names a kind ("login", "password", "2fa", "code", "token", "api") is held by a thing that gives that kind without being written in it (an entry with a 2FA secret holds "code"), and does not count in a description. A word of mail ("mail", "e-mail", "inbox", "link", "reset", "confirmation", "verify"; `HINTS.mail`) is held by a mailbox the same way, and is a word as well, found in a description too. Asked for mail, a login word is what the mail is for ("the sign-in link", "a password reset"), held by a mailbox. Asked for mail or a code, a mailbox holds every word that names no kind as its sender's (scored as a site), so "e-mail code for billing" finds every mailbox in reach, and a code ask finds both an entry with a 2FA secret and a mailbox; the output then says which is which (a line, `which` in `--json`): the entry makes the code from its authenticator secret, the mailbox reads the one a site sent. Mailbox entries are found only as mailboxes, never as logins: their password is Vitrine's reader's alone. So "2fa code for billing" finds the entry Billing with a 2FA secret, and "staging admin login" the entry staging admin, not every command whose summary says "admin". When no thing holds every word, the things holding at least half of them, rounded up, among them one word that does not merely name a kind, are shown under a line saying they are partial matches; one word is all or nothing. A fit scores 3 for each word in its name, 2 in its site, host or user name, 1 in its description, and 1 for each kind asked that it gives. The best come first, at most 12; one under a third of the best score is left out; when a vault entry or a connection fits, commands and skills take at most 5 of the places.

## What it prints

For each thing found: its name and kind, what it is (an entry's site, user name and which fields it holds; a connection's account; a command's summary), where it lives (which vault, where a login comes from, a skill's source), whether this session may use it and why, and the exact commands to use it:

| Thing | Use |
|---|---|
| A mailbox | `vitrine mail code --from <site>`, `vitrine mail link --from <site>`, `vitrine mail list`, `vitrine mail read <uid>`, each with `--box "<name>"` when several are in reach |
| A vault entry | `vitrine vault run --env PASSWORD="<entry>.password" -- <command>`, the same for each custom field, `vitrine vault code "<entry>"` for 2FA |
| A connection through gh's or glab's own login | `gh auth status`, then `gh` (or `glab`) |
| A connection Vitrine holds (environment, `secrets.env`, added in Vitrine) | Not handed to sessions: `gh auth status` in case gh has its own login, else ask the owner, saying Vitrine holds it |
| A skill | The Skill tool with its name (`/name` for a command file); a skill of another project's sessions says so |
| A command or the question tool | Its first example and `vitrine help <command>` |

Partial matches are introduced as such: "No one thing holds every word of "...". Partial matches: N things holding at least half of them:".

Nothing found: it says so, lists what it searched (each source with how many things it holds) and what it did not, and gives the next step: ask the owner with ask_owner (else `vitrine question`), saying what is needed and that `vitrine access` found nothing.

`--json` prints the same as data: `{ words, found, hits, partial, vault: { state, message }, searched, notSearched, server, next }`; a partial hit has `partial: true`.

Exit status: 0 something found (partial matches too), 1 nothing, 2 bad use (no words), 3 no answer from the server (not running, or it refused); the commands and the question tool are still searched and shown then.

## What it never prints

A password, a 2FA secret or code, a custom field's value, a note or a token. Entries are read as their summaries (`listEntries`), connections as their views (`connectionView`), which hold none. A Vaultwarden entry is read from its access's name list, which holds none either; its hit says where it is kept (`Vaultwarden (<access>)`) and is used with the same `vitrine vault` commands. An access that cannot be read now (the server down, `bw` missing) is said in a "Not searched" line, and the rest is searched as usual. An entry's user name and site are shown, as `vitrine vault find` shows them.

## States

| State | What it says |
|---|---|
| The vault off | It holds nothing for sessions; the owner can turn it on in Settings, Vault |
| Mailboxes, to an ask for mail or a code | The setting off: "Reading mailboxes is off, so none was searched: the owner turns it on in Settings, Vault (Mailboxes)."; the vault not searched: "Mailboxes live in the vault, so none was searched either."; none in reach: how the owner adds one. A note and a "Not searched" line; `mail: { state, message }` in `--json`. To any other ask nothing is said of them |
| Locked | Its entries could not be searched; the owner unlocks it on the Vault page. The Inbox gets the notification the vault's commands raise (kind `vault`, key `vault:locked`). The other sources are still searched and shown |
| Not set up | It holds nothing yet; the owner sets it up on the Vault page |
| Unreadable | The vault's own fixed refusal text |
| The server not reached | Said in a line; exit 3 |

With nothing found and the vault not searched, the headline says nothing was found outside the vault, never a plain "nothing".

## The route

`GET /api/access?q=<words>&commands=<n>&partial=<n>&from=<question|action>` on the terminals bridge, with its checks (a loopback peer or the board token, the terminal token), and on top of them a command on this machine only, as the routes of `vitrine vault`: a loopback peer, no proxy header, no `Origin` and no `Sec-Fetch-*` header (403 `{ code: 'refused' }`). The caller is found the same way: by its process, else the session id it sends (`X-Vitrine-Session`), else a shell outside any session. No words: 400. `commands` and `partial` are how many of Vitrine's own commands the command found holding every word and part of them, for the record; `from` is set when Vitrine looks as a session asks the owner (below). Each hit says `partial: true` when it holds only part of the words. It answers `AccessResponse`: the caller, the hits of its sources, the vault's state and message, what was and was not searched. It works with the `vault` setting off (the vault's own routes refuse then).

## The record

Every search is one line of the vault's record (`vault_uses`, act `access`, outcome `ok`), shown on the Vault page's Uses and the Data page: who, when, and in its detail the words (at most 100 characters), how many things were found by source (`N found (vault …)`, with `mailboxes N` after the vault and `apps N` after the connections while they were searched, or `N partial matches (vault …)` when none holds every word), or "nothing found", the vault's state and how the caller was found. Never a value. The owner sees there what sessions looked for and did not find.

## When a session asks

The rule is not left to the agent alone. When a session asks the owner (`vitrine question`, the `ask_owner` tool, or a new `vitrine action --kind provide` item) and the text reads like a missing login or tool, Vitrine runs this search for that session first (`src/cli/ask-check.ts`, the rules in `src/core/access-ask.ts`).

- Reads like: a word naming a login, password, code, token, account, app or tool (the kind words above without the loose ones such as "user", "code", "key"; "access", "permission", "credentials", "invite", "tool", "app"; pairs such as "api key", "sign in", "e-mail code"), with in the same sentence a word before it that needs, lacks or asks for it ("need", "have", "give", "share", "can't", "what is") or one after it that says it fails ("expired", "denied"). "Install" and a code of a kind ("the 2FA code") read so alone; a provide action item needs only the word. A question that is a decision never reads so, whatever words it holds: it offers options (`--option`, the tool's options), or it begins by asking leave or a choice ("may I", "should I", "shall I", "can I go ahead", "do you want", "would you like", "which", "would you prefer", "is it ok"), unless it asks to be given something ("May I have the staging password?"). One stating a lack stays an ask, question mark or not ("Do you have the staging password?", "Where can I find the API key?"). Any other ask is not searched.
- Reads like mail (`readsLikeMail`): a code of a kind that may come by e-mail ("the e-mail code", "the verification code", alone, as a code of a kind reads); asked for ("need", "send me", not the session's own "should I send") or said not to have come ("expired", "has not arrived"), a link or a mail of such a kind ("the sign-in link", "the reset link", "the confirmation e-mail"), a code or a link in a sentence naming mail ("I need the code from the e-mail") or a password reset ("I need a password reset"). A provide action item needs only the words. A code of a kind that may come either way reads as both a login and mail.
- The search is this one, with the same reach, recorded as `access from a question "…"` (or `from an action item`) with the words searched (up to 200 characters). The ways of asking themselves (ask_owner, `vitrine question`, `vitrine action`, the vitrine-ask skill) are left out of its hits.
- What turns an ask back: an ask is a sentence, so it is not asked to hold every word of one thing; it is asked whether it names a thing of the kind it lacks. A mailbox the search found turns back an ask that reads like mail, whoever sent the mail: "Can you send me the sign-in link for the staging site?" is turned back with the mailbox and `vitrine mail link --from <site>`; it never turns back a login or a tool ask, and an entry or a connection is not asked to give mail. A vault entry or a connection turns back a login ask that names it (every word of its own name, a connection's being its service such as "Jira", or its site's main label: "github" for `github.com`, "example" and "jira" for `example.atlassian.net`) and gives each kind asked (a token, a login, a code with a 2FA secret), so "I need a GitHub token to open the pull request" is turned back by GitHub github.com; a command, a skill or the question tool turns back a tool ask that names it, or whose name and summary hold all it asks for once the frame of asking ("I need", "a tool", "install") and its purpose (what follows "to", "so that" once something is asked) are cut, as "I need a tool to take a screenshot" by `vitrine shot`. A one-word name of three letters or fewer never names alone, a thing that holds every word turns it back as before, and when more than three do, the best three are shown with how many more. An ask reads like a missing tool when it says installing or names a tool or an app, and like a missing login for every other word naming one ("token", "password", "access", "the 2FA code"); it may read as both.
- Things that turn it back: the first ask is not recorded. The session reads "Not asked yet: Vitrine has N things that may cover "…". Use them:", the things that turn it back (at most three, then "And N more that may cover it.") with their commands, and "If none of them is what you need, ask again and say so: the question then goes to the owner, with a line naming what Vitrine found." (`vitrine question` and `vitrine action` exit 4.)
- Asked again: an ask by the same session within 30 minutes that shares at least three quarters of the shorter one's words (and at least two) with an earlier turned-back ask goes through, so a session may add why the things found do not fit. Its detail (an action item's why) gains "Vitrine found N things that might cover this; the session says they do not: <names>", names only. It never blocks twice.
- `--looked` (`looked: true` on the tool): when the record holds a `vitrine access` by this session in the last 30 minutes, the first ask goes through the same way; without one, it is turned back, saying so.
- Only other things found (partial matches the ask does not name, or a match that does not give what is asked): recorded at once, its detail gaining "Vitrine found N things that might be related: <names>", names only; the session reads the same line, so it can still use them.
- Nothing found: recorded, its detail gaining "Vitrine was searched: nothing matches.", or, when a part the ask concerns was not searched, "Nothing matches in what Vitrine searched." and what was not searched and why (below).
- A Composio app this session may use turns back an ask of any kind that names it (its name, alias or toolkit) or holds every word of it, and comes first among what is shown: "I need access to Gmail" is turned back with the Gmail app and its tool names. One connected for other projects only never turns an ask back. With `composio` off or no key kept, an ask about an app (an app's name, "app", "composio") tells the owner "Composio is off: its apps were not searched." ("has no key" without one); the session hears nothing of it.
- The vault's state decides only what is said of it, never whether the check runs: connections, skills, commands and the question tool are searched and decide as above whatever it is. Off: nothing is said of the vault to the session; the owner's line, when the ask goes through, ends "The vault is off: it was not searched." Locked (or unreadable): one line, "The vault is locked: it was not searched." ("could not be read" for unreadable), in the session's answer and, when the ask goes through, after the line above in its detail. An ask for mail tells the owner of the mailboxes too: "Reading mailboxes is off: they were not searched." with the `mailboxes` setting off, "Mailboxes live in the vault, so none was searched either." with the vault not searched. The owner hears only of a part the ask concerns: the vault to an ask for a login or mail, the mailboxes to an ask for mail; a token ask says nothing of mailboxes, a tool ask nothing of the vault (`askNotSearched`). Not set up: the session is told as `vitrine access` tells it. The server not reached: told, recorded as before.

## Where agents are told

| Where | How |
|---|---|
| `instructions.md` and the three shorter texts (what every Claude Code session is told when it starts: [architecture.md](architecture.md#what-a-session-is-told)) | The first rule, in bold: run `vitrine access` before saying something is missing, and say you looked; the vault's own line is folded into it. The short form opens with the same rule, whatever is on; the pointer for a session started elsewhere and the two sentences for a subagent are mostly this rule, so nobody has to pass it on |
| The `vitrine-ask` skill | Before asking for a login or a tool, run `vitrine access` |
| The master agent's and the helper's system prompts | `ACCESS_RULE`, with what to do with it: put it in any prompt written for a session, check a session ran it before saying it lacks something |
| A routine's session | Its prompt, then `ACCESS_RULE` (`routineSessionPrompt`, `src/core/routines.ts`) |
| The allow rule | `Bash(vitrine access *)` in `ALLOW_RULES`: no permission prompt |
| Mailboxes | While the `mailboxes` setting is on: a sentence of `instructions.md` and the allow rule `Bash(vitrine mail *)` ([mail.md](mail.md), "How sessions learn of them") |

`ACCESS_RULE` (`src/core/access.ts`) is the one sentence wherever code builds a prompt; `tests/access-rule.test.ts` checks each prompt holds it.
