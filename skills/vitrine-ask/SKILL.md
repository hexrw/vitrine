---
name: vitrine-ask
description: Use when a question only the owner can answer comes up (a choice between designs, a product decision, an approval, a missing fact no code, ticket or log holds, a login, code, token or tool that `vitrine access` says Vitrine lacks), before asking it, and when Claude Code's own question tool is refused in favour of ask_owner.
---

# Ask the owner well

The owner answers from Vitrine without reading the transcript. A question carries what they need to decide: a description, the options with a tip and an explanation each, and pictures, diagrams or tables.

## Before asking

- Check that only the owner can answer. What the code, the ticket, the logs or the docs answer is never a question.
- Before asking for a login, a password, a 2FA or e-mail code, a token, an account, an app or a tool, run `vitrine access "<what you need>"` and use what it finds. Ask only once it says Vitrine does not have it, and say in the question that you searched Vitrine with it.
- Vitrine looks too: a question (or a `--kind provide` action item) that reads like a missing login or tool is searched for as it is asked, whether the vault is on or not. When Vitrine has something that gives it (a connection or a vault entry for a login, code or token; a command or a skill for a tool), the first ask is not recorded and lists what was found with the commands to use it: use them. If none is what you need, ask again and say why; the second ask goes to the owner, with a line naming what Vitrine found. When it finds only things that might be related, the ask goes through at once and its output names them in one line: look at them before you wait. After your own `vitrine access` in the last 30 minutes, pass `--looked` (the tool's `looked: true`) and it goes through at once.
- Never ask from a subagent: report the question to the main session, which asks.
- Capture first: a screenshot of the state (`vitrine shot`), a mockup, a Mermaid diagram of the flow, a table of the numbers. Then refer to it from the question.

## Asking

Use the `ask_owner` tool when the session has it, else `vitrine question`. One decision per question; up to four questions in one call.

- `question`: the decision in one sentence.
- `default`: what you do if nobody answers, and keep doing it meanwhile.
- `detail`: the context in a few lines of Markdown: what is at stake, what you found.
- `options`: the likely answers, each with a one-line `tip` and, when the difference is not obvious, an `explain`. Set `multiple` when several may be chosen, `options_only` when an answer of their own makes no sense.
- `remember` (`--remember`): for your later self, not the owner's decision; at most 1,500 characters. See "When the answer comes late".
- `attachments` (for the question or one option): `item` (an item id of this session's page), `path` (a file in this session's folder: an image, a PDF or text is published to the page; `.mmd` is a diagram, `.csv` a table), `mermaid` (a diagram's source) or `table` (columns and rows).

```sh
vitrine question "Where should the cart total go?" --default "keep it under the items" \
  --detail "Wide screens leave the right side empty; both mockups are attached." \
  --attach shots/cart-today.png --diagram flow.mmd \
  --option "Sidebar" --tip "Always visible on wide screens" --option-attach shots/sidebar.png \
  --option "Under the items" --tip "Where it is today" --wait 60
```

## After asking

The tool waits about a minute. If the owner answers, act on the answer. If not, it says the question is recorded: go on with your default, or end your turn when nothing else can be done; the answer arrives later as a prompt naming the question. Do not ask the same thing again.

## When the answer comes late

It may come hours later, after you were compacted, slept or went on. It then brings the whole question, what you recorded since, and your own note. So leave one, with the question or as soon as you see it stays open (`vitrine question q3 remember "..."`, which replaces the one before):

- what you were doing and why this came up;
- what each option makes you do next: files, commands, the branch; and what you do if no answer comes, and when;
- where to pick the thread up: the handoff, a file, a commit.

No secrets in it: it is stored with the question, and the owner can read it.

When you go on without the answer, say so: `vitrine question q3 went-on "<what you did and why>"`. The question stays open for the owner and no longer counts as holding you up. Before acting on a late answer, compare it with what you did since; if you went another way, say in a line or two what changing costs, then follow the owner's answer unless it is impossible, and say so.

## Closing it

When the owner answers it anywhere else, the chat included, close it at once with their words: `vitrine human "<their words>" --asked --re q3` (marks q3 answered). When it no longer matters, drop it with why: `vitrine mark q3 dropped --why "..."`. An answer given in Vitrine is already marked answered: record nothing for it.
