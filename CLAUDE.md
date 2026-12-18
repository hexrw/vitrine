# Vitrine

Vitrine is a local app that shows what Claude Code sessions did: the videos, screenshots, diagrams, files and work records each session published, plus what its transcript, git and the pull request and ticket providers say about it. It also runs Claude Code sessions itself, each in a terminal owned by a session daemon, and shows those terminals in the browser. One Bun binary is the command, the web server and the daemon; the web app is React.

User-facing behaviour, commands and settings are in `README.md`. How the parts work is in `docs/`. Notes for one machine, when present, are in `CLAUDE.local.md` (not tracked).

## Map

| Path | Owns |
|---|---|
| `src/cli/` | The `vitrine` command. `commands.ts` lists every command; `main.ts` loads it, or only `slot-hook.ts` for the heavy slot's hooks; `session.ts` is `vitrine session ...`; `slot.ts` is `vitrine slot ...`; `settings.ts` is `vitrine settings ...`; `connections.ts` is `vitrine connections ...`; `notify.ts` is `vitrine notify`; `compact.ts` is `vitrine compact ...`; `wake.ts` is `vitrine wake`; `routine.ts` is `vitrine routine`; `master.ts` is `vitrine master ...`, the master's stop switch; `hook.ts` is what the other Claude Code hooks run; `mcp.ts` is `vitrine mcp`, the ask_owner tool server; `suggest.ts` is `vitrine suggest` |
| `src/core/` | What the command, server and daemon share: the store (`db.ts` migrations, `schema.ts`, `store.ts`), the mirror of Claude Code's sessions (`sessions.ts`), the transcript indexer (`indexer.ts`, `transcript.ts`, `extract.ts`), the work model (`work.ts`, `projects.ts`, `forge.ts`), the provider sync (`sync.ts`, `providers/`), hosted session records (`hosted.ts`, `hosted-rows.ts`), the New session dialog's server side (`start.ts`, `resumable.ts`, `resume-search.ts`, `clone.ts`, `repositories.ts`; its Ticket field's search over GitHub and Jira: `ticket-search.ts`, a project's ticket sources: `ticket-sources.ts`, logins added in Settings' Connections: `connections.ts`, every login listed with where it comes from: `connection-list.ts`), running a command (`run.ts`), which Bun built the binary (`bun-version.ts`), the heavy slot (`slot.ts`, `slot-config.ts`, `slot-view.ts`, how many at once: `slot-count.ts`; wrapper scripts in a command line, shared with the browser-use rule: `wrapper-script.ts`), the Claude Code skills on the machine (`skills.ts`), turning them off and on (`skill-settings.ts`), copying, moving and deleting them (`skills-manage.ts`), the plugin marketplaces and what a plugin brings (`plugins.ts`), Claude Code's plugin commands (`plugin-commands.ts`), a session's tool calls as they happen (`calls.ts`), which count as browser use (`browser-use.ts`) and what Claude Code keeps for the session, read from the same lines (`session-state.ts`), the app settings checked against their registry (`settings.ts`), the Inbox's notifications (`inbox.ts`), the usage history: the price table (`prices.ts`), what is stored (`history.ts`), read back and priced (`spend.ts`), a working session's unread end (`usage-tail.ts`) and the heavy-use flag (`heavy.ts`), the owner's answers to sessions' questions (`answers.ts`), asking them with supporting material and waiting for the answer (`questions.ts`, the fields checked in `question-rich.ts`), self-compaction: where Claude Code compacts, the reminder rule and handoffs (`compact.ts`) and its records (`compact-store.ts`), the scheduler's rules (`schedule.ts`: caps, the context rule, what a due entry does) and rows (`schedule-store.ts`), routines' rows and rules (`routines.ts`), the dialogs sessions wait on (`dialogs.ts`) and Claude Code's question dialog read from a screen (`ask-dialog.ts`), a session's conversation as chat items read from its transcript (`conversation.ts`), one turn of a Claude conversation through the Agent SDK with the machine's `claude` (`agent/`), the environment of a `claude` Vitrine starts itself (`claude-env.ts`), project sections and each project's folder in the data folder (`project-sections.ts`), icons: where their drawings come from and the cache (`icon-source.ts`), the check of a body (`icon-svg.ts`), search (`icon-search.ts`), suggestions (`icon-suggest.ts`), who chose which (`icon-store.ts`), improvements: the suggestions sessions file, their caps and duplicate rule (`suggestions.ts`), Vitrine's own from its signals (`suggestion-signals.ts`) and the reviewer's batches, verdicts, runs and notes (`suggestion-review.ts`), when it runs by itself (`review-schedule.ts`) and the owner's decisions on its changes (`suggestion-decide.ts`) |
| `src/server/` | The Hono app (`app.ts`), what an unexpected failure answers and logs (`errors.ts`), the body a HEAD drops, cancelled so it lets go of what it holds (`head.ts`), startup and change detection (`serve.ts`), the gate every request meets first: Host, then Origin, and its refusals in the log and counted for the doctor (`gate.ts`, the names in `src/core/host-names.ts`), the bridge to the session daemon (`terminals.ts`, `clone-routes.ts`, `slot-routes.ts`, and Settings' Connections behind its checks: `connection-routes.ts`), the Skills page's endpoints (`skill-routes.ts`, `plugin-routes.ts` for its Plugins view), the Activity panel's (`call-routes.ts`), the settings' (`settings-routes.ts`), the Inbox's (`inbox-routes.ts`) and what the server raises in it itself (`inbox-events.ts`), the icons' (`icon-routes.ts`), the usage history's (`usage-routes.ts`), answering questions and dialogs (`answer-routes.ts`, on the bridge), the chat view's reads, hooks intake and writes (`chat-routes.ts`) and what sessions do now from their hooks, with the held permission requests and those accepted by themselves (`chat-live.ts`, deciding with `src/core/auto-accept.ts`), the helper: its conversation, tools and endpoints (`helper/`), the project page's Sections endpoints (`section-routes.ts`), the scheduler's clock that delivers wake-ups through the daemon (`scheduler.ts`) and the owner's Wake now and Cancel (`schedule-routes.ts`), the routines' runner (`routine-runner.ts`) and routes (`routine-routes.ts`, on the bridge), the master agent: its chat, tools, cards, watch, entries on events (`master/events.ts`), stop switch (`master/switch.ts`) and endpoints (`master/`), the improvements' list and withdraw (`suggestion-routes.ts`) and their reviewer: its runner, tools, prompt and route (`improve/`) |
| `src/daemon/` | The session daemon: socket protocol (`protocol.ts`), one terminal (`terminal.ts`), what a terminal runs (`launch.ts`), the folder trust dialog (`trust.ts`), answering Claude Code's question dialog (`ask.ts`), the herdr import (`herdr.ts`) |
| `src/hooks/` | Detection rules for changes outside version control, what the hooks remember per session, self-compaction's reminders and handoff restore (`compact.ts`), what a session hears of its own wake-ups (`wake.ts`), and the hooks in Claude Code's `settings.json` (`settings.ts`; the chat view's `http` hooks and their secret in `chat-hooks.ts`; what an install writes, as `vitrine doctor` checks it, in `install-check.ts`), what a session is told about its project's sections (`sections.ts`), the question tool's MCP entry and its refusal of AskUserQuestion (`question-tool.ts`), the improvements' nudges (`improve.ts`) |
| `src/shared/types.ts` | The contract between server and web app; the REST and WebSocket endpoints are documented in its comments. `settings-registry.ts` beside it describes every app setting (key, type, default, allowed values, label, description, group) for the server, the command and the Settings page; `inbox-kinds.ts` every kind of notification; `start-where.ts` where New session starts a session in a project, for the dialog and the helper; `compact-now.ts` whether a hosted session can be compacted from its menu now, for the endpoint and the menu; `when.ts` the times and durations `vitrine wake` takes; `icons.ts` the icons' palette and defaults, `icon-sets.ts` the offered sets and the one check of a name |
| `web/src/` | The web app: `router.tsx`, `routes/`, `features/<area>/`, pure logic and its tests in `lib/`, `api/`, stock shadcn in `components/ui/`, tokens in `styles/app.css` |
| `capture/` | Playwright under Node, for `vitrine shot` and `vitrine record` (`run.mjs`); what a recording draws in the page (`layer.mjs`) and its subtitle band (`band.mjs`) |
| `skills/`, `instructions.md` | What Vitrine installs into its users' Claude Code. Development skills are in `.claude/skills/` |
| `tests/` | Server, command and daemon tests (`bun test`). `tests/e2e/`: Playwright specs, the seeded store, the e2e server |
| `scripts/` | `pinned-bun` runs the Bun `package.json` pins; `build-bin` builds `dist/vitrine` with it; `render-icons.mjs` writes the favicon and app icons from the mark |
| `design/logo/` | The logo's candidates and how to switch between them; not built |
| `install.sh`, `deploy`, `ansible/` | Install and deploy |

## Commands

From the repository root unless a `cd` says otherwise.

```sh
bun install && (cd web && bun install)           # packages and the pinned Bun; commit bun.lock and web/bun.lock with any change
scripts/pinned-bun test tests/hosted.test.ts     # one server, command or daemon test file
cd web && ../scripts/pinned-bun test src/lib/new-session.test.ts   # one web test file
bun run build:web                                # web/dist: needed by the e2e test, the size check and the demo
bunx playwright test tests/e2e/terminal.e2e.ts --project=chromium --workers=1   # one e2e spec
bun run build                                    # web/dist and dist/vitrine
scripts/pinned-bun src/cli/main.ts --help        # the command, from source
bun run demo-seed /tmp/vitrine-demo              # a complete demo store; prints how to serve it
```

Plain `bun` is the machine's Bun. `scripts/pinned-bun` runs the one `package.json` pins, which CI uses, and the `build`, `build:web`, `serve` and `demo-seed` scripts go through it. Until the first `bun install` has fetched that Bun into `node_modules`, `scripts/pinned-bun` exits 1 and names the fix. The first install runs on the machine's Bun (1.3 or newer); `--ignore-scripts` would skip the step that links the pinned binary. Volta runs the checkout's own `bun` inside it and refuses before that install, so start it from outside: `(cd / && bun install --cwd "$OLDPWD")`.

Lint and format check of the changed files only (`--write` fixes what it can):

```sh
files=$( { git diff --name-only --diff-filter=d origin/main; git ls-files -o --exclude-standard; } |
  grep -E '\.(ts|tsx|css)$' )
[ -z "$files" ] || bunx biome check $files
```

Size check after a web change, on a fresh `web/dist`: the board's first load, gzipped, stays under 200 kB.

```sh
cd web/dist && grep -oE '(src|href)="/assets/[^"]+\.js"' index.html | cut -d'"' -f2 |
  while read -r f; do gzip -c ".$f" | wc -c; done | awk '{s+=$1} END {printf "%.1f kB\n", s/1000}'
```

## Rules

Each of these has cost a failed pull request or a bug.

- Add only what someone else could reuse. An integration with a tool other people run (the herdr import, GitLab) is welcome; a notice, a branch or a default that exists for one machine's leftover setup is not, and belongs in that machine's `CLAUDE.local.md` or nowhere. Examples, test data and docs use invented names (`example.atlassian.net`, `PRJ-123`, `/Users/me`), never a real person, host, project or ticket. Code for one setup outlives it: every install carries it, and the repository is no place for one person's details.
- Migrations are append-only. Add an entry at the end of `MIGRATIONS` in `src/core/db.ts`, never edit one that has shipped, and mirror it in `src/core/schema.ts`; `tests/model.test.ts` fails when the two drift. A new column is nullable or has a default, so the previous build can still write rows.
- `src/shared/types.ts` only grows. A field that an older server or a running daemon may not send is optional and read as absent (`field?: T | null`). Never rename or remove a field.
- A deploy restarts the web server but leaves the session daemon running the build it started with, because restarting the daemon puts every running session to sleep. So a new server must work with the previous daemon: add optional fields and new methods to the protocol and handle an older daemon's `unknown method` answer; never change what an existing message means. Bumping `PROTOCOL` in `src/daemon/protocol.ts` makes the next install restart the daemon, so it needs the install owner's agreement. Migrations must not rebuild or rename what the daemon reads (`hosted_sessions`): it keeps the store open across deploys.
- Anything that reads Claude Code's screen (the trust dialog, `read --conversation`, readiness) is checked against the real Claude Code, not only the fake `claude` in `tests/sessions-env.ts`. CI once stayed green while the fake showed an old dialog wording and the real feature was broken.
- Tests never talk to real GitHub, GitLab or Jira and never read the real `~/.claude`. Use `tests/github-stub.ts`, `tests/jira-stub.ts`, the fakes in `tests/providers.test.ts` and temporary folders.
- No synchronous child process. Code that waits for a command uses `runCommand` (`src/core/run.ts`), an awaited child with a deadline that stops it and its process group; tests use `child()` or `makeCli(...).run` (`tests/run-cli.ts`). `tests/no-blocking-spawn.test.ts` fails on `spawnSync`, `execSync` or `execFileSync` under `src/` or `tests/`. On Bun 1.3 a synchronous spawn can lose the child's exit and freeze the whole process, where no timeout can fire.
- Bun is pinned in one place: `devDependencies.bun` in `package.json`, an exact version that CI, `install.sh`, the Ansible role and `scripts/` read. Move it with `bun add -d -E bun@<version>`, commit `bun.lock` with it, and run `scripts/pinned-bun test tests/bun-pin.test.ts`, which fails when the lockfile, CI or Ansible disagree with the pin or the pin is a release known to hang. Bun 1.3.8 hangs now and then as a process starts (2.7 per 1,000 CLI starts in CI), and tests that ran the command timed out with it.
- CI is the only full typecheck. Web tests are typechecked by `web/tsconfig.node.json`, which has no DOM library, so the logic they test lives in `web/src/lib/` without DOM types. Before pushing, read the diff for the type errors CI has caught before (listed in the `vitrine-change` skill).
- Every label a page shows comes from `web/src/lib/glossary.ts`, or `glossary-terminal.ts` for the hosted sessions' pages, `glossary-home.ts` for the Sessions page's home pane, `glossary-todo.ts` for action items and To do, `glossary-checks.ts` for a session's Verified block, `glossary-skills.ts` for the Skills page, `glossary-activity.ts` for the Activity panel, `glossary-helper.ts` for the helper's panel, `glossary-master.ts` for the Master page, `glossary-inbox.ts` for the Inbox, `glossary-chat.ts` for the chat view and its cards, `glossary-usage.ts` for the Usage page and the heavy-use notice, `glossary-settings.ts` for the Settings page, `glossary-menus.ts` for the rows' menus, `glossary-context.ts` for how full a context is and sending with the cache gone, `glossary-icons.ts` for the icon picker, `glossary-sections.ts` for project sections (the project page's Sections and a session page's section blocks), `glossary-errors.ts` for the error surfaces, `glossary-tickets.ts` for ticket sources and Connections, `glossary-routines.ts` for the Routines page, `glossary-improvements.ts` for the Improvements page and a session page's Suggestions block and `glossary-story.ts` for a session's Overview (its answer block, story and index); a setting's own name, description and choices come from `src/shared/settings-registry.ts`: one word per concept.
- Every action is offered where a person looks: a row's actions in its menu (right-click, the menu key, Shift+F10, a long press, its "more" button), a page's main ones as visible buttons, all of them in the palette and most behind a key, through one function and under one name (`docs/web.md`, "Where an action lives"; `web/src/lib/menus.test.ts`).
- The UI uses stock shadcn components (`web/src/components/ui/`, left as the shadcn CLI writes them), themed through the tokens and `data-slot` selectors in `web/src/styles/app.css`. No native form controls.
- The board's first load stays under 200 kB of gzipped JavaScript (command above). Pages and heavy parts load on demand: `lazyRouteComponent` in `web/src/router.tsx`, the loaders in `web/src/lazy.ts`.
- `@xterm/xterm` and `@xterm/addon-webgl` are pinned and patched (`web/patches/`); the build stops when a patch is missing. Upgrading either means making its patch again.

## How work flows

- One change, one branch, one pull request, made from `origin/main` in its own worktree. Nothing is committed to `main` directly.
- CI (`.github/workflows/ci.yml`) runs three jobs on every pull request: `server` (vault check, Biome on `src tests`, `tsc`, `bun test tests`, `scripts/build-bin`), `web` (typecheck, `bun test src/lib`, build, the first load's size) and `e2e` (typecheck of the specs, UI build, Playwright), each on the pinned Bun. Merge only when all three are green, as a squash merge.
- A pull request description has four sections: What changes, Why, How to test, Rollback. It describes the change, never how the work went. It says whether the schema changes (and which migration) and whether the session daemon changes, since a daemon change takes effect only after a daemon restart.
- Commit messages describe the change in the same way.

## Further reading

| Doc | Covers |
|---|---|
| `docs/architecture.md` | Processes and what talks to what, the data folder, the store and migrations |
| `docs/sessions.md` | Hosted sessions: daemon, protocol, states, the browser bridge, the trust dialog, the Sessions page, New session, worktrees, cloning |
| `docs/data-and-sync.md` | Transcripts and the indexer, projects, work items, pull requests, providers, what is stored and what is derived |
| `docs/web.md` | Routes, features, design tokens, the glossary, lazy chunks and the budget, keys around the terminal |
| `docs/testing.md` | The CI jobs, running one test, the fakes, the e2e server and seed, causes of flaky tests, proving a test red |
| `docs/slot.md` | The heavy slot: a limited number of heavy commands at a time across sessions, the count and its automatic rule, its hook, state (and its upgrade), reaper and page |
| `docs/skills.md` | The Skills page: where Claude Code reads skills, which one runs when two share a name, the limits and hints, usage from transcripts, the confined file read, turning a skill off (`skillOverrides`, `enabledPlugins`), copy, move, delete and the skills trash, who may change skills, plugins and marketplaces |
| `docs/scheduling.md` | The scheduler and self wake-ups: an entry's action, `vitrine wake` and the context rule, the clock, gaps and lateness, what a due wake-up does, sleeping for it, the chain, spend, the hooks, the pages, the Scheduling settings |
| `docs/compaction.md` | Self-compaction: where Claude Code compacts by itself, the settings, the reminders, `vitrine compact` and its detached run, handoffs and their restore, the Activity entries |
| `docs/chat.md` | The chat view: one process, two views; what comes from the transcript and what from hooks, the hooks installed and their intake, the held permission request and its race with the terminal, accepting prompts by itself (the settings, the never list, the record), sending, what the route cannot do |
| `docs/helper.md` | The helper: how it runs in the server through the Agent SDK, its tools, the checks on its endpoints, its limits, quiet time and conversations, what it never does, how to add a tool |
| `docs/master.md` | The master agent: how it runs, what it does to sessions, "asked now" and cards, Send as mine, the watch, acting on events and the stop switch, the never list, its limits and settings |
| `docs/usage.md` | The usage history: what transcripts record and what is kept, per session, subagent and day; the price table and how to update it; the heavy-use flag, its rule and settings; where it shows; what cannot be known (the account's limits) |
| `docs/inbox.md` | The Inbox against To do and Unread: a notification's fields, folding by key, raising one from code, a session (`vitrine notify`) or the API, the kinds and how to add one, the page and its keys, the marks on sessions, the toasts |
| `docs/project-sections.md` | Project sections: what is kept where (the store and `data/projects/<folder>/`), defining them on the project's page, what a session is told and when, filling them, the session page's blocks, who can change them, backup and doctor |
| `docs/questions.md` | Questions for the owner: the record's supporting material and limits, files, `vitrine question`, the ask_owner tool, the wait and its hold, the settings, registration |
| `docs/releasing.md` | `install.sh`, the Ansible deploy, what a deploy restarts, backups, checks afterwards |
| `docs/improvements.md` | Improvements: what a suggestion is, `vitrine suggest` and its `vitrine batch` form, what sessions are told and the allow rule, the caps and the duplicate rule, the suspicious flag, what is stored, the states, the hooks' nudges, the `improvements` setting, Vitrine's own suggestions, the pages (the Improvements page and a session's Suggestions block), the reviewer (where it runs, its tools, verdicts, a run's record and caps, its setting), when the reviewer runs (the trigger, the holds, the caps' settings, the status), deciding (the batch view, each decision, what approval does not do, To do's entry, the rejection reasons' use), the endpoints |
| `docs/icons.md` | Sessions' and projects' icons: the name and palette, where the drawings come from and why, what leaves the machine, the check of a body, the cache, search, the picker, the hook's word, the sets' licences |

Skills in `.claude/skills/`:

| Skill | When |
|---|---|
| `vitrine-change` | Any code change, from the first read to the merged pull request |
| `vitrine-live-check` | Checking a deployed change on an install that hosts real sessions |
| `vitrine-release` | Backing up, deploying, confirming the daemon kept its sessions, rolling back |
| `vitrine-agent-brief` | Writing the prompt for a subagent that works in this repository |
