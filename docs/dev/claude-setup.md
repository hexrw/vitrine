# Change what the installer writes into Claude Code

An install writes into its owner's own Claude Code setup. An update changes what every one of their sessions is told or may do, so each piece is pinned by a test, and everything written is taken out again by `--uninstall`.

| Piece | Source | Written by | Pinned by |
|---|---|---|---|
| What a session is told when it starts | `instructions.md` (the `full` form), `instructions-short.md`, `instructions-outside.md`, `instructions-subagent.md` | nobody: a hook gives it ([architecture.md](../architecture.md#what-a-session-is-told)) | `tests/instructions.test.ts`, the limits and SHA-256 sums of `full` included; `tests/instructions-note.test.ts` |
| The block older versions wrote in `~/.claude/CLAUDE.md` | `src/hooks/instructions.ts` | taken out by `src/hooks/instructions-move.ts` | `tests/instructions-block.test.ts` |
| Command hooks in `settings.json` | `HOOKS`, `SLOT_HOOKS` in `src/hooks/settings.ts`; what they do: `src/cli/hook.ts`, `slot-hook.ts`, `src/hooks/` | `installHooks` | `tests/hook-settings.test.ts`, `tests/hook.test.ts` |
| `http` hooks of the chat view | `CHAT_HOOKS` in `src/hooks/chat-hooks.ts` | `installChatHooks` | `tests/chat-hooks.test.ts` |
| Allow rules | `ALLOW_RULES` in `src/hooks/settings.ts` | `installHooks` | `tests/hook-settings.test.ts` |
| Skills | `skills/<name>/SKILL.md`, linked, not copied | `install.sh` | `tests/instructions.test.ts` (the names the block uses) |
| The `ask_owner` tool | `src/cli/mcp.ts`, registered by `src/hooks/question-tool.ts` | `install.sh`, the setting | `tests/question-tool.test.ts` |

## An instruction line

1. Say it once and short, as something the owner asks: every session of every user reads it on every turn, as a hook's words and not as the owner's own. A habit needed only now and then belongs in a skill.
2. Write it in `instructions.md`, and in `instructions-short.md` when Vitrine's own features need it. A line for an optional feature stands between `<!-- if vault -->` and `<!-- end vault -->` (the names: `TextFlags` in `src/core/instructions/compose.ts`).
3. No product, person or habit of one machine in it.
4. Run `tests/instructions.test.ts`. The two sums fail, as they should: read the whole difference in the text, then put the new sums in. Never raise the limits (`TEXT_MAX`) to make room; shorten something. `scripts/pinned-bun src/cli/main.ts instructions` prints the text with its size.

## An allow rule

A rule matches any arguments. Before adding one, ask whether some argument could run another command, read or write a file of the caller's choosing, or act on another session. If so, no rule: the permission prompt is the check. A rule that is replaced goes into `RETIRED_RULES`, so that an update removes it from the setups that have it.

## A hook

1. Its event in `HOOKS` (a second command of an event in `also`, when its answer needs room of its own), its handler in `EVENTS` of `src/cli/hook.ts`, its rules as plain functions in `src/hooks/`.
2. It never fails and never waits long: Claude Code stands still meanwhile. Errors go to `<data>/hooks/errors.log`, the exit is 0.
3. What it says goes into a session's context: a line, once per session where it can (`claim` in `src/hooks/state.ts`).
4. `pre-tool` runs before every command of Bash and Monitor, for the never-run list and the heavy slot both, so `src/cli/main.ts` loads only `slot-hook.ts` for it. Import nothing heavy there. It prints a refusal before it writes anything down.
5. The copy of a session that answers an Ask must stay silent (`ASK_ENV`, `src/hooks/ask-guard.ts`).

## A skill

`skills/<name>/SKILL.md`; the description says when to use it. It is a link into the checkout, so sessions read a change as soon as the checkout is updated, before any build: a skill may name only commands the installed binary already has, or be updated together with it. Skills for working on this repository are in `.claude/skills/` and are not installed.

## Then, for any of them

- The README's "What it changes on your machine" has a row per hook event and per allow rule; `tests/install-plan.test.ts` compares both lists with the code.
- `vitrine doctor` finds what is missing through `src/hooks/install-check.ts`, and the installer lists changes before it asks through `src/hooks/install-plan.ts`. Both read the same tables; a new *kind* of piece needs code in both and in the uninstall.
- Try it on temporary folders only: tests set `CLAUDE_CONFIG_DIR` and `VITRINE_HOME`. Never run `install.sh` or `vitrine hooks install` against a real `~/.claude` to see what happens.

```sh
scripts/pinned-bun test tests/instructions.test.ts
scripts/pinned-bun test tests/instructions-note.test.ts
scripts/pinned-bun test tests/install-plan.test.ts
scripts/pinned-bun test tests/hook-settings.test.ts  # runs the command
```

Example: "Say what this computer is and whether its person is at it" adds the rule `Bash(vitrine presence *)`, a line in both instruction files with new sums, and a sentence in three skills.
