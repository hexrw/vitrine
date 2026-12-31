# Contributing

Faults, ideas and pull requests are welcome. For anything larger than a small fix, open an issue first: it is cheaper to agree on the shape of a change before it is written. A way past one of Vitrine's protections goes to [SECURITY.md](SECURITY.md), not to an issue.

Contributions are accepted under the licence of the repository, [PolyForm Noncommercial 1.0.0](LICENSE).

## Set up

You need Bun 1.3 or newer and git; ffmpeg for the tests of recordings, Rust only for `desktop/`.

```bash
bun install && (cd web && bun install)
scripts/pinned-bun src/cli/main.ts --help    # the command, from source
bun run demo-seed /tmp/vitrine-demo          # a complete demo store; prints how to serve it
```

Work on a demo store and not on your own: `VITRINE_HOME` says which data folder a command uses, and the seed prints it. [docs/architecture.md](docs/architecture.md) says what the parts are and where each one lives, and [CLAUDE.md](CLAUDE.md) holds the map of the code and the rules that have each cost a bug.

## Test only what you changed

The full suites, the whole typecheck and the end-to-end tests are heavy enough to stall a laptop. CI runs them on every pull request, so run only the files that cover your change:

```bash
scripts/pinned-bun test tests/hosted.test.ts                       # one server, command or daemon test
cd web && ../scripts/pinned-bun test src/lib/new-session.test.ts   # one web test
bunx biome check src/core/store.ts                                 # lint, the changed files only
```

One end-to-end spec, after `bun run build:web`:

```bash
bunx playwright test tests/e2e/terminal.e2e.ts --project=chromium --workers=1
```

Tests never talk to a real GitHub, GitLab, Jira or Composio and never read the real `~/.claude`; the fakes and which test covers what are in [docs/testing.md](docs/testing.md). Examples and test data use invented names, never a real person, host, project or ticket.

## The pull request

One change, one branch, one pull request against `main`. The description has four parts:

- **What changes**, for the person who uses it and in the code. Say whether the database's schema or the session daemon changes.
- **Why.**
- **How to test**, as steps someone else can follow.
- **Rollback**: what undoing it takes.

A change a person can see also updates its page in [`guide/`](guide/README.md) and gets a line under "Unreleased" in [CHANGELOG.md](CHANGELOG.md).

CI has three jobs, `server`, `web` and `e2e`, on GitHub's own runners. A first pull request from a fork waits until a maintainer lets them run. It is merged, as one commit, when all three are green. CI has no Mac: say so when a change touches launchd, `install.sh`, the Keychain or the desktop app, and what you checked by hand.
