# Add a command

1. **The command**, `src/cli/<name>.ts`: a `CommandSpec[]` (`src/cli/args.ts`) with `name`, `group`, a one-line `summary`, `details`, `examples`, `options` and `run`. The help is made from it. A command of two words is named so (`'session move'`).
2. **The table**, `src/cli/commands.ts`: import it, spread it into `COMMANDS`, and put its name into `ORDER` where it belongs in the help. A name missing from `ORDER` sorts to the top (`tests/command-order.test.ts` names it).
   - A new group of two-word commands also needs its name in `grouped`, in the same file.
   - A command whose whole output is Vitrine's own words goes into `OWN_WORDS`, which says "computer" for "Mac" on Linux.
3. **What it prints:** plain text for a person, `--json` for a program. A failure goes through `die(message, code)` (`src/cli/args.ts`): 2, the default, for a wrong command line or a refusal, 1 for what failed.
4. **Where it works.** Reading or writing the store directly works with the server down, and open pages notice the write by themselves. What concerns a hosted session goes to the daemon (`src/daemon/client.ts`). A child process it waits for goes through `runCommand`.
5. **Who may run it.** A Claude Code session has the command too. What only the owner decides is refused inside a session, in words that say where the owner does it (`insideSession` in `src/cli/settings.ts`). What is refused today, and why: [architecture.md](../architecture.md#what-a-sessions-commands-may-not-do).
6. **Without a permission prompt?** Only when a session needs it by itself: a rule in `ALLOW_RULES` (`src/hooks/settings.ts`), whose comment holds the questions to ask first. The rest of that change: [claude-setup.md](claude-setup.md).
7. **Tests.** `tests/<name>.test.ts` through `makeCli(...).run` (`tests/run-cli.ts`), each case with the limit `forRuns(<how many times it runs the command>)`, since each run starts a process. Test the logic in `src/core/` directly, without the command. Add the name to the list in `tests/cli.test.ts`, "vitrine --help lists every command".
8. **Where it is named:**

| For | File |
|---|---|
| People | `guide/commands/commands-for-you.md` or `session-commands.md`, and the feature's own guide page |
| Everyone who reads the README | only a new area: its row in the README's table of the guide |
| Sessions | the skill it belongs to in `skills/`; `instructions.md` only when every session must know it |
| Developers | the feature's page in `docs/` |

```sh
scripts/pinned-bun test tests/<name>.test.ts
scripts/pinned-bun test tests/cli.test.ts            # starts the command many times: a heavy run
scripts/pinned-bun src/cli/main.ts <name> --help
```

From a checkout the command uses `data/` of that checkout. Set `VITRINE_HOME` to a temporary folder when trying it, so that it never meets a real store.

Example: "Say what this computer is and whether its person is at it" adds `vitrine presence`: `src/cli/presence.ts`, its line in `commands.ts`, an allow rule, a line in both instruction files, three skills and the guide's page of commands.
