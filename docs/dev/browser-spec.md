# Add an end-to-end spec

A spec drives the built app in Chromium against a real server and a real session daemon on a seeded store, with a fake `claude`. Extend the area's file in `tests/e2e/` when there is one.

1. **The file** is `tests/e2e/<area>.e2e.ts`, never `.spec.ts`: `bun test tests` would run that as a Bun test.
2. **It starts from the seed:** `test.beforeAll(resetState);` at its top (`tests/e2e/reset.ts`). The tests of a file run in order on one server, so leave the data as the later ones expect it; a retry starts again from the seed, without what earlier tests did.
3. **Its data** comes from `tests/e2e/seed.ts`, by the names in `tests/e2e/fixture.ts`. Add what is missing to both, and look for specs that count what you add (`grep -rn 'toHaveCount' tests/e2e`).
4. **It finds things as a person does:** by role and visible words. A changed label breaks the specs that look for it: `grep -rn '<old words>' tests/e2e`.
5. **Helpers:**

| Need | Use |
|---|---|
| A hosted session, its headers, none left over | `hosted.ts` (`startThread`, `hostedHeaders`, `eachTestFromNoSessions`) |
| A paired device | `asDevice` (`device.ts`) |
| The first key press after a page loads | `keysReady` (`keys.ts`) |
| The Sessions list's column, To do's frame | `column.ts`, `todo-frame.ts` |
| The server's answer, changed on its way to the page | `changeAnswer` (`whole-answer.ts`), never `route.fetch()` and `.json()`: a page that holds an answer gets a 304 with no body |
| A scheduled moment without waiting | the test clock ([testing.md](../testing.md#the-e2e-server-and-seed)) |
| A second Vitrine, for linked computers | `second-server.ts` |
| To take away what the test made | `undoneAfterEachTest` (`after-test.ts`), never a request in `finally`: past the time limit it fails at once, and the report names it instead of the step that hung |

6. **Run it alone.** Both lines are heavy; the second needs a `web/dist` built from the code you test:

```sh
bun run build:web
bunx playwright test tests/e2e/<area>.e2e.ts --project=chromium --workers=1
```

   One test of the file: add `-g '<part of its title>'`. A failure keeps a trace and a screenshot in `test-results/`; `bunx playwright show-trace <trace.zip>` opens a window.

## Seeing a page without a spec

`bun run demo-seed <folder>` writes the seeded store and prints the command that serves it; add `VITRINE_PROVIDER_SYNC=off`, and build `web/dist` first. A server started inside a Claude Code session counts as that session's, so on a store with real sessions its page refuses every action ([testing.md](../testing.md#the-e2e-server-and-seed)).

## When it fails now and then

A flaky spec is a bug, often in the page. Ask first: **would a person who did this at that moment lose their click, their text or their place?**

- **Yes: fix the page.** Clicks made while two pages faded into each other were lost until a press ended the fade (`pressesEndTheFade` in `web/src/router.tsx`); a linked place slid out of view as blocks above it loaded (`holdPlace` in `web/src/hooks/page-scroll.ts`). A slow machine showed both, and both happened to people.
- **No: the spec went ahead of the page.** Wait for the sign a person would wait for, never for a time:

| The spec | Wait for |
|---|---|
| clicks, then leaves or reloads | the write's answer (`page.waitForResponse`); leaving takes the write back |
| presses a key on a fresh page | `keysReady` |
| acts on what the API said | what the page shows; it trails the API |
| checks that something is gone while a dialog closes | the dialog's own end first: behind it nothing has a role, so `toHaveCount(0)` passes at once |
| measures a box | the end of its animation |
| has a limit in milliseconds | another limit: compare two things on the same machine, not one with a clock |

To tell which it is: open the trace at the failing step and see whether the click reached its element, or slow the page down (`page.route` with a delay) and do the step by hand. Never raise a timeout before knowing. The causes met so far: [testing.md](../testing.md#known-causes-of-flaky-tests); add yours, with its fix.

Example: "A click right after a page change lands; the last times follow the settings; a tested token is not remembered on another login".
