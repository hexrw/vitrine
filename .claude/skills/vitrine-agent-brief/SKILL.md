---
name: vitrine-agent-brief
description: Use when handing work in the Vitrine repository to a subagent (a change, a fix, an investigation, a test repair, a live check, a review), before writing its prompt.
---

# Briefing a subagent for Vitrine

A subagent knows only its brief. Every brief for this repository has the sections below, in this order. Fill each placeholder; a section marked optional may be dropped when it does not apply, the others never.

## Template

```markdown
## Goal
<What the person asked for, quoted in their own words.>
Done means: <acceptance criteria a third person could check>.
<Optional: why, in one or two lines, when it changes how to build it.>

## Where to work
Worktree <path>, branch <branch>, made from origin/main. `node_modules` and `web/node_modules`
are links to the main checkout's. <How package installs are done here, if an agent cannot run them.>

## Read first
- CLAUDE.md, and CLAUDE.local.md if present.
- <docs/<page>.md for the area>
- <The files to change and their tests, by path.>
- Load the `vitrine-change` skill, steps 1 to 5; "Finish and report" below replaces its step 6
  <or `vitrine-live-check` for a check on a live install>.
- <Skills CLAUDE.local.md names for this kind of work, such as UI work.>

## Rules that bind this work
<The machine's limits, copied word for word from CLAUDE.local.md and the owner's own instructions.>
<The CLAUDE.md rules this work touches, copied: reusable only (always), migrations, types.ts,
daemon compatibility, screen reading, providers in tests, no synchronous child process, the pinned
Bun, the typecheck, glossary, shadcn, the budget, the patched xterm packages.>

## Do not touch
- The live install: its data folder, its session daemon, its running sessions.
- `main`, other worktrees, other repositories.
- <Files or areas outside this work.>

## Tests
- Add or extend: <test file>: <what it proves>.
- Prove each new test red once before the fix.
- Run, one at a time: <the exact single-file commands, through `scripts/pinned-bun test`>.

## Look at the result
<Optional. How to see it: a demo store (`bun run build:web`, `bun run demo-seed <dir>`,
then the serve command it prints with `VITRINE_PROVIDER_SYNC=off` added, on a free port), the
e2e spec, or a throwaway session on the real Claude Code for screen reading. What to measure
(for a layout on a phone: `scrollWidth > clientWidth` and bounding boxes at 390 px wide), and
that screenshots back up measurements, never replace them.>

## Finish and report
- Commit on the branch in logical commits; messages describe the change and end with
  <the commit trailer>. <Push or do not push.>
- Report as text, at most <N> characters: files changed; tests added, with their red and green
  runs; every check run, with its command and result; what was not verified; questions, each with
  the default taken.
```

## Filling it well

- Quote the goal in the person's words; a paraphrase drops the detail the agent needs.
- Give the agent the code and the facts, not your guess at the answer; an agent handed a hypothesis tends to confirm it.
- One brief, one scope. Two independent changes are two agents, each in its own worktree; two agents never build or test at the same time on a machine with a one-at-a-time rule.
- Let agents use packages and libraries where they help; say how an install gets run when agents cannot run one themselves.
- A report limit keeps the answer readable; ask for paths and results, not a retelling.

## Common mistakes

| Mistake | Instead |
|---|---|
| Machine limits summarised ("run only touched files") | Copy them word for word |
| No "Do not touch" for the live install | Always name its data, daemon and sessions |
| "Test it" | Name the test files and the commands |
| Asking for a check of the UI without saying what to measure | Name the measurements: sizes, contrast ratios, counts, pids, console errors |
| No limit or shape for the report | A character limit and the list of what it contains |
