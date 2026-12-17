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

What a session is told: one sentence in `instructions.md` (when to suggest, said as the change to make; never for its own follow-ups or one project's facts) and the quality bar with an example in the `vitrine-records` skill. `vitrine hooks install` adds `Bash(vitrine suggest *)` to `permissions.allow` beside the compact, wake and remind rules, so a session in Manual or accept-edits mode files one without a prompt; `vitrine doctor` expects it.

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

`new` (waiting) → `in review` → `proposed` (a change in a batch) → `approved` → `applied`; or `rejected`, `parked` (rejoins a later group, or `expired` after 30 days), `merged` (into another suggestion's change), `withdrawn`. Today only filing (`new`) and withdrawing (by the session, or by the owner through the endpoint) move them; `state_by` says who moved it last.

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
- **Actions.** One menu definition (`improvementMenu`) for both: Show details, Open its session (not on its own page), Show the first (a duplicate, on the page), Copy the change, Withdraw. Withdraw is offered while the suggestion is new or parked, shown disabled with the reason once it has moved on, left out once withdrawn; it is also the details' button and `w` on the page (`j`/`k` move between rows). `POST /api/suggestions/:id/withdraw` does it; the lists ask again (the `suggestions` answers are live keys).
- **Setting off.** The page says improvements are off and links to the setting; the column's and the palette's entries are gone (`g v` still opens the page, which says so), and no session page shows the block.
- **Not yet.** The design's batches, reviewer runs, budgets and To do and Inbox entries come with the reviewer; a row's verdict line and batch link with them.

## Endpoints

`GET /api/suggestions?state=new,parked`, `GET /api/sessions/:id/suggestions` and `POST /api/suggestions/:id/withdraw` (`src/server/suggestion-routes.ts`; shapes in `src/shared/types.ts`). Nothing applies a suggestion yet.
