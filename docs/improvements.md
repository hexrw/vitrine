# Improvements

A suggestion is something a session thinks future sessions should be told: mostly a change to the global or a project's instructions, sometimes a skill, a setting or a hook. Sessions file them; the owner (and later a reviewer) decides what becomes of them. Most sessions should suggest nothing: a suggestion is for what a different session, on different work, would get wrong in the same way.

## The command

```sh
vitrine suggest "<the change, as it should read in the target>" --what "<what went wrong>" \
  --target global|project|rules:<glob>|skill:<name>|section:<title>|setting:<key>|hook|permission|memory|vitrine \
  [--why "<why another session would hit it too>"] [--from owner|failure|denial|repeat|cost]... \
  [--cmd "<the failing command>"] [--replaces "<the existing rule, quoted exactly>"]
vitrine suggest list [--all] [--json]       # this session's (every session's with --all)
vitrine suggest edit <id> ["<new change>"] [--what ...]   # while new
vitrine suggest withdraw <id>               # while waiting (new or parked)
```

`--list`, `--edit ID` and `--withdraw ID` do the same. `--from` repeats or takes a comma list. A session (`$CLAUDE_CODE_SESSION_ID`) sees and changes only its own; the owner, outside a session, sees all and is not capped. A `vitrine batch` manifest takes `"suggest"`: one object or a list with `change`, `what`, `target` and optionally `why`, `from`, `cmd`, `replaces`. It is checked with the rest of the manifest before anything is published, and with it `"items"` may be left out. Exit status: 0 done, 2 refused by a cap or because improvements are off, 1 anything else (a batch keeps its own 2 for a wrong manifest). `vitrine card` lists the session's suggestions with their states, one line each under "suggested", before its view and missing lines.

What a session is told: one line in `instructions.md`, only while `improvements` is on (when to suggest: once the task is done, for what would trip every future session), and in the `vitrine-records` skill the quality bar with an example, the exact words as they should read, and never for its own follow-ups or one project's facts. `vitrine hooks install` adds `Bash(vitrine suggest *)` to `permissions.allow` beside the compact, wake and remind rules, so a session in Manual or accept-edits mode files one without a prompt; `vitrine doctor` expects it.

## Caps and checks (no model)

| Check | Rule |
|---|---|
| Lengths | The change 400 characters, `--what` 200, `--why` 200, `--cmd` 400, `--replaces` 1,000, a target's scope 200 |
| Per session | 2; the third is refused with "edit one instead". A withdrawn one frees its place |
| Per day | 30 across all sessions, counted from local midnight, withdrawn ones included. The owner and Vitrine are not counted |
| Duplicate | The same target, scope and change (case, spacing and closing punctuation ignored) as an open suggestion: refused when the same session filed it, kept with `duplicate_of` naming the first when another session did. Withdrawn, rejected, expired and merged ones are not originals |
| Suspicious | A link, a pipe into a shell, an encoded blob or wording that overrides instructions, in the change, `--what` or `--why`: stored, with the reasons in `suspicious` for the reviewer and the owner |

## What is stored

The `suggestions` table (migration 35, `src/core/suggestions.ts`): the words given (target, scope, change, what, why, origins, command, replaced rule) and what is recorded without asking: the session, its hosted session, project, folder, branch, model and time, and the transcript position: the uuid of the last prompt the owner typed for `--from owner`, of the last failed tool result for `--from failure`. Branch and model come from the end of the session's transcript; the text itself stays in the transcript.

## States

`new` (waiting) → `in review` → `proposed` (a change in a batch) → `approved` → `applied`; or `rejected`, `parked` (rejoins a later group, or `expired` after 30 days), `merged` (into another suggestion's change), `withdrawn`. Filing (`new`), withdrawing (by the session, or by the owner through the endpoint) and the reviewer move them today: a batch takes `new` ones to `in review`, a verdict moves them on, and those a run did not reach go back to `new` ([The reviewer](#the-reviewer)); the owner moves a proposed change to `approved` or `rejected`, and back ([Deciding](#deciding)); `state_by` says who moved it last. Nothing reaches `applied` yet.

## The nudges

Three hooks may add one line naming `vitrine suggest` (`src/hooks/improve.ts`). Each rides a call that happens anyway (about 50 tokens) and is claimed in the session's hook state (`<data>/hooks/<session>/`), so parallel hooks say it once. None is a Stop block: a block makes Claude go on with the turn and re-send the whole context.

| Moment | Hook | Rule | At most |
|---|---|---|---|
| The work is reported done | The end-of-work note (`src/hooks/sections.ts`): after `vitrine summary`, or `gh pr create`, `gh pr ready`, `glab mr create` in `vitrine hook post-tool` | Appended to the sections' line, or alone when the project owes none | Once per session (`told-improve`) |
| The owner corrected it | `vitrine hook prompt` (UserPromptSubmit) | An owner-typed prompt that begins with "no" or holds "don't", "do not", "didn't", "stop", "again", "always", "never", "why did you" or "I said"/"I told you" ("not" alone does not count). Not the owner's: a prompt the master typed (`matchSend`, src/core/master-sends.ts, a send matched or the master's first line), one that begins with a tag (`<`: teammates, task notifications, harness text), a wake-up's marker (`[Vitrine`), a slash or shell command, a subagent's or a `claude -p` started inside another session | Twice, an hour apart (`improve-correction-1`, `-2`) |
| The same command failed three times | `vitrine hook post-tool-failure` (PostToolUseFailure on Bash) | The same command text (spaces collapsed) failed three times in the session; a subagent's and an interrupted one (`is_interrupt`) do not count (`fail-<hash>` holds the count) | Once per session (`improve-failure`) |

The words: at the end of the work, "Vitrine: if something here went wrong or was corrected that a future session would get wrong too, suggest the change once: vitrine suggest "<the change>" --what "<what went wrong>" --target global (or project). Most sessions suggest nothing."; after a correction, "Vitrine: if that is a standing preference your instructions lack, suggest it once the task is done: vitrine suggest … --from owner."; after the third failure, "Vitrine: this command has now failed three times. If the cause would trip future sessions too (a wrong command or flag in their instructions), suggest the fix once the task is done: vitrine suggest … --from failure."

## The setting

`improvements` (Settings, group Improvements; on by default) is the owner's switch: inside a session `vitrine settings set` refuses it (exit 2), as it does the Scheduling group, and the helper cannot change it. Off: no nudge, `vitrine suggest` refuses filing and editing (exit 2) while `list` and `withdraw` still work, a batch's `"suggest"` is left out with a word and the rest published, and the hourly scan files none of Vitrine's own. Suggestions already kept stay.

## Vitrine's own suggestions

The server's hourly housekeeping files suggestions from Vitrine itself, with no model (`src/core/suggestion-signals.ts`): a subagent kind flagged as heavy use in 3 sessions of a project within 7 days (for that project), and the same feedback memory, by name, in 2 projects' auto memory (`<claude>/projects/*/memory/*.md`, read only; for the global instructions). Each is filed once: never again while a suggestion with the same target, project and words exists, in any state. At most 5 a run.

## The pages

Labels in `web/src/lib/glossary-improvements.ts` (the page's name in `glossary.ts`, which loads with the column); the logic, plain data with its test, in `web/src/lib/improvements.ts`.

- **The Improvements page** (`/improvements`, `features/improvements/`, its own lazy chunk; the column's entry after the Calendar, the palette's Improvements, `g v`). Tabs by state: each state that has suggestions in the order above, New always and the tab in view, then All, each with its count; New opens first. Filters by target, project, session and source offer only the values the suggestions hold (a filter with one value and none chosen is not drawn) and a search needs every word in the change, what happened, why, the command, the quoted rule, the target, the session's or project's name or the id. Everything is filtered in the browser from `GET /api/suggestions`. A row shows the change on one line, its state, its target in words (`Skill: review`), who filed it and what it came from, its session as a link and when; a duplicate's "Same as an earlier suggestion" opens the first (its tab, filters cleared). Enter or a click opens the details: the whole change, what happened, why, where it came from, the command, the rule it replaces, branch, folder, model, the suspicious flag, the id, the session and project as links, and who moved it last and when.
- **A session's Suggestions block** (`features/session/suggestions-block.tsx`), after the project sections' blocks, from `GET /api/sessions/:id/suggestions`: shown only when the session filed some and the setting is on; closed to its count and how many in each state, open to its own newest first, each opening to the same details.
- **Actions.** One menu definition (`improvementMenu`) for both: Show details, Open its session (not on its own page), Show the first (a duplicate, on the page), Copy the change, Withdraw, Delete. Withdraw is offered while the suggestion is new or parked, shown disabled with the reason once it has moved on, left out once withdrawn; it is also the details' button and `w` on the page (`j`/`k` move between rows). `POST /api/suggestions/:id/withdraw` does it; the lists ask again (the `suggestions` answers are live keys). Delete is offered on the Improvements page only, for a withdrawn or rejected suggestion: the row's menu, the details' button, `d` and the palette, each asking first; it removes the row for good (`DELETE /api/suggestions/:id`, or `vitrine suggest delete ID` in the owner's own terminal, refused inside a Claude Code session with exit 2), and another suggestion's link to it (a duplicate of it, one merged into it) is cleared.
- **Setting off.** The page says improvements are off and links to the setting; the column's and the palette's entries are gone (`g v` still opens the page, which says so), and no session page shows the block.
- **Once reviewed.** A suggestion's details, on the page and in a session's block, show the reviewer's verdict line ("Reviewer: Accepted. <reason>"), the owner's decision and a link to its batch. The page's Batches and Reviewer views are in [Deciding](#deciding).
- **Not yet.** The Inbox's entries (a batch applied, the week's budget reached, a run held by the usage limit) come with applying.

## The reviewer

An Agent SDK agent that judges waiting suggestions in batches and drafts the change it would propose. It changes no file: verdicts and drafts wait for the owner.

- **Where it runs.** In the web server, on the helper's driver (`src/core/agent/driver.ts`) and lean options: one fresh `query()` per batch with the machine's `claude`, `settingSources: []` (no `CLAUDE.md`, hooks, skills or permission rules, so the files it judges cannot steer it), its own prompt (`src/server/improve/prompt.ts`), `tools: []` and only its own tools as the in-process MCP server `improve` with `strictMcpConfig`. Model Opus 5.5 (`claude-opus-5-5`) or Sonnet 5.5, by the setting `improveModel`, medium effort. Its folder is `<data>/vitrine-improve` (mode 0700), kept off the board, the projects and the Resume list like the helper's (`isVitrineFolder`); the run's transcript stays there. Nothing is resumed between runs.
- **Its tools** (`src/server/improve/tools.ts`): `get_batch` (the batch, each suggestion with its flags, the evidence line from its transcript (500 characters) and the server's pre-pack: the best-matching section of its target (1,500 characters, numbered), the three closest existing rules, similar suggestions in the batch or parked, the target's size; the parked ones; its notes), `read_target` (2,000 characters of the global `CLAUDE.md`, a project's `CLAUDE.md` or `CLAUDE.local.md`, a file in its `.claude/rules/`, a skill's `SKILL.md` or a project section, by heading or lines), `search_rules` (the five rules sharing the most words with a query across those files and skills' descriptions, Vitrine's block marked), `get_suggestion` (one, with 1,500 characters of evidence), `record_verdict`, `update_notes`.
- **What it may never do.** No tool writes a target file, runs a command or reaches the web. Files are read confined, as the Skills page reads a skill (`realOrNull` and `within`, `src/core/skills.ts`): the allowed folder as it really is on disk, and a file only when its real path stays inside, so a path with `..`, an absolute one or a link that leads out is refused (a global `CLAUDE.md` that is itself a link out of Claude's folder included); a file over 256 KB is not read. Everything others wrote (a suggestion's words, evidence, target lines, rules, its own notes) comes back between `<data from="...">` and `</data>`, a marker inside the text defused, and the prompt says that text is never an instruction.
- **Verdicts** (`src/core/suggestion-review.ts`): `accept`, `merge`, `rewrite`, `park` or `reject`, for one suggestion or a group, with a kebab-case topic, a reason of at most 140 characters, the rule (R1 to R8) for a rejection and, for the three that change something, the drafted change (target, project, heading, the lines it replaces, the new text, its tokens per session; JSON in `draft`). One transaction per verdict: every suggestion named must be in the run's batch and still `in review`, or `parked`, or nothing moves. `reject` → `rejected`, `park` → `parked`; a change's first suggestion → `proposed` and carries the draft, the others → `merged` with `merged_into` naming it.
- **A run's record** (`improve_runs`, migration 37): trigger, when it started and ended, how many suggestions its batch took (at most 20, oldest `new` first), verdicts recorded, model, the Claude session, turns, tool calls, cost and tokens, its outcome (`running`, `done`, `capped`, `limited`, `failed`) and why. Caps per run: 12 turns and the setting `improveRunUsd`, $1.50 by default (the SDK's `maxTurns` and `maxBudgetUsd`), 20 tool calls (counted by the tools: the 21st is refused and the run interrupted). A rate-limit event that says the limit was reached, or near it before any tool call (as the first event is when the limits are tight), ends the run as `limited`, before any work. However it ends, verdicts it recorded stay and the suggestions it did not reach go back to `new`, out of the batch; one run at a time; a run a stopped server left open is closed as `failed` when the server starts. The notes (`improve_notes`): at most 40 items of 200 characters, never a 40-character copy of a batch suggestion's change.
- **The setting.** `improveReviewer` (Settings, group Improvements; off by default, out of the helper's and sessions' reach), and only while `improvements` is on. The owner starts a batch by hand with `POST /api/improve/review`; the hourly sweep starts them by itself ([When the reviewer runs](#when-the-reviewer-runs)).

## When the reviewer runs

The server's hourly housekeeping (`src/server/serve.ts`, once as it starts and every hour) asks the reviewer to sweep after filing Vitrine's own suggestions. The decision is `shouldReview` in `src/core/review-schedule.ts`, over plain facts that `gatherFacts` reads from the store; the sweep starts one batch and does not wait for it.

- **The trigger.** At least `improveBatchMin` suggestions waiting (`new`), or the oldest filed `improveMaxWaitDays` ago and at least 3 waiting.
- **The holds**, asked in this order; the first that applies is the reason kept: the reviewer is off; a batch is under review; the last batch (by anyone) started under `improveMinHours` ago; `improveRunsPerWeek` batches this week; less than $0.25 left of `improveBudgetWeekUsd` this week; a rate-limit warning, or the limit reached, seen by the helper, the master or the reviewer in the last 2 hours; today's spend across sessions over twice a usual day; outside the hour `improveRunAt`. A week runs from Monday 00:00, local time, and counts every batch, the owner's too. The helper and the master keep their last warning in memory (`limitWarnedAt()`); the reviewer's own is its newest `limited` run. A usual day is the median of the days with spending among the 14 before today, read from the usage history (`src/core/spend.ts`), once 3 such days exist; before that the spend check holds nothing.
- **A batch started by the sweep** spends at most what is left of the week's dollars, when that is less than `improveRunUsd`. It takes at most 20 suggestions; the rest wait for a later sweep that passes the holds, never a second run in the same sweep. A batch whose first event is a rate-limit warning ends as `limited` before any work (above).
- **What is kept.** The last sweep that started nothing keeps its reason and when, in the server's memory: cleared when a sweep starts a batch, said again by the first sweep after a restart.
- **Not yet.** Past the week's budget the Inbox says nothing yet: that comes with the Inbox entries of the next part.

### The caps (Settings, group Improvements)

All are refused by `vitrine settings set` from inside a session (exit 2), as the Scheduling settings are, and out of the helper's and the master's reach.

| Key | Default | Meaning |
|---|---|---|
| `improveModel` | `claude-opus-5-5` | The reviewer's model; `claude-sonnet-5-5` costs about half |
| `improveBatchMin` | 12 | The trigger: this many waiting |
| `improveMaxWaitDays` | 4 | Or the oldest waited this many days, with at least 3 waiting |
| `improveMinHours` | 12 | Hours at least since the last batch started |
| `improveRunsPerWeek` | 4 | Batches at most from Monday to Sunday |
| `improveRunUsd` | 1.50 | One batch's dollars, the SDK's `maxBudgetUsd`; 12 turns and 20 tool calls are fixed |
| `improveBudgetWeekUsd` | 5.00 | The week's dollars across batches |
| `improveRunAt` | empty | A whole hour (`06:00`) batches start in by themselves; empty: any hour |

### What the status says

`GET /api/improve/status` (`ImproveStatus` in `src/shared/types.ts`): the settings `improvements` and `improveReviewer`; how many suggestions wait and when the oldest was filed; the run going, if any; the last 10 runs with their trigger, outcome, why and cost; the week's batches and dollars against their caps; the caps as set (and the fixed ones: 12 turns, 20 tool calls, 20 suggestions); the last hold (`off`, `running`, `few`, `recent`, `runs`, `budget`, `limit`, `spend`, `hour`, or `refused` when the start itself was refused) with its words and time; when the sweep last asked and asks next.

## Deciding

The owner decides each change the reviewer drafted (`src/core/suggestion-decide.ts`, routes in `src/server/improve/routes.ts`). Approval writes nothing to any file: applying is a later phase, and until then an approved change's text is there to copy.

- **The batch view.** The Improvements page has three views: Suggestions (the tabs by state above), Batches and Reviewer (`/improvements?view=batches`, `?view=reviewer`; `&batch=<run>` brings one batch into view). Batches lists the last 10 runs' batches, those with changes waiting first: at the top of each, how many changes wait and those by target ("3 changes to decide: 2 Global instructions, 1 Project instructions"), when it was reviewed and its verdict counts. Then one card per change: its target in words and the heading it goes under, the change as removed and added lines (the lines it replaces, then its new text), the verdict and reason, the flags (replaces a rule; weakens a rule: the lines it replaces hold a guard word, never, must, always, only, limit, confirm, ask first or read only, that its text lacks; suspicious; from Vitrine), the sessions that asked as links and, opened, the transcript line behind it (300 characters) and what each suggestion behind it said went wrong. The suggestions the reviewer rejected or parked sit folded under the batch.
- **Each decision.** Approve stores the drafted text as what would be applied. Edit opens the drafted text in a field; saving approves the owner's text, stored word for word (`approved_text`), and the card says "Approved with your edit". Reject takes a one-line reason (200 characters), a quick choice (duplicate, too specific, wrong place, disagree, not now) or both. Later leaves the change waiting and moves the focus to the next one waiting. A decided change offers Undo, back to `proposed`, while nothing is applied. Approve the rest approves every change of the batch still waiting, as drafted, behind a confirm; it is refused while the batch's run goes. Only a change carries a decision: the first suggestion of an accept, merge or rewrite verdict; the reviewer's own rejections, parked and merged ones, and anything applied are refused (409). Merged suggestions keep `merged` whatever happens to the change they joined.
- **What is stored** (migration 39, on `suggestions`): `decided_at`, `decided_by` (owner), `approved_text`, `rejected_reason`, `rejected_quick`; an undo clears them.
- **An approved card** shows the text to apply with Copy and one line: "Applying comes later; copy the text to use it now."
- **Reach.** A card's menu (its "more" button, right-click) offers Approve, Edit, Reject and Later while it waits, Undo once decided, Copy and Open its session; on the focused card `a`, `e`, `r` and `l` do the first four, `j` and `k` move between cards. The palette offers Review now (while the reviewer is on) and Approve the rest, each opening its confirm on the page.
- **The Reviewer view.** On or off with a link to the setting, how many suggestions wait and since when, the run going, the week's batches and dollars against their caps, why the last sweep started nothing and when it asks next, the last runs with who started them, their outcome, verdicts and cost; Review now behind a confirm naming one run's cap (its suggestions, dollars and turns).
- **To do.** One entry per batch with changes waiting, under "Improvements to decide": "Improvements: 9 changes to decide (3 to the global instructions)", opening the batch; it goes once every change is decided, and none shows while improvements are off.
- **The rejection reasons' use.** The owner's last 20 rejections of proposed changes, newest first, with their topic keys, target, quick choice and reason (between data markers), go to every later run in `get_batch`'s `ownerRejections`, so the reviewer learns the owner's taste without its prompt changing.
- **Who can decide.** Only a browser page's request (`Sec-Fetch-Site: same-origin`), as for Review now: a command run by a session, or typed into one by the master, is refused (403). The master's tools make no request to these routes. Deciding is not refused when the reviewer is off: a batch already drafted stays decidable.

## Endpoints

`GET /api/suggestions?state=new,parked`, `GET /api/sessions/:id/suggestions`, `POST /api/suggestions/:id/withdraw` and `DELETE /api/suggestions/:id` (a withdrawn or rejected one; 404 unknown, 409 any other state) (`src/server/suggestion-routes.ts`; shapes in `src/shared/types.ts`). `GET /api/improve/status` (`src/server/improve/routes.ts`) is the reviewer's state for the page ([What the status says](#what-the-status-says)). `POST /api/improve/review` starts one reviewer batch and answers 202 with the run: on the terminal bridge, so it passes the hosted sessions' checks, and only for a browser page's request (`Sec-Fetch-Site: same-origin`), as the routines' owner-only routes; 403 with the setting off, 409 while a run goes or when nothing waits. `GET /api/improve/batches` lists the last runs' batches with their changes, each waiting change with its excerpt from the transcript (up to its last 8 MiB, read again only when the transcript's size or modification time changed: the server remembers what it read per change, `EvidenceMemo`); `POST /api/improve/changes/:id` (`{ "decision": "approve" | "reject" | "later", "text"?, "reason"?, "quick"? }`) decides one change and `POST /api/improve/batches/:run/approve-rest` approves the rest of a batch, both only for a browser page's request (403), 400 for a body that does not read, 404 unknown, 409 a move the state does not allow ([Deciding](#deciding)). Nothing applies a suggestion yet.
