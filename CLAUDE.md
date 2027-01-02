# Vitrine

A local app that shows what Claude Code sessions did (videos, screenshots, records, conversations, pull requests, usage) and runs sessions itself, each in a terminal or through the Agent SDK. One Bun binary is the `vitrine` command, the web server (Hono, SQLite through Drizzle) and the session daemon; the web app is React 19, Vite and Tailwind 4. A Tauri desktop app and an iPhone app are windows onto it.

Read this file, then the one recipe in `docs/dev/` that fits the change. What users see is in `README.md` and `guide/`. Notes for one machine, when present, are in `CLAUDE.local.md` (not tracked) and win over this file on how to run things.

## Map

| Path | Holds |
|---|---|
| `src/cli/` | The `vitrine` command: a file per area, all listed in `commands.ts`; what Claude Code's hooks run is `hook.ts` and `slot-hook.ts` |
| `src/core/` | What the command, the server and the daemon share: the store (`db.ts` migrations, `schema.ts`, `store.ts`), readers of transcripts and git, each feature's rules and rows |
| `src/server/` | The web server: `serve.ts` starts it, `gate.ts` meets every request, `app.ts` has the board's routes, `terminals.ts` the bridge to the daemon, `<area>-routes.ts` the rest. In folders: `helper/`, `master/`, `improve/` (agents), `remote/` (paired devices), `link/` and `move/` (linked computers) |
| `src/daemon/` | The session daemon: people's running sessions. A deploy does not restart it |
| `src/hooks/` | What an install writes into Claude Code's setup, and what its hooks say |
| `src/shared/` | Used by server and page alike: `types.ts` (the API's contract), `settings-registry.ts` (every setting) |
| `web/src/` | The page: `router.tsx`, `routes/` (thin), `features/<area>/`, `components/` (shared pieces; `ui/` is stock shadcn), `lib/` (pure logic with its tests, the glossaries), `api/`, `styles/app.css` (the look's tokens) |
| `tests/`, `tests/e2e/` | Tests of `src/` with their fakes; Playwright specs, the seeded store and its server |
| `skills/`, `instructions*.md` | Skills linked into users' Claude Code, and what a hook tells each session. Skills for working on this repository are in `.claude/skills/` |
| `guide/` | The user guide, which people, the helper and the master read. `docs/` is for developers and is never shown in the app |
| `capture/`, `desktop/`, `ios/` | The recorder behind `vitrine shot` and `record`; the desktop app's and the iPhone app's shells |
| `install.sh`, `get.sh`, `deploy`, `ansible/`, `scripts/` | Install from a checkout or a release, the one line that fetches a release, deploy, the pinned Bun, the binary, `scripts/release` |
| `site/` | The docs site, built from `guide/` and `CHANGELOG.md` (`docs/releasing.md`) |

To find a file: nearly every one in `src/` and `web/src/lib/` opens with what it holds and the `docs/` page about it, so `awk 'FNR==1{print FILENAME": "$0}' src/core/*.ts | grep -i <word>`, or `grep -rl 'docs/<area>.md' src web/src tests`.

## Commands

Run from the repository root. Use `scripts/pinned-bun`, the Bun that `package.json` pins and CI runs, never plain `bun test`.

**Light**, any time:

```sh
scripts/pinned-bun test tests/prices.test.ts                 # one test file that starts no process
cd web && ../scripts/pinned-bun test src/lib/paging.test.ts  # one web test file; all of them are light
scripts/pinned-bun src/cli/main.ts <command> --help          # the command from source; set VITRINE_HOME to a temporary folder to run one
files=$( { git diff --name-only --diff-filter=d origin/main; git ls-files -o --exclude-standard; } | grep -E '\.(ts|tsx|css)$' )
[ -z "$files" ] || bunx biome check $files                   # lint and format of the changed files; --write fixes
```

**Heavy**, one at a time on the whole machine, with the heavy slot where it is on (`vitrine slot acquire`, `vitrine slot release`):

```sh
scripts/pinned-bun test tests/gate.test.ts                   # a file that starts servers or the command; it says so itself
bun run build:web                                            # web/dist: needed by a spec, the demo and the size check
bunx playwright test tests/e2e/todo.e2e.ts --project=chromium --workers=1   # one spec, on a fresh web/dist
bun run demo-seed /tmp/vitrine-demo                          # a demo store; prints how to serve it
bun run build                                                # web/dist and dist/vitrine
bun install && (cd web && bun install)                       # commit bun.lock and web/bun.lock with a package change
```

- A test file is heavy when it, or a helper it imports, starts a process or opens a port: half of `tests/`. `bun test` refuses one while your session does not hold the slot (`tests/heavy-preload.ts`), and says what to do. The list the slot's hook reads is `.vitrine/heavy-tests.txt`; after adding a heavy file, `scripts/pinned-bun tests/heavy.ts --write` (`tests/heavy-tests.test.ts` checks it).
- Never here, only in CI: a whole suite or folder of tests, a whole-project `tsc`, a lint of everything.
- What a page weighs as it opens, after a web change: every build prints it, the first load (under 200 kB gzipped) and the most used pages, each with its limit. Again on a fresh build: `cd web && ../scripts/pinned-bun bundle/page-weight.ts`.

## Rules

**The store and the two services**
- Migrations are append-only: a new entry at the end of `MIGRATIONS` in `src/core/db.ts`, mirrored in `schema.ts`, because an entry's position is the schema number of every store out there; `tests/shipped-migrations.test.ts` pins those that shipped. Two branches that each added one: the second to merge moves its own to the end and changes its number. New columns are nullable or have a default, since the previous build still writes.
- The daemon runs the build it was started with, often for weeks, so a new server must work with an older daemon: only optional fields and new methods in `src/daemon/protocol.ts`, and `PROTOCOL` stays. A change in `src/daemon/` or what it imports is live only after a restart that puts people's sessions to sleep; say so in the pull request.
- `src/shared/types.ts` only grows: a new field is optional, none is renamed or removed. Pages, servers and daemons of different builds talk to each other.
- No synchronous child process (`spawnSync`, `execSync`): it can freeze Bun for good. Use `runCommand` (`src/core/run.ts`); in tests `child()` or `makeCli().run`.

**Who may do what**
- A new route declares who may call it: a paired device (`src/server/mac-only.ts`), a linked computer (`computer-may.ts`), a Claude Code session (`owner-table.ts`). `tests/gate.test.ts` fails until each has an answer. In doubt it is the owner's alone. A route asks `callerOf` who is asking and never reads peer or proxy headers; a GET changes nothing.
- A session never acts as the owner: answering for them, their settings, logins, drafts and pages are refused, on the server and in the command, with a sentence saying where the owner does it. What it writes (records, items, wake-ups) is its own session's. It may prompt, stop, archive or rename another session with `vitrine session`, which records who did it and tells the owner (`docs/architecture.md`, "What a session's commands may not do").
- The installer writes into a person's own Claude Code setup: checksums and lists in the tests pin every line, hook and allow rule. An allow rule must not let a command run another one, or touch a file or session of the caller's choosing.

**The page**
- One way to draw a thing: `Line`, `StateShape`, `PageFrame`, `ListDetail`, `EmptyLine` (`web/src/components/`), `CardFace` for a session, `Group` and `Row` as in Settings, stock shadcn controls (`components/ui/`, never edited). Colours and sizes are tokens in `styles/app.css`. Orange means "waits on you"; a state has a shape or a word too, never colour alone.
- `web/src/lib/` imports nothing from `components/` or `features/` and uses no DOM types: its tests are typechecked without either, and a `.ts` that reaches a `.tsx` fails CI with TS6142. `web/src/lib/imports.test.ts` names the line.
- Every label comes from a glossary (`web/src/lib/glossary*.ts`) or the settings registry: one word per concept. Specs find things by these words, so search `tests/e2e` for the old ones.
- The first load stays under 200 kB: pages load through `lazyRouteComponent`, heavy parts through `web/src/lazy.ts`, and what the shell imports is loaded whole: it takes words, modes and times from the small files `lib/first-load.test.ts` names. The most used pages have limits too (`web/bundle/page-weight.ts`); every page draws the Sessions list, so what `terminals-page.tsx` imports weighs on all of them.
- `@xterm/xterm` and `@xterm/addon-webgl` are pinned and patched (`web/patches/`); an upgrade makes the patch again.

**Tests**
- Each change has one, seen failing once for the right reason. Temporary folders only (`VITRINE_HOME`, `CLAUDE_CONFIG_DIR`), never the real `~/.claude`, the network or a real account: the fakes are in `tests/*-stub.ts`, `tests/sessions-env.ts` and `tests/sdk-fake.ts`.
- What reads Claude Code's screen is also checked against the real Claude Code; the fake once stayed green on old wording.
- A spec that fails now and then has often found a fault of the page, such as a click lost while it loads. Ask whether a person would lose it too, and fix the page then. Limits must hold on two slow shared cores.

**What goes into the repository**
- Only what someone else could use. No names of real people, companies, machines, projects or tickets, in code, tests, docs or commits; examples are invented (`example.atlassian.net`, `PRJ-123`, `/Users/me`).
- Commits, pull requests and docs describe the change in plain words, never how the work went or with which tools.
- The licence is PolyForm Noncommercial 1.0.0 (`LICENSE`): say "source available, free for non-commercial use", no other word for it. Code taken from others is named in `THIRD-PARTY-NOTICES.md`.
- Bun is pinned in `package.json` alone (`devDependencies.bun`); move it with `bun add -d -E bun@<version>` and run `tests/bun-pin.test.ts`.

## A feature is finished when

Each that applies, in the same pull request:

- [ ] The logic has a test; the journey has a spec (`tests/e2e/<area>.e2e.ts`)
- [ ] Words in a glossary (`web/src/lib/glossary*.ts`)
- [ ] The action where people look: the row's menu (`web/src/lib/<area>-menu.ts`), a button, the palette (`web/src/features/palette/command-palette.tsx`)
- [ ] A key, when it is frequent: `web/src/lib/keymap.ts`, its words in `shortcuts.ts`
- [ ] An answer for the simple mode and Advanced mode: `web/src/lib/modes.ts`, `modes-shell.ts`
- [ ] It works at 390 px, by touch, by keyboard, in light and dark; a new page is in More (`web/src/lib/phone.ts`)
- [ ] The guide's page: `guide/<area>/<task>.md`, which the Guide page, `vitrine guide`, the helper and the master read
- [ ] A setting has its line in `guide/settings/`; a command its help, its line in `guide/commands/` and in the skill that needs it (`skills/`)
- [ ] What the helper or the master should do with it: `src/server/helper/tools.ts`, `src/server/master/tools.ts`
- [ ] `docs/<area>.md`; this file only when a rule or the map changes
- [ ] `CHANGELOG.md`, under Unreleased, in a user's words

## Recipes

| To | Read |
|---|---|
| add a table or a column | `docs/dev/migration.md` |
| add an API route | `docs/dev/api-route.md` |
| add a page, or an action on one | `docs/dev/page.md` |
| add a command | `docs/dev/cli-command.md` |
| add a setting | `docs/dev/setting.md` |
| change a hook, a skill, an allow rule or an instruction line | `docs/dev/claude-setup.md` |
| add or repair an end-to-end spec | `docs/dev/browser-spec.md` |
| change the session daemon | `docs/dev/daemon.md` |
| change the desktop or the iPhone app | `docs/dev/desktop.md` |
| cut a version, deploy, roll back | `docs/dev/release.md` |
| start CI, or read a red run | `docs/dev/ci.md` |
| run one test file on Linux | `docs/dev/linux.md` |

One change is one branch from `origin/main` in its own worktree and one pull request (What changes, Why, How to test, Rollback; whether the schema or the daemon changes), squashed when CI's three jobs (`server`, `web`, `e2e`, on GitHub's machines) are green. The `vitrine-change` skill walks through it; `vitrine-agent-brief` is for briefing an agent, `vitrine-live-check` for looking at a real install, `vitrine-release` for deploying.

## Before touching an area

How the parts fit: `docs/architecture.md`, `data-and-sync.md`, `records.md`, `testing.md`, `releasing.md`, `slot.md`. The page: `web.md`, `icons.md`, `guide.md`. Sessions: `sessions.md`, `teams.md`, `map.md`, `reviews.md`, `worktrees.md`, `chat.md`, `compaction.md`, `long-living.md`, `scheduling.md`, `questions.md`, `blocked.md`, `sent-from.md`, `project-sections.md`. What gathers things: `tickets-board.md`, `inbox.md`, `notifications.md`, `improvements.md`, `usage.md`, `skills.md`. Agents in the server: `helper.md`, `master.md`. Secrets: `vault.md`, `mail.md`, `access.md`, `composio.md`. Other devices: `remote.md`, `computers.md`, `machine.md`, `ios.md`, `desktop.md`.
