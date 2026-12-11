# Data and sync

Most of what the board shows is read from somewhere else: Claude Code's own files, git, and the pull request and ticket providers. The store keeps what only Vitrine knows (published items, work records, the owner's choices) and a mirror of the rest that can be rebuilt.

## Claude Code's files

| Source | Read by | Into |
|---|---|---|
| Live session files, `<claude dir>/sessions/*.json` (name, folder, status, pid) | `src/core/sessions.ts` | `sessions`. The server watches the folder, waits until it is quiet for 250 ms, and sweeps every 15 s for processes that died |
| Transcripts, `<claude dir>/projects/<encoded folder>/<session>.jsonl`, with subagents' transcripts beside them | `src/core/indexer.ts`, `transcript.ts`, `extract.ts`, `activity.ts` | The `activity*` tables |
| Claude Code's task folders, `<claude dir>/tasks/` | `src/core/plan.ts` | Nothing; a fallback for a running session whose transcript shows no task list |
| Skills: `<claude dir>/skills/`, `commands/`, `plugins/installed_plugins.json` and the installs it names, each project checkout's `.claude/skills/` and `.claude/commands/`, the managed settings' folder | `src/core/skills.ts` | Nothing; read on each request of the Skills page ([skills.md](skills.md)) |
| Transcripts' tails | `src/core/replies.ts` | Nothing; a hosted session's latest replies, read as asked, for copying (`docs/sessions.md`) |
| Transcripts' tails and the subagents' beside them, with their `agent-<id>.meta.json` | `src/core/calls.ts` | Nothing; a session's tool calls as they happen, read as a page asks, for the Activity panel, the now line and the browser mark (`docs/sessions.md`, "Activity") |
| Transcripts' unread ends | `src/core/cache.ts` | Nothing; a working session's prompt cache brought up to date between the indexer's reads (below) |
| Transcripts' unread ends, the session's and its subagents' | `src/core/usage-tail.ts` | Nothing; what a working session spent since the indexer's last read, for its page and the heavy-use check ([usage.md](usage.md)) |
| Transcripts' heads and tails, and the prompt history `<claude dir>/history.jsonl` | `src/core/resumable.ts`, `resume-search.ts` | Nothing in the store; the New session dialog's Resume list, every session `claude --resume` finds, kept in memory per file until it changes, and its search documents in `search.db` (`docs/sessions.md`) |

`<claude dir>` is `CLAUDE_CONFIG_DIR`, by default `~/.claude`. The transcript format is undocumented and changes between Claude Code versions. `transcript.ts` reads every field through tolerant accessors, drops what it does not expect, and its header records what the format looked like when it was written. `vitrine sync` reads the live files once; `vitrine import-history --days N` adds past sessions from their transcripts.

## The indexer

- Each transcript has a cursor in `transcripts`: bytes read, the file's size and first bytes when last seen, and what the extractor carries from one read to the next. A step reads one file from its cursor for a bounded number of bytes or milliseconds, always finishing the line it is in, and stores the result with the new cursor in one transaction. Nothing is read twice. A file that shrank or whose first bytes changed is read again from the start.
- Steps run one at a time with pauses between them, and only when a session's page asks for its activity, for live sessions while a browser is connected, and for a slow backfill of recent sessions while a browser is connected. With no browser and no page asking it does nothing.
- `extract.ts` is pure: it turns transcript lines into a delta (prompts, last message, files changed, commits, pull requests, test runs, a timeline, reports, the task list, decisions, usage, working time, the skills and slash commands used). `activity.ts` stores the delta.
- `PARSER_VERSION` in `src/core/activity.ts` is bumped whenever extraction changes; activity stored by an older version is read again. The usage history goes and is read again with it only while the session's transcript exists; a session whose transcript is gone keeps it.
- Each piece read also adds what the transcript spent to the usage history (`src/core/history.ts`: `usage_history`, `usage_agents`, `usage_daily`), in the same transaction. What is kept and how it is priced: [usage.md](usage.md).
- What it stored is reported by session, so open pages reload only the sessions that changed.

## A session's prompt cache

While a session's prompt cache lives, its next prompt reads the context cheaply; once it has expired, the next prompt pays for all of it again. `src/core/cache.ts` works out, per session, when the cache expires and how much it holds, so the pages can say which sessions to get back to first (`Session.cache` and `HostedSession.cache`, a `CacheStatus` with absolute times; the pages count down on their own clock).

What the API and Claude Code document: an entry lives five minutes, or an hour when written with the one-hour lifetime; every request that reads it refreshes it at no cost with the lifetime it was written with, counted from the start of the request. Claude Code asks for an hour for the main conversation on a subscription within its plan, five minutes once it draws on usage credits, with an API key or a cloud provider, and for subagents, compaction and other side requests everywhere, unless settings (`promptCacheTtl`, `FORCE_PROMPT_CACHING_5M`, ...) say otherwise. A subagent's requests build a cache of their own. Compaction replaces the conversation; `/clear` starts a new session with nothing cached.

How it is derived from a transcript (`CacheTracker`):

- **Which requests count.** The replies of the main conversation: assistant lines of the session's own transcript that are not a subagent's (`isSidechain`), from a real model (not `<synthetic>`), whose usage read or wrote the cache. A reply's lines share its message id and are counted once. Subagents' transcripts are never followed.
- **When it was refreshed.** The start of the last such request: the time of the `api-request` line its reply names (`requestRef`), else the reply's first line. The indexer reads only the head of an `api-request` line for this (`requestHead` in `transcript.ts`).
- **The lifetime, and how it was found** (`lifetimeFrom`): `written` when the reply's `usage.cache_creation` says which lifetime its writes used (five minutes when both, since that entry comes last); `requested` from `promptCacheRequested` when the writes do not say; `carried` for a request that only read, which refreshes the entry with the lifetime of the last write; `default`, five minutes, when nothing says.
- **What it holds.** The last request's cache reads plus writes: what the next prompt pays for again once it has expired.
- **Compaction.** A `compact_boundary` after the last request ends the cache there (`compacted`, `lifetimeMs` 0), holding the context's new size (`compactMetadata.postTokens`); the next request starts a new one.

The indexer stores the newest mark in `activity` (`cache_at`, `cache_lifetime`, `cache_from`, `cache_tokens`; migration step 15, user_version 16) and carries what the next read needs in the transcript's state. `sessionCaches(db, ids, fresh)` answers for a list in one query; for the sessions in `fresh` (those that run, here or elsewhere, or ran in the last two hours) it stats the transcript and, when it grew past what the indexer read, reads only the bytes written since its last call, at most the last 4 MB. A transcript the indexer read before caches were followed has no mark: while it changed in the last two hours its end is read once. Nothing re-reads a whole transcript on a list request.

What Vitrine cannot know: a cache the provider evicted before its time; a lifetime changed since the last request (a plan running into usage credits, a setting changed); requests the transcript does not record (the compaction's own summary request, helpers); the clock difference between this machine and the provider. A transcript not read since the change and untouched for two hours shows no mark until the session runs again.

## The work model

| Table | Comes from | Code |
|---|---|---|
| `projects`, `project_roots` | The git repository around a session's folder: its checkout, worktree and `origin` remote. Matched to a stored project by folder first, by remote second, created otherwise. A folder in a temporary directory belongs to no project | `src/core/projects.ts` |
| `work_items` (tickets) and `pull_requests` | What sessions name: their folder and branch, ticket, pull request URL, the links they publish and the references in their transcripts | `src/core/work.ts`, parsing in `forge.ts` (GitHub, GitLab, Jira, Linear) |
| `session_work_items`, `session_pull_requests`, `work_item_pull_requests` | The same, plus the provider sync (issues a pull request closes, keys its title or branch names). Each link records its source | `src/core/work.ts`, `sync.ts` |
| `projects.issue_key_prefix` | Inferred once a project has at least two sessions naming both `KEY-N` and issue #N of its repository, for a prefix no Jira or Linear URL ever claimed; or set with `vitrine issue-keys`, which inference never undoes | `src/core/issue-keys.ts` |

`browse.ts` reads the work model back for the API and `refs.ts` shapes the small references cards carry. The tables are one person's work, so membership is worked out in code from a few plain queries.

Work records (`goal`, `criterion`, `decision`, `verification`, `untracked`, `question`, `action`, `human`) are what agents and the owner record about a session; `src/core/records.ts` checks and stores them, with each kind's own fields as JSON in `data`. Task types and the records each type expects are defined once in `src/core/task-types.ts`. The classifier (`src/core/classify.ts`) runs one `claude -p` call and never overrides a type the agent or the owner set.

### Versions, action items and expiry

- **Versions.** Every create, and every update that changes a record's text, state or fields, also writes the record as it now is to `work_record_versions` (`n` = 1, 2..., when, who: owner, agent, classifier or system, and the session whose agent wrote it). Evidence alone makes no version. `GET /api/records/:id/versions` reads them back as whole records; the To do page shows what each changed. Records older than versions got one version, as they stood.
- **Action items** (`kind = 'action'`, short name `a1`) are what a session needs the owner to do outside the conversation: `text` is the title, and `data` holds the kind (`manual`, `comment`, `message`, `review`, `provide`), where, to whom, the draft (kept byte for byte) and why. States: open, done, dropped, expired; `closed_by` says who closed it (also for every other kind). `work_records.key` is the session's handle: `upsertAction` in `src/core/todo.ts` looks the key up in the session, then in the sessions whose own ticket is the same, and updates that item (opening it again when closed) instead of adding one.
- **Expiry.** Open action items and open questions not changed for `todoExpiryDays` (a setting, default 30) move to `expired`, written by `system`. Closed action items and expired questions are deleted `trashRetentionDays` after they closed; answered or dropped questions stay on their session's card. Decisions, checks, what the owner did and changes outside version control are records of fact and never expire: an untracked change still in place stays until it is undone or captured. A session's waiting state and Claude Code's own pending prompts are read from Claude Code, not stored, so nothing of theirs piles up. `sweepTodo` runs when the server starts and every hour, and with `vitrine action sweep`.
- **What the session is told.** The prompt hook tells a session once about each change the owner made to its items (one claim file per version under `hooks/<session>/`) and once per item that expires within three days, and, at most once a day (the `told-old` state file holds when), how many of its open items nobody changed for `todoRemindAfterDays` (a setting, default 3, 0 never) with `vitrine action list` to list them, so the session closes or updates its own; session start lists its open items nobody changed for a week. The reminder costs the hook one read of the session's open items and that file.
- **Answers** (`src/core/answers.ts`). A question may offer answers (`options`, `vitrine question --option`). The owner's answer from Vitrine closes it as `answered` with `answer` in their words and `delivery` in `data`: `via` (`now`: typed into its hosted session as a prompt; `next`: added to the owner's next prompt to the session), `state` (`waiting`, `sending`, `sent`, `delivered`), when, and the last failed send with its reason. Every step is a version; no column was added. Sending now keeps the answer first (`sending`), then the daemon's prompt call types it (`sent`); a send that fails waits for the next prompt with `failed` set. The prompt hook (`takeForPrompt`) adds what waits for its session to the prompt, once, in one transaction, and marks `delivered` both those and an answer sent now whose prompt it sees (it starts `Vitrine: the owner answers your question q1 (record <id>)`); an answer `sending` for over 5 minutes counts as cut off and waits. Owner changes on questions with a delivery are not told a second way. One that waits can be edited, sent now or withdrawn (the question opens again, and its reopening is not told).

### How a check was confirmed

- **Fields.** A check's own fields are in `data`, all optional beyond its method and result: `command`, `at` (a URL, path or host), `steps` (at most 20, in order), `expect`, `checkYourself` (what the owner can do in a minute), `na` (why a usual field does not apply), `meets` (the ids of the criteria `--meets` ticked). A criterion may have `doneWhen` and `na`. No column changed; a record written before these fields reads with none of them.
- **Label.** `src/core/records.ts` (`labelOf`) derives one word from the method, sent as `label`: `ran` (test, command, other), `seen` (browser, screen), `read` (code), `not-checked`. The web app derives the same when an older server sends none.
- **Not verified.** `notVerified: true` with `why` is stored with state `blocked`, never another: a build that does not know the field shows it blocked, never passed. It reproduces nothing for a bugfix's card and counts as no passing check.
- **Hints.** `src/core/checks.ts` lists at most three suggestions for `vitrine card` and `vitrine ls` (`Card.hints`): a visible change in a feature or bugfix (a page, component or style edited, per `activity_files`, or a Seen check) with no capture, steps or check-it-yourself line; a bugfix with no passing check that repeats a failing one (the same command, else place, else words); a criterion met with no passing check meeting it, no owner's check and no `na`; work reported done (a summary, a goal met or a check-it-yourself line) on read-only checks in a feature, bugfix, refactor or ops session. An `na` on any check silences the session's hints; on a criterion, its own. They are computed, never stored.
- **Since.** The `checksSince` setting (a migration writes it the first time a store runs this code; `INSERT OR IGNORE`, so never moved) marks when checks began to say how. Sessions that started earlier get no hints, no reminders and no board state.
- **The owner's word.** "Looks right" and "Not right: <note>" on the session page are human records the owner writes (`checked`, `rejected`), relating to the newest passing check. A board card's `checks` (`CheckBrief`) is the owner's newest word while no passing check is newer, else `verified` (a passing Ran or Seen check) or `read`; `waiting` is set for a verified or read session that is not working and was reported done. The prompt hook tells the session once about each (claim `v-<id>`).
- **Reminders.** Once each per session: on stderr after `vitrine summary` (claim `told-summary`), after a pull request is opened (`told-pr`) and at session start (`told-start`), each only when the card has hints (or, after a pull request, no check at all).

## Providers

`src/core/sync.ts` fills in what the work model knows only by address: a pull request's title, state, CI, review and branches; a ticket's title, state and type.

- Only what is due is asked: open pull requests and unfinished tickets of sessions active in the last three days every five minutes, the rest once a day; a record whose read failed waits longer each time (`syncError` says why). GitHub goes through GraphQL in batches of 25, GitLab through REST v4, Jira Cloud through one JQL search per 50 keys. Conditional requests are used where the API has ETags, and a host whose rate limit is nearly spent is left alone until it resets.
- In the background it runs only while a browser is connected; `vitrine sync --providers` (`--all` for every record) runs it once. `VITRINE_PROVIDER_SYNC=off` stops the background runs.
- `src/core/providers/http.ts` is the one door to the providers. It has `get` and `graphql` and nothing that writes: Vitrine never writes to a provider.
- Logins (`src/core/providers/credentials.ts`): Vitrine's own secrets first (the environment, then `<data>/secrets.env`, read by `src/core/secrets.ts` at each use), then the `gh` and `glab` logins, which `VITRINE_TOKEN_HELPERS=off` turns off. A token is only ever sent to its own host and is never printed, logged or stored in the database.
- Tests: `tests/providers.test.ts` answers with fakes shaped like each API's real answers, `tests/sync.test.ts` runs the sync over a real store with those fakes, `tests/issue-keys.test.ts` covers the prefixes. Nothing reaches the network.

## Stored and derived

| Kind | Where | Lost when deleted? |
|---|---|---|
| Only in Vitrine | `items` and `files/` (with `objects`), `work_records` with their evidence and versions, the owner's state on sessions (pin, last viewed, cover, task type), item order and trash, `settings`, `hosted_sessions`, the Inbox's `notifications` ([inbox.md](inbox.md)), an issue key prefix set by hand, the usage history once its transcripts are gone (`usage_history`, `usage_agents`, `usage_daily`, `usage_flags`; [usage.md](usage.md)) | Yes: back these up |
| Mirrored, rebuilt from the sources | `sessions` (live files and transcripts), the `activity*` tables (transcripts; `activity_skills` holds the skills each session used, `activity`'s `cache_*` columns its prompt cache), projects and their roots (git on disk), work items, pull requests and their links (what sessions name), provider fields (the providers), thumbnails and posters (`vitrine reindex`) | No, while the sources exist |
| Cache | `search.db`, with the Resume list's documents (kind `resume`) beside the board's | No: rebuilt on the next search |
| Computed per request, never stored | Diffs (`diff.ts`, from git, read-only), the plan, decisions and what a session waits on, reports, usage roll-ups and their cost at list price, the day view, the hosted sessions' board facts, the Skills page (`skills.ts`, read from the skill folders) | Nothing to lose |

`vitrine backup` writes one archive with a consistent copy of the database (`VACUUM INTO`, which never blocks writers) and every stored file; `vitrine restore` puts one back into an empty store, or with `--force` keeps what it replaces in `before-restore-<time>/`, and migrates an older archive.

The Data page reads the store through `src/core/data.ts` and `data-sqlite.ts`. Free SQL there is held to one SELECT, WITH or EXPLAIN statement, run read-only in a child process (`vitrine sql --json`) that is stopped at the time limit. No value in the database is a secret; a column named like one would be masked, and `tests/data.test.ts` fails when one appears.
