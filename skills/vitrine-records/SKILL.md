---
name: vitrine-records
description: Use when starting real work in a session (a feature, a fix, an investigation, a review, ops), when the work's goal or acceptance criteria become clear, before and after running a check, when making a decision the user would want explained, when changing anything outside version control, when a question only the user can answer comes up, when you ask the user to do something outside the chat (post a comment, send a message, a manual step), when the user tells you something they did or decided, when a Vitrine reminder or `vitrine card` names something missing, and before reporting work done.
---

# Keeping the session's card

Next to the evidence on its Vitrine page, each session keeps a card: a few structured records that let the user understand the session without reading its transcript. Write each record when it happens, in one line, with the `vitrine` command. Every record command prints the record's short name (`g1`, `c2`, `v1`, `u1`, `q1`, `a1`, `h1`); later commands take it.

Claude Code already keeps the task list, the session's status, what it waits for, its messages, commits, pull requests and test runs, and Vitrine reads them from the transcript. Never copy those into records.

The `vitrine-practices` skill has five working habits built on these records (check the ticket first, a done-when per criterion, see it fail first, what to do with something else you find, a page at two widths): load it when you start real work and before you say it is done.

## What to record, and when

| Record | When | Command |
|---|---|---|
| Goal | Once the work is clear: the outcome, not the steps | `vitrine goal "Removing a coupon updates the cart total"` |
| Acceptance criteria | With the goal, each one checkable | `vitrine criterion "The total drops" "Checkout shows the new total"` |
| Decision | A choice the user would ask about later, or a finding | `vitrine decision "Recompute on the server" --why "one source of truth" --rejected "In the browser: drifts"` |
| Check | Each time you verify something: what, how, result | `vitrine verify "Cart test" --how test --result passed --cmd "bun test tests/cart.test.ts"` |
| Untracked change | The moment you change anything outside version control | `vitrine untracked "Raised the PHP memory limit" --where web-1:/etc/php/8.3/fpm/php.ini --undo "set it back to 256M"` |
| Question | Only the user can answer it; say what you do meanwhile, and the likely answers | `vitrine question "Keep the old coupon endpoint?" --default "keep it for one release" --option "Keep it" --option "Remove it"`; a note for a late answer: `vitrine question q1 remember "..."`; went on without it: `vitrine question q1 went-on "..."` |
| Action item | You ask the user to do something outside this chat | `vitrine action "Post the review reply on PR 7" --kind comment --where URL --draft - < reply.md` |
| Blocker | Something the task needs was refused or is missing, and you cannot go on without it; say the exact step that lifts it | `vitrine blocked "merging pull request 99" --why "<the refusal's words>" --needs owner --step "say: you may merge pull request 99"` |
| Human action | The user tells you they did or decided something | `vitrine human "Approved dropping the old endpoint" --approved --asked --re q1` |

## Saying how you confirmed it

Before you say something is done, record how you confirmed it. The page shows one word per check, so be honest: **Ran** (`--how test` or `command`), **Seen** (`browser`, or `screen` for an app, a simulator, a terminal), **Read only** (`code`: you reasoned from the code, nothing ran), **Not checked** (`--not-verified --why "..."`). Never present reading as running.

Add what fits the work and nothing more:

- `--cmd` the exact command; `--at` where (a URL, a path, a host).
- Anything a person can see or click: `--step` per step to reproduce, in order, `--expect` what should happen, a capture (`-e ID`), and `--check-yourself` what the owner can do in a minute to see it (a link that still works later, or the command that starts it, and what to look at).
- What matters but you did not check: `--not-verified --why "..."`, with `--check-yourself` when the owner could.
- A usual field that does not apply: say why in one line, `--na "no screen changed"`. It is shown, and not suggested again.
- `vitrine mark v2 --step ... --check-yourself ...` adds fields later; `vitrine criterion ... --done-when "..."` says what will show a criterion met.

`vitrine card` and `vitrine ls` may list up to three suggestions under "worth a look". Use judgment: add what fits, or answer with `--na`.

```bash
# A bugfix: the same check fails before the fix and passes after it
vitrine verify "Cart test" --how test --result failed --cmd "bun test tests/cart.test.ts" --notes "expected 35.70, got 42.00"
vitrine verify "Cart test" --how test --result passed --cmd "bun test tests/cart.test.ts" --meets c1
# A UI change: seen, with steps, a capture and a way for the owner to check
vitrine verify "Removed a coupon in Chrome" --how browser --result passed -e 12 --at http://localhost:3000/cart/42 \
  --step "Open the cart with SAVE15" --step "Remove SAVE15" --expect "The total drops to 35.70" \
  --check-yourself "Watch #12, or on staging open /cart/42 and remove SAVE15"
vitrine verify "Receipt email shows 35.70" --not-verified --why "no mail provider here"
# An investigation: read only by nature
vitrine verify "The retry loop gives up after three tries" --how code --result passed --na "needs the production queue to run"
```

Change a record with `vitrine mark REF [STATE]`: `vitrine mark c1 met -e 12`, `vitrine mark u1 undone`, `vitrine mark q1 dropped`, `vitrine mark g1 met`, `vitrine mark u1 --undo "..."`. `-e` adds evidence to what the record already has.

## Changes outside version control

Anything not tracked in version control must always be recorded; configuration kept in a repository counts as tracked. That covers a server you changed over ssh, a database row you updated, a cloud resource, a service or account setting, a secret, a cron job, a package installed on a machine, and a file in no repository. Record it when you make it, with how to undo it; later mark it `undone` (reverted) or `captured` (now in version control). A session that changed nothing of the kind can say so: `vitrine untracked --none`.

`--where` takes several places separated by commas, and a folder covers the files beneath it. `--target` is inferred from a path (file), `host:/path` or `user@host` (server), a database URL (database) or another URL (service); give it otherwise.

A hook reminds you once per target after a command that looks like such a change. If the command changed nothing, ignore the reminder.

## Action items

What you ask the user to do outside this chat goes on their To do list, with the exact text to post or send as `--draft` (kept as written; `-` reads standard input). `--kind` is `manual`, `comment`, `message`, `review` or `provide`; add `--where` (a URL) and `--to` when they apply.

- One item per thing. When it changes, change it: `vitrine action a1 --draft ...` (or give the same `--key` again). Never record a second item for the same thing; a new item lists the open ones so you can check.
- When the user says it is done: `vitrine action a1 done` (or `vitrine human ... --re a1`, which also closes it). No longer needed: `dropped`.
- Close what is settled yourself, wherever it was settled: the moment the user answers a question or says an item is done in the chat, record it (`vitrine human "<their words>" --asked --re q1`, which marks q1 answered or a1 done; the category flag may be left out with `--re`); when one no longer matters, drop it with why (`vitrine mark q1 dropped --why "..."`, `vitrine action a1 dropped --why "..."`). When the user writes to a session with open ones, a hook lists them; at the end of a turn it names those that look settled.
- A blocker is no question and no action item, and one thing is one blocker. Record it at once (`--needs owner`, `setting`, `login` or `other`), say it as the first line of your next message to the user, and never get the refused action done another way. It clears when the action goes through; take back your own with `vitrine blocked --clear <id>`. What you were refused: `vitrine blocked --list`.
- A hook tells you when the user closed or reopened one in To do, and when one is about to expire; at session start it lists those nobody changed for a week. Ask the user about each, then keep it (`vitrine action a1 open`), update it or close it. `vitrine action list` shows what is open.

## What the human did or decided

Record it the moment the user tells you, in their terms: approved, rejected or cancelled something (`--approved`, `--rejected`, `--cancelled`), checked something themselves (`--checked`), did a manual step such as creating an account or changing a setting (`--manual`), supplied information or a credential (`--supplied`, never the secret itself), gave an instruction that changes the plan (`--instructed`). Add `--asked` when you asked for it, `--own` when they did it unasked, and `--re` for the record it concerns; `--re` on an open question also marks it answered.

- Never infer it from silence or from a missing objection.
- Answers given through Claude Code's own question dialog, plan approval and permission prompts are read from the transcript; do not record those.
- An answer the user gives in Vitrine arrives as a prompt or with their next prompt, naming the question ("Vitrine: the owner answers your question q1 (record …)"); Vitrine has already marked q1 answered: act on it, record nothing for it.
- When acceptance rests on the user's own check, record it as theirs (`vitrine human --checked --re c1`), not as your `vitrine verify`. It shows as your report of it, and counts as their check only once they press **Confirm** on the session's page; until then the session still waits for their check.

## Task types

A classifier sets the session's type from its first real prompt (later ones too, while none fits); the session is told when it does. `vitrine type` shows the type and the list; `vitrine type bugfix` sets it (yours wins over the classifier's, the user's over yours); `vitrine type none` says it is not real work.

| Type | The card expects |
|---|---|
| feature | goal, acceptance criteria all closed, a passing check newer than the last edit, evidence on each met criterion |
| bugfix | goal, a failing (or blocked) check that reproduces the bug, then a passing check after the fix, evidence on met criteria |
| investigation, review | goal, findings as decisions |
| ops | goal, the untracked changes (or `--none`), a passing check |
| refactor | goal, a passing check after the last edit |
| docs, chore | goal |

Every type also needs a record for each change the hooks noticed outside version control, with how to undo it. A check the user did themselves counts as the passing check.

## Evidence

Link the items that prove a record. `-e 12` on `verify`, `untracked`, `human` and `mark`; on the publishing commands (`add`, `shot`, `record`, `batch`, `diagram`, `link`, `note`), `--for v2` makes what they publish evidence of that record in the same call; in a batch manifest, `"for": "c1"` per item or at the top.

## Project sections

When the session-start note lists this project's sections, they are the owner's instructions for every session of the project: fill each as it asks when it is expected, with `vitrine section "<title>" --summary "..."` (a `--step` per step when asked), items published with `--section "<title>"`, or `--na "<why>"` when it does not apply. `vitrine section` shows what is still missing.

## Suggesting an improvement

Suggest only what a different session, on different work, would get wrong in the same way. One incident is enough only when the owner corrected you or a rule is plainly missing; otherwise let it happen again first. Say where it goes (`--target`) and give the exact words as they should read there, with the reason (`--why`). Check your instructions first: if a rule already covers it and you broke it, say that instead ("rule exists, was not followed"). Most sessions should suggest nothing.

```sh
vitrine suggest "Run one test file per command; CI runs the rest." --what "Ran the whole tests folder and the machine stalled" --target project --from owner --why "The owner stopped the run twice"
```

File it once the task is done, inside the end-of-work `vitrine batch` when you run one (`"suggest": {"change": ..., "what": ..., "target": ...}`), not as a call of its own. A hook may remind you at the end of the work, after the owner corrects you, or after the same command fails three times; when nothing qualifies, let it pass. Your own follow-ups are `vitrine wake`; one project's facts belong in its sections.

## Worked example: a bugfix

The user asks: "Removing a coupon doesn't change the cart total, fix it."

```bash
vitrine type                     # the classifier already said: bugfix
vitrine goal "Removing a coupon updates the cart total"
vitrine criterion "The total drops when a coupon is removed" "Checkout shows the new total"

# reproduce before fixing: the failing test run is the evidence
vitrine add cart-test-before.log -t "Cart test before the fix" -c "Line 14: total stays 42.00."
#   added #10 text "Cart test before the fix"
vitrine verify "Cart test" --how test --result failed --cmd "bun test tests/cart.test.ts" -e 10

vitrine decision "Recompute the total on the server after each coupon change" \
  --why "the invoice uses the server total" --rejected "Recompute in the browser: drifts"

# ... the fix ...

vitrine verify "Cart test" --how test --result passed --cmd "bun test tests/cart.test.ts"
vitrine shot qa.mjs --url http://localhost:3000/cart/42 -t "Cart total after removing a coupon" \
  -c "The total row drops from 42.00 to 35.70." --for c1
vitrine verify "Removed a coupon in Chrome; total dropped" --how browser --result passed -e 12 --meets c1 \
  --step "Remove SAVE15 from cart 42" --check-yourself "Watch #12"

vitrine question "Keep the old /coupon/remove endpoint for the mobile app?" --default "keep it for one release"
# the user answers in chat: "drop it, the app no longer calls it"
vitrine human "Said to drop the old endpoint: the app no longer calls it" --instructed --asked --re q1

# the user checks checkout on their phone and says it is right
vitrine human "Checked checkout on their phone: shows 35.70" --checked --own --re c2
vitrine mark c2 met
vitrine mark g1 met
vitrine card                     # nothing missing but the summary
vitrine verified                 # the block to end the reply with
```

## Before reporting

Run `vitrine ls` (or `vitrine card`). Its last line names what the page and the card still lack, with the commands that fix it. Close what is done (`mark g1 met`), drop what no longer applies, and leave open questions and action items open: they are how the user sees what waits for them.

End a reply that reports work done with what `vitrine verified` prints, in your own words where that reads better: what was verified and how (Ran, Seen, Read only), what was not checked and why, how the user can check it themselves, and the view line. The user may answer on the page with "Looks right" or "Not right"; you hear it at the next prompt.
