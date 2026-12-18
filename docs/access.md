# Access: does Vitrine have it?

Before a session stops, waits, asks the owner or reports that it is blocked because a login, a password, a 2FA or e-mail code, a token, an account, an app or a tool is missing, it runs `vitrine access "<what I need>"` and uses what it finds. It says something is missing only once that command says Vitrine does not have it, and says in its question that it looked. Here: what the command searches, what it prints, what it never prints, the states it reports, the record, and where agents are told.

Files: the command `src/cli/access.ts`, its route `src/server/access-routes.ts`, matching, ranking and the rule's wording `src/core/access.ts`, the types `AccessHit` and `AccessResponse` in `src/shared/types.ts`.

## What it searches

By the words asked, any case; filler words ("for", "my", "need") are dropped. A word of three letters or more is found inside a longer one ("stag" finds "staging"), a shorter one only whole ("ci").

| Source | Matched on | Searched by |
|---|---|---|
| The vault's entries this caller may use (Global and its project's vaults, as `vitrine vault`; a shell outside any session, Global alone) | Name, site, user name, custom fields' names | The server |
| The GitHub, GitLab and Jira logins Vitrine reads (Settings' Connections, `src/core/connection-list.ts`) | Provider, host, address, account, the projects that use it | The server |
| The skills on this machine (`src/core/skills.ts`), turned-off ones left out | Name, source, description | The server |
| Vitrine's own commands and the question tool (ask_owner) | Name, summary, help text | The command |

Not searched: the MCP servers configured in Claude Code. Vitrine does not read their settings, and the output says so, so the session checks its own tool list.

A thing fits by 3 for each word in its name, 2 in its site, host or user name, 1 in its description; a word that only names a kind ("login", "password", "2fa", "code", "token", "api") does not count in a description, and adds 1 to the things that give that kind (an entry with a 2FA secret for "code"). Words that only name kinds ("2fa code") find every thing of that kind. The best come first, at most 12; one under a third of the best score is left out.

## What it prints

For each thing found: its name and kind, what it is (an entry's site, user name and which fields it holds; a connection's account; a command's summary), where it lives (which vault, where a login comes from, a skill's source), whether this session may use it and why, and the exact commands to use it:

| Thing | Use |
|---|---|
| A vault entry | `vitrine vault run --env PASSWORD="<entry>.password" -- <command>`, the same for each custom field, `vitrine vault code "<entry>"` for 2FA |
| A connection through gh's or glab's own login | `gh auth status`, then `gh` (or `glab`) |
| A connection Vitrine holds (environment, `secrets.env`, added in Vitrine) | Not handed to sessions: `gh auth status` in case gh has its own login, else ask the owner, saying Vitrine holds it |
| A skill | The Skill tool with its name (`/name` for a command file); a skill of another project's sessions says so |
| A command or the question tool | Its first example and `vitrine help <command>` |

Nothing found: it says so, lists what it searched (each source with how many things it holds) and what it did not, and gives the next step: ask the owner with ask_owner (else `vitrine question`), saying what is needed and that `vitrine access` found nothing.

`--json` prints the same as data: `{ words, found, hits, vault: { state, message }, searched, notSearched, server, next }`.

Exit status: 0 something found, 1 nothing, 2 bad use (no words), 3 no answer from the server (not running, or it refused); the commands and the question tool are still searched and shown then.

## What it never prints

A password, a 2FA secret or code, a custom field's value, a note or a token. Entries are read as their summaries (`listEntries`), connections as their views (`connectionView`), which hold none. An entry's user name and site are shown, as `vitrine vault find` shows them.

## States

| State | What it says |
|---|---|
| The vault off | It holds nothing for sessions; the owner can turn it on in Settings, Vault |
| Locked | Its entries could not be searched; the owner unlocks it on the Vault page. The Inbox gets the notification the vault's commands raise (kind `vault`, key `vault:locked`). The other sources are still searched and shown |
| Not set up | It holds nothing yet; the owner sets it up on the Vault page |
| Unreadable | The vault's own fixed refusal text |
| The server not reached | Said in a line; exit 3 |

With nothing found and the vault not searched, the headline says nothing was found outside the vault, never a plain "nothing".

## The route

`GET /api/access?q=<words>&commands=<n>` on the terminals bridge, with its checks (a loopback peer or the board token, the terminal token), and on top of them a command on this machine only, as the routes of `vitrine vault`: a loopback peer, no proxy header, no `Origin` and no `Sec-Fetch-*` header (403 `{ code: 'refused' }`). The caller is found the same way: by its process, else the session id it sends (`X-Vitrine-Session`), else a shell outside any session. No words: 400. `commands` is how many of Vitrine's own commands the command found, for the record. It answers `AccessResponse`: the caller, the hits of its sources, the vault's state and message, what was and was not searched. It works with the `vault` setting off (the vault's own routes refuse then).

## The record

Every search is one line of the vault's record (`vault_uses`, act `access`, outcome `ok`), shown on the Vault page's Uses and the Data page: who, when, and in its detail the words (at most 100 characters), how many things were found by source, or "nothing found", the vault's state and how the caller was found. Never a value. The owner sees there what sessions looked for and did not find.

## Where agents are told

| Where | How |
|---|---|
| `instructions.md` (the block installed into every Claude Code session) | The first rule, in bold: run `vitrine access` before saying something is missing, say you looked, and pass the rule on in every brief for a subagent; the vault's own line is folded into it |
| The `vitrine-ask` skill | Before asking for a login or a tool, run `vitrine access` |
| The master agent's and the helper's system prompts | `ACCESS_RULE`, with what to do with it: put it in any prompt written for a session, check a session ran it before saying it lacks something |
| A routine's session | Its prompt, then `ACCESS_RULE` (`routineSessionPrompt`, `src/core/routines.ts`) |
| The allow rule | `Bash(vitrine access *)` in `ALLOW_RULES`: no permission prompt |

`ACCESS_RULE` (`src/core/access.ts`) is the one sentence wherever code builds a prompt; `tests/access-rule.test.ts` checks each prompt holds it.
